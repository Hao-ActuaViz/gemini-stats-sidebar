// src/cli.ts
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// src/stats.ts
var DAY_MS = 864e5;
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var YEAR_WEEKS = 53;
function dayNumber(date) {
  const [year = 1970, month = 1, day = 1] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}
function dateOf(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}
function localToday(nowMs = Date.now()) {
  const now = new Date(nowMs);
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
function paged(back, direction, step, maxBack) {
  return Math.max(0, Math.min(maxBack, Math.min(back, maxBack) + direction * step));
}
function rangeStart(stats, range, today) {
  if (range === "7d") return dateOf(dayNumber(today) - 6);
  if (range === "30d") return dateOf(dayNumber(today) - 29);
  return stats.firstDay ?? stats.daily[0]?.date ?? today;
}
function streaks(dates) {
  const runs = [];
  let previous = Number.NaN;
  for (const day of dates.map(dayNumber)) {
    if (day === previous + 1) runs[runs.length - 1] += 1;
    else runs.push(1);
    previous = day;
  }
  return runs;
}
function summarize(stats, range, today) {
  const from = rangeStart(stats, range, today);
  const days = stats.daily.filter((d) => d.date >= from && d.date <= today);
  const active = days.filter((d) => d.messageCount > 0);
  const byModel = /* @__PURE__ */ new Map();
  for (const row of stats.dailyTokens) {
    if (row.date < from || row.date > today) continue;
    for (const [model, tokens] of Object.entries(row.tokensByModel)) {
      byModel.set(model, (byModel.get(model) ?? 0) + tokens);
    }
  }
  const models = [...byModel].map(([name, tokens]) => ({ name, tokens })).filter((m) => m.tokens > 0).sort((a, b) => b.tokens - a.tokens);
  const allActive = stats.daily.filter((d) => d.messageCount > 0).map((d) => d.date);
  const lastRun = streaks(allActive).at(-1) ?? 0;
  const lastActive = allActive.at(-1);
  const isAlive = lastActive === stats.computedThrough || stats.computedThrough === today && lastActive === dateOf(dayNumber(today) - 1);
  const currentStreak = isAlive ? lastRun : 0;
  const busiest = active.reduce(
    (best, d) => best === null || d.messageCount > best.messageCount ? d : best,
    null
  );
  return {
    messages: days.reduce((n, d) => n + d.messageCount, 0),
    sessions: days.reduce((n, d) => n + d.sessionCount, 0),
    toolCalls: days.reduce((n, d) => n + d.toolCallCount, 0),
    tokens: models.reduce((n, m) => n + m.tokens, 0),
    models,
    activeDays: active.length,
    spanDays: Math.max(1, dayNumber(today) - dayNumber(from) + 1),
    currentStreak,
    longestStreak: Math.max(0, ...streaks(active.map((d) => d.date))),
    busiest: busiest && { date: busiest.date, messages: busiest.messageCount }
  };
}
function levelThresholds(daily) {
  const counts = daily.map((d) => d.messageCount).filter((n) => n > 0).sort((a, b) => a - b);
  const at = (q) => counts[Math.max(0, Math.ceil(q * counts.length) - 1)] ?? 0;
  return [at(0.25), at(0.5), at(0.75)];
}
function levelOf(messages, [q1, q2, q3]) {
  if (messages <= 0) return 0;
  if (messages <= q1) return 1;
  if (messages <= q2) return 2;
  if (messages <= q3) return 3;
  return 4;
}
function buildCalendar(stats, today, weekCount, weeksBack = 0) {
  const end = dayNumber(today);
  const start = end - new Date(end * DAY_MS).getUTCDay() - (weeksBack + weekCount - 1) * 7;
  const through = dayNumber(stats.computedThrough);
  const byDate = new Map(stats.daily.map((d) => [d.date, d]));
  const thresholds = levelThresholds(stats.daily);
  const weeks = [];
  const months = [];
  for (let week = 0; week < weekCount; week += 1) {
    const column = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const day = start + week * 7 + weekday;
      if (day > end) {
        column.push(null);
        continue;
      }
      const date = dateOf(day);
      const row = byDate.get(date);
      const messages = row?.messageCount ?? 0;
      column.push({
        date,
        messages,
        sessions: row?.sessionCount ?? 0,
        toolCalls: row?.toolCallCount ?? 0,
        level: levelOf(messages, thresholds),
        isPending: day > through
      });
    }
    weeks.push(column);
    const month = new Date((start + week * 7) * DAY_MS).getUTCMonth();
    const previous = week === 0 ? -1 : new Date((start + (week - 1) * 7) * DAY_MS).getUTCMonth();
    if (month !== previous) months.push({ week, label: MONTHS[month] });
  }
  return { weeks, months, computedThrough: stats.computedThrough };
}
function withCommas(n) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
function compact(n) {
  const steps = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"]
  ];
  for (const [size, suffix] of steps) {
    if (n >= size) return `${(n / size).toFixed(n / size >= 100 ? 0 : 1).replace(/\.0$/, "")}${suffix}`;
  }
  return withCommas(n);
}
function plural(n, word) {
  return `${withCommas(n)} ${word}${n === 1 ? "" : "s"}`;
}
function clockTime(ms) {
  const at = new Date(ms);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}
