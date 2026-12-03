#!/usr/bin/env python3
"""Counts Antigravity and Gemini CLI activity per local day from local logs.

Usage:
    python3 -I scan_transcripts.py [--config-dir <dir>] [--state <state_file>]

Prints one JSON object matching UsageStats:
    {
      "computedThrough": "YYYY-MM-DD",
      "updatedAt": 1796290000000,
      "firstDay": "YYYY-MM-DD" | null,
      "hourCounts": {"9": 4, ...},
      "daily": [{"date": ..., "messageCount": ..., "sessionCount": ..., "toolCallCount": ...}],
      "dailyTokens": [{"date": ..., "tokensByModel": {...}, "isEstimated": false}],
      "sources": {"antigravitySessions": n, "historicalSessions": n, "geminiCliSessions": n}
    }
"""

import argparse
import glob
import json
import os
import sqlite3
import sys
import time
from datetime import datetime, timezone

STATE_VERSION = 1
AGY_SUBDIRS = ("antigravity", "antigravity-ide", "antigravity-cli")


def parse_timestamp(value):
    """Parse an ISO/SQLite timestamp string into a local-timezone datetime, or None."""
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw or raw.startswith("0001-01-01") or raw.startswith("1970-01-01T00:00:00"):
        return None
    normalized = raw.replace(" ", "T")
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone()


def discover_transcripts(config_dir):
    """Yield sorted unique transcript.jsonl paths across Antigravity directories."""
    patterns = [
        os.path.join(config_dir, sub, "brain", "*", ".system_generated", "logs", "transcript.jsonl")
        for sub in AGY_SUBDIRS
    ]
    patterns.append(os.path.join(config_dir, "brain", "*", ".system_generated", "logs", "transcript.jsonl"))
    seen = set()
    paths = []
    for pattern in patterns:
        for path in glob.glob(pattern):
            real = os.path.realpath(path)
            if real not in seen:
                seen.add(real)
                paths.append(real)
    return sorted(paths)


def discover_summary_dbs(config_dir):
    """Yield sorted unique conversation_summaries.db paths."""
    candidates = [os.path.join(config_dir, sub, "conversation_summaries.db") for sub in AGY_SUBDIRS]
    candidates.append(os.path.join(config_dir, "conversation_summaries.db"))
    seen = set()
    paths = []
    for path in candidates:
        if os.path.isfile(path):
            real = os.path.realpath(path)
            if real not in seen:
                seen.add(real)
                paths.append(real)
    return sorted(paths)


def discover_gemini_cli_sessions(config_dir):
    """Yield sorted unique Gemini CLI session chat files (.json / .jsonl)."""
    tmp_root = os.path.join(config_dir, "tmp")
    if not os.path.isdir(tmp_root):
        return []
    patterns = [
        os.path.join(tmp_root, "**", "chats", "session-*.json"),
        os.path.join(tmp_root, "**", "chats", "session-*.jsonl"),
        os.path.join(tmp_root, "**", "chats", "*", "*.json"),
        os.path.join(tmp_root, "**", "chats", "*", "*.jsonl"),
    ]
    seen = set()
    paths = []
    for pattern in patterns:
        for path in glob.glob(pattern, recursive=True):
            if os.path.isfile(path):
                real = os.path.realpath(path)
                if real not in seen:
                    seen.add(real)
                    paths.append(real)
    return sorted(paths)


def conv_id_from_transcript_path(path):
    """Extract <conv_id> from .../brain/<conv_id>/.system_generated/logs/transcript.jsonl."""
    # logs -> .system_generated -> <conv_id>
    return os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(path))))


