// src/stats.ts
var DAY_MS = 864e5;
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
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
function longDate(date) {
  const day = new Date(dayNumber(date) * DAY_MS);
  return `${WEEKDAYS[day.getUTCDay()]}, ${shortDate(date)}, ${day.getUTCFullYear()}`;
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
var SVG_CELL = 11;
var SVG_STEP = 13;
var SVG_LEFT = 30;
var SVG_TOP = 16;
var SVG_LEGEND = 24;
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
var TIP_PAD = 8;
var TIP_SWATCH = 12;
function svgWeeks(pixelWidth) {
  return Math.max(8, Math.min(YEAR_WEEKS, Math.floor((pixelWidth - SVG_LEFT) / SVG_STEP)));
}
var xml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
var r1 = (n) => Math.round(n * 10) / 10;
function tipSize(lines) {
  const longest = Math.max(...lines.map((line) => line.text.length * 6.2 + (line.swatch ? TIP_SWATCH : 0)));
  return { width: Math.ceil(longest) + TIP_PAD * 2, height: 8 + 14 * lines.length };
}
function tipAt(lines, x, y, width, height) {
  const swatches = [];
  const spans = lines.map((line, i) => {
    if (line.swatch) {
      swatches.push(
        `<rect fill="${line.swatch}" x="${r1(x + TIP_PAD)}" y="${r1(y + 7 + i * 14)}" width="8" height="8" rx="2"/>`
      );
    }
    const lineX = r1(x + TIP_PAD + (line.swatch ? TIP_SWATCH : 0));
    return i === 0 ? `<tspan>${xml(line.text)}</tspan>` : `<tspan x="${lineX}" dy="14">${xml(line.text)}</tspan>`;
  });
  return `<rect class="b" x="${r1(x)}" y="${r1(y)}" width="${width}" height="${height}" rx="4"/>${swatches.join("")}<text x="${r1(x + TIP_PAD)}" y="${r1(y + 15)}">${spans.join("")}</text>`;
}
function dayTip(day, computedThrough) {
  const when = { text: longDate(day.date) };
  if (day.isPending) return [when, { text: `Not counted yet (counted through ${shortDate(computedThrough)})` }];
  if (day.messages === 0) return [when, { text: "No activity" }];
  return [
    when,
    {
      text: `${plural(day.messages, "message")} \xB7 ${plural(day.sessions, "session")} \xB7 ${plural(day.toolCalls, "tool call")}`
    }
  ];
}
function squareTip(lines, cellX, cellY, width) {
  const size = tipSize(lines);
  const boxWidth = Math.min(width, size.width);
  const x = Math.max(0, Math.min(width - boxWidth, cellX + SVG_CELL / 2 - boxWidth / 2));
  const above = cellY - size.height - 4;
  return tipAt(lines, x, above >= 0 ? above : cellY + SVG_CELL + 4, boxWidth, size.height);
}
function heatmapSvg(calendar) {
  const width = SVG_LEFT + calendar.weeks.length * SVG_STEP;
  const height = SVG_TOP + 7 * SVG_STEP + SVG_LEGEND;
  const parts = [];
  for (const { week, label } of spacedMonths(calendar.months, 3)) {
    parts.push(`<text x="${SVG_LEFT + week * SVG_STEP}" y="${SVG_TOP - 5}">${label}</text>`);
  }
  for (const [weekday, label] of [
    [1, "Mon"],
    [3, "Wed"],
    [5, "Fri"]
  ]) {
    parts.push(`<text x="0" y="${SVG_TOP + weekday * SVG_STEP + 9}">${label}</text>`);
  }
  const tips = [];
  const tipRules = [];
  calendar.weeks.forEach((column, week) => {
    column.forEach((day, weekday) => {
      if (day === null) return;
      const x = SVG_LEFT + week * SVG_STEP;
      const y = SVG_TOP + weekday * SVG_STEP;
      const id = tips.length;
      const tipText = dayTip(day, calendar.computedThrough).map((l) => l.text).join(": ");
      parts.push(
        day.isPending ? `<rect id="c${id}" class="d p" tabindex="0" aria-label="${xml(tipText)}" x="${x + 0.5}" y="${y + 0.5}" width="${SVG_CELL - 1}" height="${SVG_CELL - 1}" rx="2"/>` : `<rect id="c${id}" class="d l${day.level}" tabindex="0" aria-label="${xml(tipText)}" x="${x}" y="${y}" width="${SVG_CELL}" height="${SVG_CELL}" rx="2"/>`
      );
      tips.push(`<g class="t" id="t${id}">${squareTip(dayTip(day, calendar.computedThrough), x, y, width)}</g>`);
      tipRules.push(`#c${id}:hover~#t${id},#c${id}:focus-visible~#t${id}{display:inline}`);
    });
  });
  const legendY = SVG_TOP + 7 * SVG_STEP + 8;
  const swatches = width - 36 - 5 * SVG_STEP;
  parts.push(`<text x="${swatches - 26}" y="${legendY + 9}">Less</text>`);
  for (let level = 0; level <= 4; level += 1) {
    parts.push(
      `<rect class="l${level}" x="${swatches + level * SVG_STEP}" y="${legendY}" width="${SVG_CELL}" height="${SVG_CELL}" rx="2"/>`
    );
  }
  parts.push(`<text x="${swatches + 5 * SVG_STEP + 3}" y="${legendY + 9}">More</text>`);
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Activity heatmap"><style>${HEATMAP_STYLE}${tipRules.join("")}</style>${parts.join("")}${tips.join("")}</svg>`;
  return { source, width, height };
}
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
var BAR_LEFT = 36;
var BAR_TOP = 8;
var BAR_PLOT = 120;
var BAR_BOTTOM = 18;
var BAR_MIN_STEP = 8;
var BAR_WIDEST = 24;
var BAR_GAP = 2;
var BAR_MOST_DAYS = 62;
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
var barsWidth = (pixelWidth) => Math.max(220, Math.floor(pixelWidth));
function svgDays(pixelWidth) {
  return Math.max(7, Math.min(BAR_MOST_DAYS, Math.floor((barsWidth(pixelWidth) - BAR_LEFT) / BAR_MIN_STEP)));
}
function tokenTip(day, computedThrough) {
  const when = { text: longDate(day.date) };
  if (day.isPending) return [when, { text: `Not counted yet (counted through ${shortDate(computedThrough)})` }];
  if (day.total === 0) return [when, { text: "No tokens" }];
  return [
    when,
    { text: `${compact(day.total)} tokens` },
    ...day.models.map((model) => ({ text: `${modelLabel(model.name)} \xB7 ${compact(model.tokens)}`, swatch: model.color })),
    ...day.isEstimated ? [{ text: "Estimated from web chat text" }] : []
  ];
}
function barTop(x, width, top, bottom, color) {
  const r = Math.min(4, width / 2, bottom - top);
  return `<path fill="${color}" d="M${r1(x)} ${r1(bottom)}V${r1(top + r)}Q${r1(x)} ${r1(top)} ${r1(x + r)} ${r1(top)}H${r1(x + width - r)}Q${r1(x + width)} ${r1(top)} ${r1(x + width)} ${r1(top + r)}V${r1(bottom)}Z"/>`;
}
function tokenBarsSvg(chart, pixelWidth) {
  const width = barsWidth(pixelWidth);
  const height = BAR_TOP + BAR_PLOT + BAR_BOTTOM;
  const step = (width - BAR_LEFT) / Math.max(1, chart.days.length);
  const barWidth = Math.max(2, Math.min(BAR_WIDEST, step - BAR_GAP));
  const top = niceCeiling(chart.max);
  const baseline = BAR_TOP + BAR_PLOT;
  const parts = [];
  for (const share of [0, 0.5, 1]) {
    const y = Math.round(baseline - share * BAR_PLOT) + 0.5;
    parts.push(`<line class="${share === 0 ? "base" : "g"}" x1="${BAR_LEFT}" x2="${width}" y1="${y}" y2="${y}"/>`);
    parts.push(`<text class="y" x="${BAR_LEFT - 6}" y="${y + 3}">${share === 0 ? "0" : compact(top * share)}</text>`);
  }
  const every = Math.ceil(46 / step);
  chart.days.forEach((day, i) => {
    if ((chart.days.length - 1 - i) % every !== 0) return;
    const x = Math.min(width - 18, Math.max(BAR_LEFT + 18, BAR_LEFT + (i + 0.5) * step));
    parts.push(`<text class="x" x="${r1(x)}" y="${baseline + 14}">${shortDate(day.date)}</text>`);
  });
  const tips = [];
  const tipRules = [];
  chart.days.forEach((day, i) => {
    const columnX = BAR_LEFT + i * step;
    const barX = columnX + (step - barWidth) / 2;
    const bars = [];
    let y = baseline;
    day.segments.forEach((segment, k) => {
      const h = segment.tokens / top * BAR_PLOT;
      if (k === day.segments.length - 1) {
        bars.push(barTop(barX, barWidth, y - Math.max(1, h), y, segment.color));
      } else {
        const drawn = Math.max(1, h - BAR_GAP);
        bars.push(
          `<rect fill="${segment.color}" x="${r1(barX)}" y="${r1(y - drawn)}" width="${r1(barWidth)}" height="${r1(drawn)}"/>`
        );
      }
      y -= h;
    });
    const tipLines = tokenTip(day, chart.computedThrough);
    const label = tipLines.map((l) => l.text).join(", ");
    parts.push(
      `<g class="c" id="c${i}" tabindex="0" aria-label="${xml(label)}"><rect class="w" x="${r1(columnX)}" y="${BAR_TOP}" width="${r1(step)}" height="${BAR_PLOT}"/>${bars.join("")}</g>`
    );
    const size = tipSize(tipLines);
    const boxWidth = Math.min(width, size.width);
    const right = columnX + step + 4;
    const x = right + boxWidth <= width ? right : Math.max(0, columnX - 4 - boxWidth);
    tips.push(`<g class="t" id="t${i}">${tipAt(tipLines, x, BAR_TOP, boxWidth, size.height)}</g>`);
    tipRules.push(`#c${i}:hover~#t${i},#c${i}:focus-visible~#t${i}{display:inline}`);
  });
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily tokens by model"><style>${BARS_STYLE}${tipRules.join("")}</style>${parts.join("")}${tips.join("")}</svg>`;
  return { source, width, height };
}

// src/ui-core.ts
var TABS = [
  { id: "overview", label: "Overview" },
  { id: "models", label: "Models" }
];
var RANGES = [
  { id: "all", label: "All" },
  { id: "30d", label: "30d" },
  { id: "7d", label: "7d" }
];
function wireToolbarRovingTabindex(toolbar) {
  if ("focusGroup" in HTMLElement.prototype) return;
  const items = Array.from(toolbar.querySelectorAll("button"));
  if (items.length === 0) return;
  let active = items.findIndex((b) => b.getAttribute("aria-pressed") === "true");
  if (active < 0) active = 0;
  items.forEach((b, i) => {
    b.tabIndex = i === active ? 0 : -1;
  });
  toolbar.addEventListener("focusin", (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const idx = items.indexOf(target);
    if (idx < 0) return;
    items.forEach((b, i) => {
      b.tabIndex = i === idx ? 0 : -1;
    });
  });
  toolbar.addEventListener("keydown", (ev) => {
    const current = document.activeElement;
    if (!(current instanceof HTMLButtonElement)) return;
    const idx = items.indexOf(current);
    if (idx < 0) return;
    const rtl = getComputedStyle(toolbar).direction === "rtl";
    let nextIdx = null;
    if (ev.key === "ArrowRight") nextIdx = (idx + (rtl ? -1 : 1) + items.length) % items.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx + (rtl ? 1 : -1) + items.length) % items.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = items.length - 1;
    if (nextIdx !== null) {
      ev.preventDefault();
      items[nextIdx].focus();
    }
  });
}
function createStatsController(root, hooks = {}) {
  const state = {
    stats: null,
    tab: "overview",
    range: "all",
    weeksBack: 0,
    daysBack: 0,
    loading: true,
    error: null,
    width: Math.max(240, root.clientWidth - 52 || 340)
  };
  const ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width;
    if (typeof w === "number" && w > 0) {
      const next = Math.max(240, Math.floor(w - 28));
      if (Math.abs(next - state.width) >= 12) {
        state.width = next;
        render();
      }
    }
  });
  ro.observe(root);
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    for (const child of children) {
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }
  function makeToolbar() {
    const bar = el("div", {
      class: "toolbar",
      role: "toolbar",
      focusgroup: "toolbar wrap",
      "aria-label": "Stats view and range controls"
    });
    const left = el("div", { class: "toolbar-left" });
    const tabGroup = el("div", { class: "seg-group", role: "group", "aria-label": "View" });
    for (const opt of TABS) {
      const btn = el(
        "button",
        {
          type: "button",
          class: "btn",
          "aria-pressed": String(state.tab === opt.id)
        },
        [opt.label]
      );
      btn.addEventListener("click", () => {
        if (state.tab !== opt.id) {
          state.tab = opt.id;
          render();
        }
      });
      tabGroup.append(btn);
    }
    const sep = el("span", { class: "toolbar-sep", role: "separator", "aria-orientation": "vertical" });
    const rangeGroup = el("div", { class: "seg-group", role: "group", "aria-label": "Time range" });
    for (const opt of RANGES) {
      const btn = el(
        "button",
        {
          type: "button",
          class: "btn",
          "aria-pressed": String(state.range === opt.id)
        },
        [opt.label]
      );
      btn.addEventListener("click", () => {
        if (state.range !== opt.id) {
          state.range = opt.id;
          state.daysBack = 0;
          render();
        }
      });
      rangeGroup.append(btn);
    }
    left.append(tabGroup, sep, rangeGroup);
    bar.append(left);
    if (hooks.onRefresh) {
      const refreshBtn = el(
        "button",
        {
          type: "button",
          class: "btn btn-secondary",
          "aria-label": "Refresh stats",
          title: "Refresh stats"
        },
        ["\u21BB"]
      );
      refreshBtn.addEventListener("click", () => hooks.onRefresh?.());
      bar.append(refreshBtn);
    }
    wireToolbarRovingTabindex(bar);
    return bar;
  }
  function makePager(back, maxBack, spanText, onMove) {
    if (maxBack <= 0) return null;
    const row = el("div", { class: "pager" });
    const earlier = el(
      "button",
      {
        type: "button",
        class: "btn btn-secondary",
        "aria-disabled": String(back >= maxBack)
      },
      ["\u2039 Earlier"]
    );
    earlier.addEventListener("click", () => {
      if (back < maxBack) onMove(1);
    });
    const span = el("span", { class: "caption" }, [spanText]);
    const later = el(
      "button",
      {
        type: "button",
        class: "btn btn-secondary",
        "aria-disabled": String(back === 0)
      },
      ["Later \u203A"]
    );
    later.addEventListener("click", () => {
      if (back > 0) onMove(-1);
    });
    row.append(earlier, span, later);
    return row;
  }
  function render() {
    root.replaceChildren();
    const shell = el("main", { class: "stats-shell" });
    shell.append(makeToolbar());
    if (state.stats === null) {
      const box = el("div", { class: "empty-state" });
      box.append(el("div", {}, [state.error ?? (state.loading ? "Loading your usage stats\u2026" : "No usage recorded yet.")]));
      if (state.error && hooks.onRefresh) {
        const retry = el("button", { type: "button", class: "btn btn-secondary" }, ["Try again"]);
        retry.addEventListener("click", () => hooks.onRefresh?.());
        box.append(retry);
      }
      if (hooks.renderFooterExtra) {
        const extra = el("div", { class: "extra-bar" });
        hooks.renderFooterExtra(extra);
        box.append(extra);
      }
      shell.append(box);
      root.append(shell);
      return;
    }
    const current = state.stats;
    if (current.daily.length === 0) {
      const box = el("div", { class: "empty-state" }, ["No usage recorded yet."]);
      if (hooks.renderFooterExtra) {
        const extra = el("div", { class: "extra-bar" });
        hooks.renderFooterExtra(extra);
        box.append(extra);
      }
      shell.append(box);
      root.append(shell);
      return;
    }
    const today = localToday(Date.now());
    const summary = summarize(current, state.range, today);
    const freshness = current.updatedAt === null ? `counted through ${shortDate(current.computedThrough)}` : `updated ${clockTime(current.updatedAt)}`;
    if (state.tab === "overview") {
      const hour = peakHour(current.hourCounts);
      const tiles = [
        ["Sessions", withCommas(summary.sessions)],
        ["Messages", withCommas(summary.messages)],
        ["Total tokens", compact(summary.tokens)],
        ["Active days", `${summary.activeDays} of ${summary.spanDays}`],
        ["Current streak", plural(summary.currentStreak, "day")],
        ["Longest streak", plural(summary.longestStreak, "day")],
        state.range === "all" && hour ? ["Peak hour", hour] : ["Most active day", summary.busiest ? shortDate(summary.busiest.date) : "\u2014"],
        ["Favorite model", summary.models[0] ? modelLabel(summary.models[0].name) : "\u2014"]
      ];
      const grid = el("section", { class: "tiles-grid", "aria-label": "Usage summary" });
      for (const [label, value] of tiles) {
        grid.append(
          el("div", { class: "tile" }, [
            el("span", { class: "tile-label" }, [label]),
            el("span", { class: "tile-value" }, [value])
          ])
        );
      }
      shell.append(grid);
      const visible = svgWeeks(state.width);
      const maxBack = Math.max(0, YEAR_WEEKS - visible);
      const back = Math.min(state.weeksBack, maxBack);
      const step = Math.max(4, Math.floor(visible / 2));
      const cal = buildCalendar(current, today, visible, back);
      const { source } = heatmapSvg(cal);
      const card = el("section", { class: "chart-card", "aria-label": "Activity heatmap" });
      const host = el("div", { class: "chart-host" });
      host.innerHTML = source;
      card.append(host);
      const pager = makePager(back, maxBack, calendarSpan(cal), (dir) => {
        state.weeksBack = paged(back, dir, step, maxBack);
        render();
      });
      if (pager) card.append(pager);
      const fact = funFact(summary.tokens);
      const captionText = `Messages per day${maxBack > 0 ? "" : `, ${calendarSpan(cal)}`}, ${freshness}.${fact ? ` ${fact}` : ""}`;
      card.append(el("div", { class: "caption" }, [captionText]));
      if (state.error) {
        card.append(el("div", { class: "caption" }, [`Scan warning: ${state.error}`]));
      }
      shell.append(card);
    } else {
      const colors = modelColors(current);
      const shownDays = Math.min(summary.spanDays, svgDays(state.width));
      const maxDaysBack = Math.max(0, summary.spanDays - shownDays);
      const back = Math.min(state.daysBack, maxDaysBack);
      const step = Math.max(7, Math.floor(shownDays / 2));
      const chart = buildTokenChart(current, state.range, today, shownDays, back);
      const span = tokenSpan(chart);
      const card = el("section", { class: "chart-card", "aria-label": "Tokens per day by model" });
      if (summary.models.length === 0) {
        card.append(el("div", { class: "caption" }, ["No tokens recorded in this range."]));
      } else {
        const { source } = tokenBarsSvg(chart, state.width);
        const host = el("div", { class: "chart-host" });
        host.innerHTML = source;
        card.append(host);
        const pager = makePager(back, maxDaysBack, span, (dir) => {
          state.daysBack = paged(back, dir, step, maxDaysBack);
          render();
        });
        if (pager) card.append(pager);
        card.append(
          el("div", { class: "caption" }, [
            `Tokens per day${maxDaysBack > 0 ? "" : `, ${span}`}, ${freshness}. Tokens include prompt-cache reads.`
          ])
        );
      }
      shell.append(card);
      if (summary.models.length > 0) {
        const list = el("section", { class: "model-list", "aria-label": "Model breakdown" });
        for (const model of summary.models) {
          const swatch = el("span", { class: "swatch" });
          swatch.style.backgroundColor = colorOf(colors, model.name);
          const pct = summary.tokens > 0 ? Math.round(model.tokens / summary.tokens * 100) : 0;
          list.append(
            el("div", { class: "model-row" }, [
              el("div", { class: "model-name" }, [swatch, el("span", {}, [modelLabel(model.name)])]),
              el("span", { class: "model-tokens" }, [`${compact(model.tokens)} \xB7 ${pct}%`])
            ])
          );
        }
        shell.append(list);
      }
    }
    if (hooks.renderFooterExtra) {
      const extra = el("div", { class: "extra-bar" });
      hooks.renderFooterExtra(extra);
      shell.append(extra);
    }
    root.append(shell);
  }
  render();
  return {
    setStats(next, error = null) {
      state.stats = next;
      state.loading = false;
      state.error = error;
      render();
    },
    setTab(tab) {
      state.tab = tab;
      render();
    },
    setRange(range) {
      state.range = range;
      state.daysBack = 0;
      render();
    },
    setError(error) {
      state.loading = false;
      state.error = error;
      render();
    },
    rerender: render,
    destroy() {
      ro.disconnect();
    }
  };
}