function shortDate(date) {
  const day = new Date(dayNumber(date) * DAY_MS);
  return `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}`;
}
function peakHour(hourCounts) {
  const [hour] = Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (hour === void 0) return null;
  const h = Number(hour);
  if (!Number.isFinite(h)) return null;
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
}
var BOOKS = [
  ["The Great Gatsby", 63e3],
  ["Moby-Dick", 27e4],
  ["War and Peace", 78e4],
  ["the whole Harry Potter series", 144e4],
  ["the Encyclopaedia Britannica", 53e6]
];
function funFact(tokens) {
  const [book, size] = [...BOOKS].reverse().find(([, sz]) => tokens / sz >= 10) ?? BOOKS[0];
  const times = Math.round(tokens / size);
  if (times < 2) return null;
  return `You've used ~${withCommas(times)}\xD7 more tokens than ${book}.`;
}
var EFFORT_LABELS = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  thinking: "Thinking"
};
function modelLabel(id) {
  const raw = id.trim();
  if (!raw) return "Gemini";
  if (raw === "gemini") return "Gemini";
  if (raw === "gemini-cli") return "Gemini CLI";
  if (raw === "gemini-checkpoint") return "Gemini Checkpoint";
  const claudeMatch = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-([a-z]+))?(?:-\d{8})?$/.exec(raw);
  if (claudeMatch) {
    const [, family = "", major, minor, suffix] = claudeMatch;
    const base = `Claude ${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
    if (suffix && EFFORT_LABELS[suffix]) return `${base} (${EFFORT_LABELS[suffix]})`;
    return suffix ? `${base} ${suffix[0].toUpperCase()}${suffix.slice(1)}` : base;
  }
  const parts = raw.split("-");
  if (parts[0] === "gemini") {
    const rest = parts.slice(1);
    let effort = null;
    if (rest.length > 1 && EFFORT_LABELS[rest[rest.length - 1]] !== void 0) {
      effort = EFFORT_LABELS[rest.pop()];
    }
    const filtered = rest.filter((p) => p !== "preview" && p !== "exp");
    const words = filtered.map((p) => /^\d+(\.\d+)?$/.test(p) ? p : `${p[0].toUpperCase()}${p.slice(1)}`);
    const base = ["Gemini", ...words].join(" ");
    return effort ? `${base} (${effort})` : base;
  }
  return raw.split(/[-_]/).filter(Boolean).map((p) => /^\d+(\.\d+)?$/.test(p) ? p : `${p[0].toUpperCase()}${p.slice(1)}`).join(" ");
}
function spacedMonths(months, minWeeks) {
  return months.filter((month, i) => {
    const next = months[i + 1];
    return next === void 0 || next.week - month.week >= minWeeks;
  });
}
function spanOf(first, last) {
  const year = (date) => date.slice(0, 4);
  return year(first) === year(last) ? `${shortDate(first)} \u2013 ${shortDate(last)}, ${year(last)}` : `${shortDate(first)}, ${year(first)} \u2013 ${shortDate(last)}, ${year(last)}`;
}
function calendarSpan(calendar) {
  const days = calendar.weeks.flat().filter((day) => day !== null);
  const first = days[0]?.date;
  const last = days.at(-1)?.date;
  return first === void 0 || last === void 0 ? "" : spanOf(first, last);
}
var SVG_FONT = 'text{font:10px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#5f6368}';
var SVG_TIPS = ".t{display:none;pointer-events:none}.t .b{fill:#141821;opacity:.95}.t text{font-size:11px;fill:#f8faff}.t tspan:first-child{font-weight:600}";
var SVG_DARK_MEDIA = "@media (prefers-color-scheme:dark){text{fill:#9ba1a9}.t .b{fill:#eef3ff}.t text{fill:#10141c}";
var SVG_DARK_ATTR = '[data-theme="dark"] text{fill:#9ba1a9}[data-theme="dark"] .t .b{fill:#eef3ff}[data-theme="dark"] .t text{fill:#10141c}';
var SVG_LIGHT_ATTR = '[data-theme="light"] text{fill:#5f6368}[data-theme="light"] .t .b{fill:#141821}[data-theme="light"] .t text{fill:#f8faff}';
var HEATMAP_STYLE = [
  SVG_FONT,
  SVG_TIPS,
  ".l0{fill:#e8ecf4}.l1{fill:#b8d0ff}.l2{fill:#6ea0ff}.l3{fill:#3a6ff7}.l4{fill:#1d43b8}",
  ".p{fill:none;stroke:#5f6368;stroke-dasharray:2 2}",
  "rect.d{outline:none}rect.d:hover,rect.d:focus-visible{stroke:#141821;stroke-width:1.5}",
  SVG_DARK_MEDIA,
  ".l0{fill:#232733}.l1{fill:#1b3668}.l2{fill:#2855ad}.l3{fill:#4c82f7}.l4{fill:#9ec0ff}",
  ".p{stroke:#9ba1a9}rect.d:hover,rect.d:focus-visible{stroke:#eef3ff}}",
  SVG_DARK_ATTR,
  '[data-theme="dark"] .l0{fill:#232733}[data-theme="dark"] .l1{fill:#1b3668}[data-theme="dark"] .l2{fill:#2855ad}[data-theme="dark"] .l3{fill:#4c82f7}[data-theme="dark"] .l4{fill:#9ec0ff}',
  '[data-theme="dark"] .p{stroke:#9ba1a9}[data-theme="dark"] rect.d:hover,[data-theme="dark"] rect.d:focus-visible{stroke:#eef3ff}',
  SVG_LIGHT_ATTR,
  '[data-theme="light"] .l0{fill:#e8ecf4}[data-theme="light"] .l1{fill:#b8d0ff}[data-theme="light"] .l2{fill:#6ea0ff}[data-theme="light"] .l3{fill:#3a6ff7}[data-theme="light"] .l4{fill:#1d43b8}',
  '[data-theme="light"] .p{stroke:#5f6368}[data-theme="light"] rect.d:hover,[data-theme="light"] rect.d:focus-visible{stroke:#141821}'
].join("");
var MODEL_COLORS = ["#3a6ff7", "#00acc1", "#7c5dfa", "#26a69a", "#5c9dff", "#ec5f87"];
var OTHER_COLOR = "#7d8594";
var sum = (byModel) => Object.values(byModel).reduce((n, tokens) => n + tokens, 0);
function modelColors(stats) {
  const totals = /* @__PURE__ */ new Map();
  for (const row of stats.dailyTokens) {
    for (const [model, tokens] of Object.entries(row.tokensByModel)) {
      totals.set(model, (totals.get(model) ?? 0) + tokens);
    }
  }
  const ranked = [...totals].filter(([, tokens]) => tokens > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return new Map(ranked.slice(0, MODEL_COLORS.length).map(([model], i) => [model, MODEL_COLORS[i]]));
}
function colorOf(colors, model) {
  return colors.get(model) ?? OTHER_COLOR;
}
function buildTokenChart(stats, range, today, dayCount, daysBack = 0) {
  const colors = modelColors(stats);
  const slots = [...colors.values(), OTHER_COLOR];
  const byDate = new Map(stats.dailyTokens.map((row) => [row.date, row]));
  const from = rangeStart(stats, range, today);
  const through = dayNumber(stats.computedThrough);
  const dayOf = (day) => {
    const date = dateOf(day);
    const row = byDate.get(date);
    const models = Object.entries(row?.tokensByModel ?? {}).filter(([, tokens]) => tokens > 0).map(([name, tokens]) => ({ name, tokens, color: colorOf(colors, name) })).sort((a, b) => b.tokens - a.tokens);
    const segments = slots.map((color) => ({ color, tokens: models.filter((m) => m.color === color).reduce((n, m) => n + m.tokens, 0) })).filter((segment) => segment.tokens > 0);
    return {
      date,
      total: models.reduce((n, m) => n + m.tokens, 0),
      segments,
      models,
      isPending: day > through,
      isEstimated: row?.isEstimated === true
    };
  };
  const max = Math.max(
    0,
    ...stats.dailyTokens.filter((row) => row.date >= from && row.date <= today).map((row) => sum(row.tokensByModel))
  );
  const last = dayNumber(today) - daysBack;
  const days = [];
  for (let day = Math.max(dayNumber(from), last - dayCount + 1); day <= last; day += 1) days.push(dayOf(day));
  return { days, max, computedThrough: stats.computedThrough };
}
function tokenSpan(chart) {
  const first = chart.days[0]?.date;
  const last = chart.days.at(-1)?.date;
  return first === void 0 || last === void 0 ? "" : spanOf(first, last);
}
function niceCeiling(n) {
  if (n <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 2.5, 5, 10].find((step) => step * power >= n) ?? 10) * power;
}
var BARS_STYLE = [
  SVG_FONT,
  SVG_TIPS,
  ".g{stroke:#e4e8f2}.base{stroke:#b8c2d6}.x{text-anchor:middle}.y{text-anchor:end}",
  ".w{fill:transparent}.c{outline:none}.c:hover .w,.c:focus-visible .w{fill:#3a6ff7;fill-opacity:.08}",
  SVG_DARK_MEDIA,
  ".g{stroke:#232836}.base{stroke:#40485e}.c:hover .w,.c:focus-visible .w{fill:#7aa2ff;fill-opacity:.11}}",
  SVG_DARK_ATTR,
  '[data-theme="dark"] .g{stroke:#232836}[data-theme="dark"] .base{stroke:#40485e}[data-theme="dark"] .c:hover .w,[data-theme="dark"] .c:focus-visible .w{fill:#7aa2ff;fill-opacity:.11}',
  SVG_LIGHT_ATTR,
  '[data-theme="light"] .g{stroke:#e4e8f2}[data-theme="light"] .base{stroke:#b8c2d6}[data-theme="light"] .c:hover .w,[data-theme="light"] .c:focus-visible .w{fill:#3a6ff7;fill-opacity:.08}'
].join("");
var ANSI_RESET = "\x1B[0m";
var ANSI_BOLD = "\x1B[1m";
var ANSI_DIM = "\x1B[2m";
var TERMINAL_MUTED = 9278885;
var TERMINAL_ACCENT = 8037119;
var TERMINAL_LEVELS = [2435638, 1982330, 2974404, 5014263, 10404095];
var TERMINAL_LEFT = 4;
var TERMINAL_AXIS = 6;
var BAR_ROWS = 8;
var BLOCK_CHARS = [" ", "\u2581", "\u2582", "\u2583", "\u2584", "\u2585", "\u2586", "\u2587", "\u2588"];
function rgb(hex) {
  const r = hex >> 16 & 255;
  const g = hex >> 8 & 255;
  const b = hex & 255;
  return `\x1B[38;2;${r};${g};${b}m`;
}
function paint(text, hex) {
  return `${rgb(hex)}${text}${ANSI_RESET}`;
}
function terminalWeeks(columns) {
  return Math.max(4, Math.min(YEAR_WEEKS, Math.floor((columns - TERMINAL_LEFT) / 2)));
}
function terminalDays(columns) {
  return Math.max(7, Math.floor((columns - TERMINAL_AXIS) / 2));
}
function heatmapAnsi(calendar) {
  const cols = TERMINAL_LEFT + calendar.weeks.length * 2;
  const monthChars = Array(cols).fill(" ");
  for (const { week, label } of spacedMonths(calendar.months, 3)) {
    const pos = TERMINAL_LEFT + week * 2;
    for (let i = 0; i < label.length && pos + i < cols; i += 1) {
      monthChars[pos + i] = label[i];
    }
  }
  const lines = [paint(monthChars.join("").trimEnd(), TERMINAL_MUTED)];
  const dayNames = { 1: "Mon ", 3: "Wed ", 5: "Fri " };
  for (let weekday = 0; weekday < 7; weekday += 1) {
    let row = paint(dayNames[weekday] ?? "    ", TERMINAL_MUTED);
    for (let week = 0; week < calendar.weeks.length; week += 1) {
      const day = calendar.weeks[week]?.[weekday] ?? null;
      if (day === null) {
        row += "  ";
      } else if (day.isPending) {
        row += paint("\u25A1 ", TERMINAL_MUTED);
      } else {
        row += paint("\u25A0 ", TERMINAL_LEVELS[day.level]);
      }
    }
    lines.push(row.trimEnd());
  }
  const legend = " ".repeat(Math.max(0, cols - 19)) + paint("Less ", TERMINAL_MUTED) + TERMINAL_LEVELS.map((c) => paint("\u25A0 ", c)).join("") + paint("More", TERMINAL_MUTED);
  lines.push(legend);
  return lines.join("\n");
}
function tokenBarsAnsi(chart) {
  const top = niceCeiling(chart.max);
  const cols = TERMINAL_AXIS + chart.days.length * 2;
  const rows = [];
  for (let r = BAR_ROWS - 1; r >= 0; r -= 1) {
    let axis = " ".repeat(TERMINAL_AXIS);
    if (r === BAR_ROWS - 1) axis = paint(`${compact(top).padStart(TERMINAL_AXIS - 1)} `, TERMINAL_MUTED);
    else if (r === Math.floor(BAR_ROWS / 2) - 1) axis = paint(`${compact(top / 2).padStart(TERMINAL_AXIS - 1)} `, TERMINAL_MUTED);
    else if (r === 0) axis = paint(`${"0".padStart(TERMINAL_AXIS - 1)} `, TERMINAL_MUTED);
    let line = axis;
    for (const day of chart.days) {
      let reach = 0;
      const tops = day.segments.map((seg) => ({
        color: seg.color,
        top: reach += seg.tokens / top * BAR_ROWS * 8
      }));
      const height = day.total > 0 ? Math.max(1, Math.round(reach)) : 0;
      const cellLow = r * 8;
      if (height <= cellLow) {
        line += "  ";
      } else {
        const filled = Math.min(8, height - cellLow);
        const mid = cellLow + filled / 2;
        const colorHex = (tops.find((seg) => seg.top >= mid) ?? tops.at(-1))?.color ?? "#3a6ff7";
        line += paint(`${BLOCK_CHARS[filled]} `, parseInt(colorHex.slice(1), 16));
      }
    }
    rows.push(line.trimEnd());
  }
  const axisChars = Array(cols).fill(" ");
  let free = TERMINAL_AXIS;
  chart.days.forEach((day, i) => {
    const col = TERMINAL_AXIS + i * 2;
    const label = shortDate(day.date);
    if (col < free || col + label.length > cols) return;
    for (let k = 0; k < label.length; k += 1) axisChars[col + k] = label[k];
    free = col + label.length + 2;
  });
  rows.push(paint(axisChars.join("").trimEnd(), TERMINAL_MUTED));
  return rows.join("\n");
}
function renderTerminalView(stats, opts) {
  const today = localToday(Date.now());
  const summary = summarize(stats, opts.range, today);
  const columns = Math.max(40, opts.columns);
  const rangeLabel = opts.range === "all" ? "All" : opts.range;
  const tabLabel = opts.tab === "overview" ? "Overview" : "Models";
  const header = `${ANSI_BOLD}${paint("\u25C6 Gemini Stats", TERMINAL_ACCENT)}${ANSI_RESET}  ${paint(`[${tabLabel}]`, 15132908)}  ${paint(`Range: ${rangeLabel}`, TERMINAL_MUTED)}`;
  const freshness = stats.updatedAt === null ? `counted through ${shortDate(stats.computedThrough)}` : `updated ${clockTime(stats.updatedAt)}`;
  const lines = [header, ""];
  if (opts.tab === "overview") {
    const hour = peakHour(stats.hourCounts);
    const fav = summary.models[0] ? modelLabel(summary.models[0].name) : "\u2014";
    const metricPairs = [
      ["Sessions", withCommas(summary.sessions)],
      ["Messages", withCommas(summary.messages)],
      ["Total tokens", compact(summary.tokens)],
      ["Active days", `${summary.activeDays} of ${summary.spanDays}`],
      ["Current streak", plural(summary.currentStreak, "day")],
      ["Longest streak", plural(summary.longestStreak, "day")],
      opts.range === "all" && hour ? ["Peak hour", hour] : ["Most active day", summary.busiest ? shortDate(summary.busiest.date) : "\u2014"],
      ["Favorite model", fav]
    ];
    const perRow = columns >= 76 ? 4 : 2;
    const colW = Math.floor(columns / perRow);
    for (let i = 0; i < metricPairs.length; i += perRow) {
      const slice = metricPairs.slice(i, i + perRow);
      lines.push(slice.map(([lbl]) => paint(lbl.padEnd(colW), TERMINAL_MUTED)).join(""));
      lines.push(slice.map(([, val]) => `${ANSI_BOLD}${val.padEnd(colW)}${ANSI_RESET}`).join(""));
      lines.push("");
    }
    const visible = terminalWeeks(columns);
    const maxBack = YEAR_WEEKS - visible;
    const back = Math.min(opts.weeksBack ?? 0, maxBack);
    const cal = buildCalendar(stats, today, visible, back);
    lines.push(heatmapAnsi(cal));
    const fact = funFact(summary.tokens);
    lines.push("");
    lines.push(
      paint(
        `Messages per day, ${calendarSpan(cal)}, ${freshness}.${fact ? ` ${fact}` : ""}`,
        TERMINAL_MUTED
      )
    );
  } else {
    const colors = modelColors(stats);
    const shownDays = Math.min(summary.spanDays, terminalDays(columns));
    const maxDaysBack = Math.max(0, summary.spanDays - shownDays);
    const back = Math.min(opts.daysBack ?? 0, maxDaysBack);
    const chart = buildTokenChart(stats, opts.range, today, shownDays, back);
    if (summary.models.length === 0) {
      lines.push(paint("No tokens recorded in this range.", TERMINAL_MUTED));
    } else {
      lines.push(tokenBarsAnsi(chart));
      lines.push("");
      lines.push(paint(`Tokens per day, ${tokenSpan(chart)}, ${freshness}.`, TERMINAL_MUTED));
      lines.push("");
      for (const m of summary.models) {
        const hex = parseInt(colorOf(colors, m.name).slice(1), 16);
        const pct = summary.tokens > 0 ? Math.round(m.tokens / summary.tokens * 100) : 0;
        const name = modelLabel(m.name);
        const stat = `${compact(m.tokens)} \xB7 ${pct}%`;
        const pad = Math.max(2, Math.min(54, columns - 4) - name.length - stat.length);
        lines.push(`${paint("\u25A0", hex)} ${name}${" ".repeat(pad)}${ANSI_DIM}${stat}${ANSI_RESET}`);
      }
    }
  }
  if (opts.interactive) {
    lines.push("");
    lines.push(
      paint(
        "[Tab/1/2] View  [a/m/w] All/30d/7d  [[ / ]] Earlier/Later  [r] Refresh  [q] Quit",
        TERMINAL_MUTED
      )
    );
  }
  return lines.join("\n");
}

// src/cli.ts
var execFileAsync = promisify(execFile);
function getScannerPath() {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  return resolve(__dirname, "..", "scripts", "scan_transcripts.py");
}
async function scanStats(configDir, stateFile) {
  const args = ["-I", getScannerPath()];
  if (configDir) args.push("--config-dir", configDir);
  if (stateFile) args.push("--state", stateFile);
  else args.push("--state", join(homedir(), ".cache", "gemini-usage-stats", "scan-state.json"));
  const { stdout } = await execFileAsync("python3", args, {
    timeout: 12e4,
    maxBuffer: 16 * 1024 * 1024
  });
  return JSON.parse(stdout);
}
function parseFlags(argv) {
  let watch = false;
  let jsonOut = false;
  let tab = "overview";
  let range = "all";
  let configDir;
  let stateFile;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--watch" || arg === "-w") watch = true;
    else if (arg === "--json") jsonOut = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--tab" && argv[i + 1]) {
      const val = argv[++i];
      if (val === "overview" || val === "models") tab = val;
    } else if (arg.startsWith("--tab=")) {
      const val = arg.slice("--tab=".length);
      if (val === "overview" || val === "models") tab = val;
    } else if (arg === "--range" && argv[i + 1]) {
      const val = argv[++i];
      if (val === "all" || val === "30d" || val === "7d") range = val;
    } else if (arg.startsWith("--range=")) {
      const val = arg.slice("--range=".length);
      if (val === "all" || val === "30d" || val === "7d") range = val;
    } else if (arg === "--config-dir" && argv[i + 1]) {
      configDir = argv[++i];
    } else if (arg === "--state" && argv[i + 1]) {
      stateFile = argv[++i];
    }
  }
  return { watch, jsonOut, tab, range, configDir, stateFile, help };
}
function printHelp() {
  console.log(`gemini-stats \u2014 Antigravity & Gemini CLI usage stats

Usage:
  gemini-stats [options]

Options:
  -w, --watch              Live interactive sidebar mode (for tmux / split panes)
      --tab <overview|models>   Initial view tab (default: overview)
      --range <all|30d|7d>      Time range filter (default: all)
      --json               Print raw UsageStats JSON (importable into Chrome extension)
      --config-dir <dir>   Override ~/.gemini directory
      --state <file>       Override incremental cache JSON path
  -h, --help               Show this help

Interactive keys (--watch):
  Tab / 1 / 2   Switch Overview / Models
  a / m / w     Switch All / 30d / 7d
  [ / ]         Page Earlier / Later
  r             Force refresh now
  q / Ctrl-C    Quit`);
}
async function runWatch(initialTab, initialRange, configDir, stateFile) {
  let tab = initialTab;
  let range = initialRange;
  let weeksBack = 0;
  let daysBack = 0;
  let stats = await scanStats(configDir, stateFile);
  let refreshing = false;
  const cleanup = () => {
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {
      }
      process.stdin.pause();
    }
    process.stdout.write("\x1B[?25h\x1B[?1049l");
  };
  const draw = () => {
    const columns = process.stdout.columns || 80;
    const output = renderTerminalView(stats, {
      tab,
      range,
      columns,
      weeksBack,
      daysBack,
      interactive: true
    });
    process.stdout.write("\x1B[2J\x1B[H" + output + "\n");
  };
  const refresh = async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      stats = await scanStats(configDir, stateFile);
      draw();
    } catch {
    } finally {
      refreshing = false;
    }
  };
  process.stdout.write("\x1B[?1049h\x1B[?25l");
  draw();
  const timer = setInterval(() => {
    void refresh();
  }, 5e3);
  const onResize = () => draw();
  process.stdout.on("resize", onResize);
  const exitClean = () => {
    clearInterval(timer);
    process.stdout.off("resize", onResize);
    cleanup();
    process.exit(0);
  };
  process.on("SIGINT", exitClean);
  process.on("SIGTERM", exitClean);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (key) => {
      if (key === "q" || key === "") {
        exitClean();
      } else if (key === "	" || key === "1" || key === "2") {
        if (key === "1") tab = "overview";
        else if (key === "2") tab = "models";
        else tab = tab === "overview" ? "models" : "overview";
        draw();
      } else if (key === "a") {
        range = "all";
        daysBack = 0;
        draw();
      } else if (key === "m") {
        range = "30d";
        daysBack = 0;
        draw();
      } else if (key === "w") {
        range = "7d";
        daysBack = 0;
        draw();
      } else if (key === "[" || key === "\x1B[D" || key === "h") {
        const cols = process.stdout.columns || 80;
        if (tab === "overview") {
          const vis = terminalWeeks(cols);
          const maxBack = Math.max(0, YEAR_WEEKS - vis);
          weeksBack = paged(weeksBack, 1, Math.max(4, Math.floor(vis / 2)), maxBack);
        } else {
          const summary = summarize(stats, range, localToday(Date.now()));
          const shown = Math.min(summary.spanDays, terminalDays(cols));
          const maxBack = Math.max(0, summary.spanDays - shown);
          daysBack = paged(daysBack, 1, Math.max(7, Math.floor(shown / 2)), maxBack);
        }
        draw();
      } else if (key === "]" || key === "\x1B[C" || key === "l") {
        const cols = process.stdout.columns || 80;
        if (tab === "overview") {
          const vis = terminalWeeks(cols);
          const maxBack = Math.max(0, YEAR_WEEKS - vis);
          weeksBack = paged(weeksBack, -1, Math.max(4, Math.floor(vis / 2)), maxBack);
        } else {
          const summary = summarize(stats, range, localToday(Date.now()));
          const shown = Math.min(summary.spanDays, terminalDays(cols));
          const maxBack = Math.max(0, summary.spanDays - shown);
          daysBack = paged(daysBack, -1, Math.max(7, Math.floor(shown / 2)), maxBack);
        }
        draw();
      } else if (key === "r") {
        void refresh();
      }
    });
  }
}
async function main() {
  const opts = parseFlags(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.watch) {
    await runWatch(opts.tab, opts.range, opts.configDir, opts.stateFile);
    return;
  }
  const stats = await scanStats(opts.configDir, opts.stateFile);
  if (opts.jsonOut) {
    process.stdout.write(JSON.stringify(stats, null, 2) + "\n");
    return;
  }
  const columns = process.stdout.columns || 80;
  console.log(
    renderTerminalView(stats, {
      tab: opts.tab,
      range: opts.range,
      columns,
      interactive: false
    })
  );
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