def parse_agy_transcript(path):
    """Parse one Antigravity transcript.jsonl into compact cacheable records."""
    conv_id = conv_id_from_transcript_path(path)
    steps = []
    earliest_ts = None
    last_model = None

    with open(path, encoding="utf-8", errors="replace") as fh:
        for line_num, raw_line in enumerate(fh):
            line = raw_line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            if not isinstance(obj, dict):
                continue

            step_type = str(obj.get("type") or "")
            step_index = obj.get("step_index", line_num)
            created_at = obj.get("created_at")
            dt = parse_timestamp(created_at)
            if dt is None:
                continue

            epoch = int(dt.timestamp())
            if earliest_ts is None or epoch < earliest_ts:
                earliest_ts = epoch

            date_str = dt.strftime("%Y-%m-%d")
            raw_model = obj.get("model")
            if isinstance(raw_model, str) and raw_model.strip():
                last_model = raw_model.strip()

            tool_calls = obj.get("tool_calls")
            tool_count = len(tool_calls) if isinstance(tool_calls, list) else 0

            in_tok = int(obj.get("input_tokens") or 0)
            cache_tok = int(obj.get("cache_read_tokens") or 0)
            out_tok = int(obj.get("output_tokens") or 0)
            total_tok = max(0, in_tok) + max(0, cache_tok) + max(0, out_tok)

            model_name = ""
            if total_tok > 0:
                if isinstance(raw_model, str) and raw_model.strip():
                    model_name = raw_model.strip()
                elif last_model:
                    model_name = last_model
                elif step_type == "CHECKPOINT":
                    model_name = "gemini-checkpoint"
                else:
                    model_name = "gemini"

            dedup_key = f"{step_index}|{created_at}|{step_type}"
            steps.append([dedup_key, date_str, tool_count, model_name, total_tok])

    return {
        "kind": "agy",
        "convId": conv_id,
        "startEpoch": earliest_ts,
        "steps": steps,
    }


def extract_gcli_tokens(tokens_obj):
    """Extract total token count from Gemini CLI message tokens dict."""
    if not isinstance(tokens_obj, dict):
        return 0
    total = tokens_obj.get("total")
    if isinstance(total, (int, float)) and total > 0:
        return int(total)
    parts = 0
    for key in ("input", "prompt", "cached", "output", "candidates", "thoughts", "tool"):
        val = tokens_obj.get(key)
        if isinstance(val, (int, float)) and val > 0:
            parts += int(val)
    return parts


def parse_gcli_session(path):
    """Parse one Gemini CLI session (.json or .jsonl with $patch/$rewindTo)."""
    session_id = os.path.splitext(os.path.basename(path))[0]
    start_time = None
    messages_list = []
    msg_index_by_id = {}

    if path.endswith(".json"):
        with open(path, encoding="utf-8", errors="replace") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            if isinstance(data.get("sessionId"), str) and data["sessionId"]:
                session_id = data["sessionId"]
            start_time = data.get("startTime")
            raw_msgs = data.get("messages")
            if isinstance(raw_msgs, list):
                messages_list = [m for m in raw_msgs if isinstance(m, dict)]
    else:
        with open(path, encoding="utf-8", errors="replace") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(rec, dict):
                    continue

                if "$rewindTo" in rec and isinstance(rec["$rewindTo"], str):
                    target = rec["$rewindTo"]
                    if target in msg_index_by_id:
                        cut = msg_index_by_id[target] + 1
                        messages_list = messages_list[:cut]
                        msg_index_by_id = {
                            m.get("id"): idx for idx, m in enumerate(messages_list) if isinstance(m.get("id"), str)
                        }
                    continue

                if "$set" in rec and isinstance(rec["$set"], dict):
                    st = rec["$set"].get("startTime")
                    if isinstance(st, str) and st and not start_time:
                        start_time = st
                    continue

                if isinstance(rec.get("sessionId"), str):
                    session_id = rec["sessionId"]
                    if isinstance(rec.get("startTime"), str) and rec["startTime"]:
                        start_time = rec["startTime"]
                    continue

                msg_id = rec.get("id")
                if not isinstance(msg_id, str):
                    continue

                patch = rec.get("$patch")
                if isinstance(patch, dict):
                    if msg_id in msg_index_by_id:
                        target_msg = messages_list[msg_index_by_id[msg_id]]
                        for k, v in patch.items():
                            target_msg[k] = v
                    continue

                if msg_id in msg_index_by_id:
                    messages_list[msg_index_by_id[msg_id]] = rec
                else:
                    msg_index_by_id[msg_id] = len(messages_list)
                    messages_list.append(rec)

    start_dt = parse_timestamp(start_time)
    earliest_epoch = int(start_dt.timestamp()) if start_dt else None
    parsed_msgs = []

    for idx, msg in enumerate(messages_list):
        msg_id = str(msg.get("id") or idx)
        dt = parse_timestamp(msg.get("timestamp")) or start_dt
        if dt is None:
            continue
        epoch = int(dt.timestamp())
        if earliest_epoch is None or epoch < earliest_epoch:
            earliest_epoch = epoch

        date_str = dt.strftime("%Y-%m-%d")
        tool_calls = msg.get("toolCalls")
        tool_count = len(tool_calls) if isinstance(tool_calls, list) else 0
        tok = extract_gcli_tokens(msg.get("tokens"))
        model = msg.get("model")
        model_name = model.strip() if isinstance(model, str) and model.strip() else "gemini-cli"
        parsed_msgs.append([msg_id, date_str, tool_count, model_name if tok > 0 else "", tok])

    return {
        "kind": "gcli",
        "sessionId": session_id,
        "startEpoch": earliest_epoch,
        "messages": parsed_msgs,
    }