// src/chrome-sidepanel.ts
var WEB_KEY = "geminiWebEvents";
var LOCAL_KEY = "geminiImportedLocalStats";
var MODE_KEY = "geminiSourceMode";
function buildWebUsageStats(eventsMap) {
  const entries = Object.values(eventsMap ?? {});
  if (entries.length === 0) return null;
  const dayMap = /* @__PURE__ */ new Map();
  const tokMap = /* @__PURE__ */ new Map();
  const sessionsSeen = /* @__PURE__ */ new Map();
  const hourCounts = {};
  for (const ev of entries) {
    if (!ev?.date) continue;
    let day = dayMap.get(ev.date);
    if (!day) {
      day = { date: ev.date, messageCount: 0, sessionCount: 0, toolCallCount: 0 };
      dayMap.set(ev.date, day);
    }
    day.messageCount += 1;
    const sk = ev.sessionKey || ev.date;
    const prevDate = sessionsSeen.get(sk);
    if (!prevDate || ev.date < prevDate) {
      sessionsSeen.set(sk, ev.date);
    }
    if (ev.tokens > 0 && ev.model) {
      const byModel = tokMap.get(ev.date) ?? {};
      byModel[ev.model] = (byModel[ev.model] ?? 0) + ev.tokens;
      tokMap.set(ev.date, byModel);
    }
  }
  for (const [sk, date] of sessionsSeen) {
    const day = dayMap.get(date);
    if (day) day.sessionCount += 1;
    const sample = entries.find((e) => (e.sessionKey || e.date) === sk && e.date === date);
    const h = String(sample?.hour ?? 12);
    hourCounts[h] = (hourCounts[h] ?? 0) + 1;
  }
  const daily = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const dailyTokens = [...tokMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, tokensByModel]) => ({ date, tokensByModel, isEstimated: true }));
  return {
    computedThrough: localToday(Date.now()),
    updatedAt: Date.now(),
    firstDay: daily[0]?.date ?? null,
    hourCounts,
    daily,
    dailyTokens,
    sources: { webSessions: sessionsSeen.size }
  };
}
function mergeUsageStats(local, web) {
  if (!local && !web) return null;
  if (!local) return web;
  if (!web) return local;
  const dayMap = /* @__PURE__ */ new Map();
  for (const d of local.daily) dayMap.set(d.date, { ...d });
  for (const d of web.daily) {
    const cur = dayMap.get(d.date);
    if (!cur) dayMap.set(d.date, { ...d });
    else {
      cur.messageCount += d.messageCount;
      cur.sessionCount += d.sessionCount;
      cur.toolCallCount += d.toolCallCount;
    }
  }
  const tokMap = /* @__PURE__ */ new Map();
  for (const r of local.dailyTokens) {
    tokMap.set(r.date, { tokensByModel: { ...r.tokensByModel }, isEstimated: r.isEstimated === true });
  }
  for (const r of web.dailyTokens) {
    const cur = tokMap.get(r.date) ?? { tokensByModel: {}, isEstimated: true };
    for (const [m, t] of Object.entries(r.tokensByModel)) {
      cur.tokensByModel[m] = (cur.tokensByModel[m] ?? 0) + t;
    }
    if (r.isEstimated) cur.isEstimated = true;
    tokMap.set(r.date, cur);
  }
  const hourCounts = { ...local.hourCounts };
  for (const [h, n] of Object.entries(web.hourCounts)) {
    hourCounts[h] = (hourCounts[h] ?? 0) + n;
  }
  const daily = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const dailyTokens = [...tokMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, val]) => ({
    date,
    tokensByModel: val.tokensByModel,
    ...val.isEstimated ? { isEstimated: true } : {}
  }));
  return {
    computedThrough: localToday(Date.now()),
    updatedAt: Math.max(local.updatedAt ?? 0, web.updatedAt ?? 0) || Date.now(),
    firstDay: daily[0]?.date ?? null,
    hourCounts,
    daily,
    dailyTokens
  };
}
async function boot() {
  const root = document.getElementById("app");
  const fileInput = document.getElementById("import-json-input");
  if (!root) return;
  let sourceMode = "merged";
  let webStats = null;
  let localStats = null;
  let statusNote = "";
  async function loadFromStorage() {
    const data = await chrome.storage.local.get([WEB_KEY, LOCAL_KEY, MODE_KEY]);
    webStats = buildWebUsageStats(data[WEB_KEY]);
    localStats = data[LOCAL_KEY] ?? null;
    const savedMode = data[MODE_KEY];
    if (savedMode === "merged" || savedMode === "web" || savedMode === "local") {
      sourceMode = savedMode;
    }
  }
  function activeStats() {
    if (sourceMode === "web") return webStats;
    if (sourceMode === "local") return localStats;
    return mergeUsageStats(localStats, webStats);
  }
  const controller = createStatsController(root, {
    onRefresh: () => {
      void (async () => {
        await loadFromStorage();
        controller.setStats(activeStats(), statusNote || null);
      })();
    },
    renderFooterExtra: (container) => {
      const modeRow = document.createElement("div");
      modeRow.className = "seg-group";
      modeRow.setAttribute("role", "group");
      modeRow.setAttribute("aria-label", "Data source");
      for (const [id, label] of [
        ["merged", "Merged"],
        ["web", "Web"],
        ["local", "Local"]
      ]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn";
        b.textContent = label;
        b.setAttribute("aria-pressed", String(sourceMode === id));
        b.addEventListener("click", () => {
          void (async () => {
            sourceMode = id;
            await chrome.storage.local.set({ [MODE_KEY]: id });
            controller.setStats(activeStats(), statusNote || null);
          })();
        });
        modeRow.append(b);
      }
      const actions = document.createElement("div");
      actions.className = "toolbar-left";
      const importBtn = document.createElement("button");
      importBtn.type = "button";
      importBtn.className = "btn btn-secondary";
      importBtn.textContent = "Import Local JSON";
      importBtn.title = "Import output from: gemini-stats --json > stats.json";
      importBtn.addEventListener("click", () => fileInput?.click());
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "btn btn-secondary";
      clearBtn.textContent = "Clear Web";
      clearBtn.addEventListener("click", () => {
        void (async () => {
          await chrome.runtime.sendMessage({ type: "CLEAR_WEB_EVENTS" });
          await loadFromStorage();
          statusNote = "Cleared recorded gemini.google.com events.";
          controller.setStats(activeStats(), statusNote);
        })();
      });
      actions.append(importBtn, clearBtn);
      container.append(modeRow, actions);
    }
  });
  if (fileInput) {
    fileInput.addEventListener("change", () => {
      void (async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          if (!Array.isArray(parsed.daily) || !Array.isArray(parsed.dailyTokens)) {
            throw new Error("JSON must come from `gemini-stats --json`");
          }
          await chrome.storage.local.set({ [LOCAL_KEY]: parsed });
          statusNote = `Imported ${parsed.daily.length} local days from ${file.name}.`;
          await loadFromStorage();
          controller.setStats(activeStats(), statusNote);
        } catch (err) {
          controller.setError(err instanceof Error ? err.message : String(err));
        } finally {
          fileInput.value = "";
        }
      })();
    });
  }
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area !== "local") return;
    void (async () => {
      await loadFromStorage();
      controller.setStats(activeStats(), statusNote || null);
    })();
  });
  await loadFromStorage();
  const initial = activeStats();
  if (!initial) {
    controller.setStats(
      null,
      'Visit gemini.google.com to track web chats, or click "Import Local JSON" with `gemini-stats --json` output.'
    );
  } else {
    controller.setStats(initial);
  }
}
void boot();
