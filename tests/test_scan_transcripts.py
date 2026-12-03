import json
import os
import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone

import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import scan_transcripts  # noqa: E402


def local_iso(year, month, day, hour, minute=0):
    dt = datetime(year, month, day, hour, minute, tzinfo=timezone.utc).astimezone()
    return dt.isoformat(), dt.strftime("%Y-%m-%d"), str(dt.hour)


class TestScanTranscripts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.config_dir = self.tmp.name
        self.state_path = os.path.join(self.config_dir, "state.json")

    def tearDown(self):
        self.tmp.cleanup()

    def write_agy_transcript(self, subdir, conv_id, lines):
        p = os.path.join(self.config_dir, subdir, "brain", conv_id, ".system_generated", "logs", "transcript.jsonl")
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as fh:
            for row in lines:
                fh.write(json.dumps(row) + "\n")
        return p

    def test_agy_dedup_and_checkpoint_fallback(self):
        ts1, d1, _ = local_iso(2026, 11, 20, 10)
        ts2, _, _ = local_iso(2026, 11, 20, 10, 1)
        rows = [
            {
                "step_index": 0,
                "type": "USER_INPUT",
                "created_at": ts1,
            },
            {
                "step_index": 1,
                "type": "PLANNER_RESPONSE",
                "created_at": ts1,
                "model": "gemini-4-carbon-high",
                "input_tokens": 100,
                "cache_read_tokens": 50,
                "output_tokens": 25,
                "tool_calls": [{"name": "run_command"}],
            },
            {
                "step_index": 2,
                "type": "CHECKPOINT",
                "created_at": ts2,
                "input_tokens": 10,
                "cache_read_tokens": 20,
                "output_tokens": 5,
            },
        ]
        # Same conversation duplicated in antigravity and antigravity-ide
        self.write_agy_transcript("antigravity", "conv-1", rows)
        self.write_agy_transcript("antigravity-ide", "conv-1", rows)

        now_ms = int(datetime(2026, 11, 21, 12, 0, tzinfo=timezone.utc).timestamp() * 1000)
        out = scan_transcripts.scan(self.config_dir, self.state_path, now_ms=now_ms)

        self.assertEqual(out["sources"]["antigravitySessions"], 1)
        self.assertEqual(len(out["daily"]), 1)
        self.assertEqual(out["daily"][0]["date"], d1)
        self.assertEqual(out["daily"][0]["sessionCount"], 1)
        self.assertEqual(out["daily"][0]["messageCount"], 3)
        self.assertEqual(out["daily"][0]["toolCallCount"], 1)
        # 175 from PLANNER_RESPONSE + 35 from CHECKPOINT (inherited last_model)
        self.assertEqual(out["dailyTokens"][0]["tokensByModel"]["gemini-4-carbon-high"], 210)

    def test_historical_sqlite_dedup_and_skip_transcript_convs(self):
        ts1, d1, _ = local_iso(2026, 10, 15, 9)
        ts2, d2, _ = local_iso(2026, 10, 16, 14)
        self.write_agy_transcript(
            "antigravity",
            "has-transcript",
            [{"step_index": 0, "type": "USER_INPUT", "created_at": ts1}],
        )

        for subdir, step_val in (("antigravity", 12), ("antigravity-ide", 20)):
            db_path = os.path.join(self.config_dir, subdir, "conversation_summaries.db")
            os.makedirs(os.path.dirname(db_path), exist_ok=True)
            conn = sqlite3.connect(db_path)
            conn.execute(
                "CREATE TABLE conversation_summaries ("
                "conversation_id TEXT PRIMARY KEY, step_count INTEGER, "
                "last_modified_time TEXT, last_user_input_time TEXT)"
            )
            conn.execute(
                "INSERT INTO conversation_summaries VALUES (?, ?, ?, ?)",
                ("has-transcript", 99, ts1, ts1),
            )
            conn.execute(
                "INSERT INTO conversation_summaries VALUES (?, ?, ?, ?)",
                ("legacy-conv", step_val, ts2, ts2),
            )
            conn.commit()
            conn.close()

        now_ms = int(datetime(2026, 10, 17, 12, 0, tzinfo=timezone.utc).timestamp() * 1000)
        out = scan_transcripts.scan(self.config_dir, self.state_path, now_ms=now_ms)
        by_date = {d["date"]: d for d in out["daily"]}
        self.assertEqual(out["sources"]["historicalSessions"], 1)
        self.assertEqual(by_date[d1]["messageCount"], 1)
        self.assertEqual(by_date[d2]["sessionCount"], 1)
        self.assertEqual(by_date[d2]["messageCount"], 20)

    def test_gemini_cli_jsonl_patch_and_rewind(self):
        ts1, d1, _ = local_iso(2026, 11, 25, 11)
        chat_dir = os.path.join(self.config_dir, "tmp", "proj", "chats")
        os.makedirs(chat_dir, exist_ok=True)
        path = os.path.join(chat_dir, "session-2026-11-25-abc.jsonl")
        records = [
            {"sessionId": "sess-1", "projectHash": "h", "startTime": ts1},
            {"id": "m1", "timestamp": ts1, "type": "user", "content": "hi"},
            {"id": "m2", "timestamp": ts1, "type": "gemini", "model": "gemini-2.5-pro", "content": "ok"},
            {"id": "m2", "$patch": {"tokens": {"input": 40, "cached": 10, "output": 20}, "toolCalls": [{"name": "sh"}]}},
            {"id": "m3", "timestamp": ts1, "type": "user", "content": "rewound"},
            {"$rewindTo": "m2"},
        ]
        with open(path, "w", encoding="utf-8") as fh:
            for r in records:
                fh.write(json.dumps(r) + "\n")

        now_ms = int(datetime(2026, 11, 26, 12, 0, tzinfo=timezone.utc).timestamp() * 1000)
        out = scan_transcripts.scan(self.config_dir, self.state_path, now_ms=now_ms)
        self.assertEqual(out["sources"]["geminiCliSessions"], 1)
        self.assertEqual(out["daily"][0]["messageCount"], 2)
        self.assertEqual(out["daily"][0]["toolCallCount"], 1)
        self.assertEqual(out["dailyTokens"][0]["tokensByModel"]["gemini-2.5-pro"], 70)

        # Second scan uses incremental cache cleanly
        out2 = scan_transcripts.scan(self.config_dir, self.state_path, now_ms=now_ms)
        self.assertEqual(out2["daily"], out["daily"])


if __name__ == "__main__":
    unittest.main()