def load_state(path):
    try:
        with open(path, encoding="utf-8") as fh:
            state = json.load(fh)
        if isinstance(state, dict) and state.get("version") == STATE_VERSION and isinstance(state.get("files"), dict):
            return state
    except (OSError, ValueError):
        pass
    return {"version": STATE_VERSION, "files": {}}


def save_state(path, state):
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh, separators=(",", ":"))
    os.replace(tmp, path)


def read_summary_db_rows(db_path):
    """Read (conversation_id, step_count, last_modified_time, last_user_input_time) from SQLite."""
    rows = []
    conn = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        cur = conn.execute(
            "SELECT conversation_id, step_count, last_modified_time, last_user_input_time "
            "FROM conversation_summaries WHERE step_count > 0"
        )
        rows = cur.fetchall()
    except sqlite3.Error:
        rows = []
    finally:
        if conn is not None:
            try:
                conn.close()
            except sqlite3.Error:
                pass
    return rows


def ensure_day(days, date_str):
    if date_str not in days:
        days[date_str] = {
            "date": date_str,
            "messageCount": 0,
            "sessionCount": 0,
            "toolCallCount": 0,
        }
    return days[date_str]


def scan(config_dir, state_path, now_ms=None):
    if now_ms is None:
        now_ms = int(time.time() * 1000)
    now_dt = datetime.fromtimestamp(now_ms / 1000.0).astimezone()
    today = now_dt.strftime("%Y-%m-%d")

    state = load_state(state_path)
    new_files = {}

    def get_or_parse(path, parser):
        try:
            st = os.stat(path)
        except OSError:
            return None
        cached = state["files"].get(path)
        if cached and cached.get("size") == st.st_size and cached.get("mtime") == st.st_mtime:
            new_files[path] = cached
            return cached
        try:
            parsed = parser(path)
        except (OSError, ValueError, KeyError) as err:
            print(f"skipped {path}: {err}", file=sys.stderr)
            return None
        entry = {"size": st.st_size, "mtime": st.st_mtime, **parsed}
        new_files[path] = entry
        return entry

    days = {}
    tokens_by_day = {}
    hour_counts = {}

    # 1. Antigravity transcripts (deduplicated across antigravity / ide / cli)
    agy_seen_steps = set()
    agy_sessions = {}  # conv_id -> earliest_epoch

    for path in discover_transcripts(config_dir):
        entry = get_or_parse(path, parse_agy_transcript)
        if not entry:
            continue
        conv_id = entry["convId"]
        start_epoch = entry.get("startEpoch")
        if isinstance(start_epoch, int):
            if conv_id not in agy_sessions or start_epoch < agy_sessions[conv_id]:
                agy_sessions[conv_id] = start_epoch

        for dedup_key, date_str, tool_count, model_name, total_tok in entry.get("steps", []):
            if date_str > today:
                continue
            gkey = (conv_id, dedup_key)
            if gkey in agy_seen_steps:
                continue
            agy_seen_steps.add(gkey)

            day = ensure_day(days, date_str)
            day["messageCount"] += 1
            day["toolCallCount"] += tool_count

            if total_tok > 0 and model_name:
                by_model = tokens_by_day.setdefault(date_str, {})
                by_model[model_name] = by_model.get(model_name, 0) + total_tok

    for start_epoch in agy_sessions.values():
        dt = datetime.fromtimestamp(start_epoch).astimezone()
        date_str = dt.strftime("%Y-%m-%d")
        if date_str > today:
            continue
        ensure_day(days, date_str)["sessionCount"] += 1
        h = str(dt.hour)
        hour_counts[h] = hour_counts.get(h, 0) + 1

    # 2. Pre-transcript Antigravity SQLite fallback (deduplicated across DBs, skipping Source 1 convs)
    historical_best = {}  # conv_id -> (step_count, dt)
    for db_path in discover_summary_dbs(config_dir):
        for conv_id, step_count, last_mod, last_user in read_summary_db_rows(db_path):
            if not conv_id or conv_id in agy_sessions:
                continue
            dt = parse_timestamp(last_user) or parse_timestamp(last_mod)
            if dt is None:
                continue
            prev = historical_best.get(conv_id)
            if prev is None or step_count > prev[0]:
                historical_best[conv_id] = (int(step_count), dt)

    historical_sessions = 0
    for step_count, dt in historical_best.values():
        date_str = dt.strftime("%Y-%m-%d")
        if date_str > today:
            continue
        historical_sessions += 1
        day = ensure_day(days, date_str)
        day["sessionCount"] += 1
        day["messageCount"] += step_count
        h = str(dt.hour)
        hour_counts[h] = hour_counts.get(h, 0) + 1

    # 3. Standalone Gemini CLI sessions
    gcli_seen_msgs = set()
    gcli_sessions = {}  # session_id -> earliest_epoch

    for path in discover_gemini_cli_sessions(config_dir):
        entry = get_or_parse(path, parse_gcli_session)
        if not entry:
            continue
        session_id = entry["sessionId"]
        start_epoch = entry.get("startEpoch")
        if isinstance(start_epoch, int):
            if session_id not in gcli_sessions or start_epoch < gcli_sessions[session_id]:
                gcli_sessions[session_id] = start_epoch

        for msg_id, date_str, tool_count, model_name, total_tok in entry.get("messages", []):
            if date_str > today:
                continue
            gkey = (session_id, msg_id)
            if gkey in gcli_seen_msgs:
                continue
            gcli_seen_msgs.add(gkey)

            day = ensure_day(days, date_str)
            day["messageCount"] += 1
            day["toolCallCount"] += tool_count

            if total_tok > 0 and model_name:
                by_model = tokens_by_day.setdefault(date_str, {})
                by_model[model_name] = by_model.get(model_name, 0) + total_tok

    for start_epoch in gcli_sessions.values():
        dt = datetime.fromtimestamp(start_epoch).astimezone()
        date_str = dt.strftime("%Y-%m-%d")
        if date_str > today:
            continue
        ensure_day(days, date_str)["sessionCount"] += 1
        h = str(dt.hour)
        hour_counts[h] = hour_counts.get(h, 0) + 1

    save_state(state_path, {"version": STATE_VERSION, "files": new_files})

    daily = [days[d] for d in sorted(days)]
    daily_tokens = [
        {"date": d, "tokensByModel": tokens_by_day[d]}
        for d in sorted(tokens_by_day)
        if tokens_by_day[d]
    ]
    first_day = daily[0]["date"] if daily else None

    return {
        "computedThrough": today,
        "updatedAt": now_ms,
        "firstDay": first_day,
        "hourCounts": hour_counts,
        "daily": daily,
        "dailyTokens": daily_tokens,
        "sources": {
            "antigravitySessions": len(agy_sessions),
            "historicalSessions": historical_sessions,
            "geminiCliSessions": len(gcli_sessions),
        },
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Scan local Antigravity and Gemini CLI usage transcripts.")
    parser.add_argument(
        "--config-dir",
        default=os.environ.get("GEMINI_CONFIG_DIR") or os.path.expanduser("~/.gemini"),
        help="Path to ~/.gemini directory",
    )
    parser.add_argument(
        "--state",
        default=os.path.expanduser("~/.cache/gemini-usage-stats/scan-state.json"),
        help="Path to incremental cache state JSON",
    )
    args = parser.parse_args(argv)
    result = scan(os.path.expanduser(args.config_dir), os.path.expanduser(args.state))
    json.dump(result, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
