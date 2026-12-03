import type { DailyActivity, StatsRange, StatsTab, UsageStats } from './types.js'

const DAY_MS = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export type Level = 0 | 1 | 2 | 3 | 4

export type CalendarDay = {
  date: string
  messages: number
  sessions: number
  toolCalls: number
  level: Level
  isPending: boolean
}

export type Calendar = {
  weeks: (CalendarDay | null)[][]
  months: { week: number; label: string }[]
  computedThrough: string
}

export type Summary = {
  messages: number
  sessions: number
  toolCalls: number
  tokens: number
  models: { name: string; tokens: number }[]
  activeDays: number
  spanDays: number
  currentStreak: number
  longestStreak: number
  busiest: { date: string; messages: number } | null
}

export const YEAR_WEEKS = 53

export function dayNumber(date: string): number {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number)
  return Date.UTC(year, month - 1, day) / DAY_MS
}

export function dateOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

export function localToday(nowMs = Date.now()): string {
  const now = new Date(nowMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function paged(back: number, direction: 1 | -1, step: number, maxBack: number): number {
  return Math.max(0, Math.min(maxBack, Math.min(back, maxBack) + direction * step))
}

function rangeStart(stats: UsageStats, range: StatsRange, today: string): string {
  if (range === '7d') return dateOf(dayNumber(today) - 6)
  if (range === '30d') return dateOf(dayNumber(today) - 29)
  return stats.firstDay ?? stats.daily[0]?.date ?? today
}

function streaks(dates: string[]): number[] {
  const runs: number[] = []
  let previous = Number.NaN
  for (const day of dates.map(dayNumber)) {
    if (day === previous + 1) runs[runs.length - 1]! += 1
    else runs.push(1)
    previous = day
  }
  return runs
}

export function summarize(stats: UsageStats, range: StatsRange, today: string): Summary {
  const from = rangeStart(stats, range, today)
  const days = stats.daily.filter(d => d.date >= from && d.date <= today)
  const active = days.filter(d => d.messageCount > 0)

  const byModel = new Map<string, number>()
  for (const row of stats.dailyTokens) {
    if (row.date < from || row.date > today) continue
    for (const [model, tokens] of Object.entries(row.tokensByModel)) {
      byModel.set(model, (byModel.get(model) ?? 0) + tokens)
    }
  }
  const models = [...byModel]
    .map(([name, tokens]) => ({ name, tokens }))
    .filter(m => m.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)

  const allActive = stats.daily.filter(d => d.messageCount > 0).map(d => d.date)
  const lastRun = streaks(allActive).at(-1) ?? 0
  const lastActive = allActive.at(-1)
  const isAlive =
    lastActive === stats.computedThrough ||
    (stats.computedThrough === today && lastActive === dateOf(dayNumber(today) - 1))
  const currentStreak = isAlive ? lastRun : 0

  const busiest = active.reduce<DailyActivity | null>(
    (best, d) => (best === null || d.messageCount > best.messageCount ? d : best),
    null,
  )

  return {
    messages: days.reduce((n, d) => n + d.messageCount, 0),
    sessions: days.reduce((n, d) => n + d.sessionCount, 0),
    toolCalls: days.reduce((n, d) => n + d.toolCallCount, 0),
    tokens: models.reduce((n, m) => n + m.tokens, 0),
    models,
    activeDays: active.length,
    spanDays: Math.max(1, dayNumber(today) - dayNumber(from) + 1),
    currentStreak,
    longestStreak: Math.max(0, ...streaks(active.map(d => d.date))),
    busiest: busiest && { date: busiest.date, messages: busiest.messageCount },
  }
}

export function levelThresholds(daily: DailyActivity[]): [number, number, number] {
  const counts = daily
    .map(d => d.messageCount)
    .filter(n => n > 0)
    .sort((a, b) => a - b)
  const at = (q: number) => counts[Math.max(0, Math.ceil(q * counts.length) - 1)] ?? 0
  return [at(0.25), at(0.5), at(0.75)]
}

export function levelOf(messages: number, [q1, q2, q3]: [number, number, number]): Level {
  if (messages <= 0) return 0
  if (messages <= q1) return 1
  if (messages <= q2) return 2
  if (messages <= q3) return 3
  return 4
}

export function buildCalendar(
  stats: UsageStats,
  today: string,
  weekCount: number,
  weeksBack = 0,
): Calendar {
  const end = dayNumber(today)
  const start = end - new Date(end * DAY_MS).getUTCDay() - (weeksBack + weekCount - 1) * 7
  const through = dayNumber(stats.computedThrough)
  const byDate = new Map(stats.daily.map(d => [d.date, d]))
  const thresholds = levelThresholds(stats.daily)

  const weeks: (CalendarDay | null)[][] = []
  const months: { week: number; label: string }[] = []
  for (let week = 0; week < weekCount; week += 1) {
    const column: (CalendarDay | null)[] = []
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const day = start + week * 7 + weekday
      if (day > end) {
        column.push(null)
        continue
      }
      const date = dateOf(day)
      const row = byDate.get(date)
      const messages = row?.messageCount ?? 0
      column.push({
        date,
        messages,
        sessions: row?.sessionCount ?? 0,
        toolCalls: row?.toolCallCount ?? 0,
        level: levelOf(messages, thresholds),
        isPending: day > through,
      })
    }
    weeks.push(column)

    const month = new Date((start + week * 7) * DAY_MS).getUTCMonth()
    const previous = week === 0 ? -1 : new Date((start + (week - 1) * 7) * DAY_MS).getUTCMonth()
    if (month !== previous) months.push({ week, label: MONTHS[month]! })
  }

  return { weeks, months, computedThrough: stats.computedThrough }
}

export function withCommas(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function compact(n: number): string {
  const steps: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'k'],
  ]
  for (const [size, suffix] of steps) {
    if (n >= size) return `${(n / size).toFixed(n / size >= 100 ? 0 : 1).replace(/\.0$/, '')}${suffix}`
  }
  return withCommas(n)
}

export function plural(n: number, word: string): string {
  return `${withCommas(n)} ${word}${n === 1 ? '' : 's'}`
}

export function clockTime(ms: number): string {
  const at = new Date(ms)
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

export function shortDate(date: string): string {
  const day = new Date(dayNumber(date) * DAY_MS)
  return `${MONTHS[day.getUTCMonth()]} ${day.getUTCDate()}`
}

export function longDate(date: string): string {
  const day = new Date(dayNumber(date) * DAY_MS)
  return `${WEEKDAYS[day.getUTCDay()]}, ${shortDate(date)}, ${day.getUTCFullYear()}`
}

export function peakHour(hourCounts: Record<string, number>): string | null {
  const [hour] = Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0] ?? []
  if (hour === undefined) return null
  const h = Number(hour)
  if (!Number.isFinite(h)) return null
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`
}

const BOOKS: [string, number][] = [
  ['The Great Gatsby', 63_000],
  ['Moby-Dick', 270_000],
  ['War and Peace', 780_000],
  ['the whole Harry Potter series', 1_440_000],
  ['the Encyclopaedia Britannica', 53_000_000],
]

export function funFact(tokens: number): string | null {
  const [book, size] = [...BOOKS].reverse().find(([, sz]) => tokens / sz >= 10) ?? BOOKS[0]!
  const times = Math.round(tokens / size)
  if (times < 2) return null
  return `You've used ~${withCommas(times)}× more tokens than ${book}.`
}

const EFFORT_LABELS: Record<string, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  thinking: 'Thinking',
}

/**
 * Formats Antigravity, Gemini CLI, Gemini Web, and Claude model IDs cleanly:
 * - `gemini-4-carbon-high` -> `Gemini 4 Carbon (High)`
 * - `gemini-4-neon-xhigh` -> `Gemini 4 Neon (XHigh)`
 * - `gemini-4-hydrogen-tiered-high` -> `Gemini 4 Hydrogen Tiered (High)`
 * - `gemini-2.5-pro` -> `Gemini 2.5 Pro`
 * - `claude-opus-4-6-thinking` -> `Claude Opus 4.6 (Thinking)`
 */
export function modelLabel(id: string): string {
  const raw = id.trim()
  if (!raw) return 'Gemini'
  if (raw === 'gemini') return 'Gemini'
  if (raw === 'gemini-cli') return 'Gemini CLI'
  if (raw === 'gemini-checkpoint') return 'Gemini Checkpoint'

  const claudeMatch = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-([a-z]+))?(?:-\d{8})?$/.exec(raw)
  if (claudeMatch) {
    const [, family = '', major, minor, suffix] = claudeMatch
    const base = `Claude ${family[0]!.toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}`
    if (suffix && EFFORT_LABELS[suffix]) return `${base} (${EFFORT_LABELS[suffix]})`
    return suffix ? `${base} ${suffix[0]!.toUpperCase()}${suffix.slice(1)}` : base
  }

  const parts = raw.split('-')
  if (parts[0] === 'gemini') {
    const rest = parts.slice(1)
    let effort: string | null = null
    if (rest.length > 1 && EFFORT_LABELS[rest[rest.length - 1]!] !== undefined) {
      effort = EFFORT_LABELS[rest.pop()!]!
    }
    const filtered = rest.filter(p => p !== 'preview' && p !== 'exp')
    const words = filtered.map(p => (/^\d+(\.\d+)?$/.test(p) ? p : `${p[0]!.toUpperCase()}${p.slice(1)}`))
    const base = ['Gemini', ...words].join(' ')
    return effort ? `${base} (${effort})` : base
  }

  return raw
    .split(/[-_]/)
    .filter(Boolean)
    .map(p => (/^\d+(\.\d+)?$/.test(p) ? p : `${p[0]!.toUpperCase()}${p.slice(1)}`))
    .join(' ')
}

function spacedMonths(months: Calendar['months'], minWeeks: number): Calendar['months'] {
  return months.filter((month, i) => {
    const next = months[i + 1]
    return next === undefined || next.week - month.week >= minWeeks
  })
}

function spanOf(first: string, last: string): string {
  const year = (date: string) => date.slice(0, 4)
  return year(first) === year(last)
    ? `${shortDate(first)} – ${shortDate(last)}, ${year(last)}`
    : `${shortDate(first)}, ${year(first)} – ${shortDate(last)}, ${year(last)}`
}

export function calendarSpan(calendar: Calendar): string {
  const days = calendar.weeks.flat().filter((day): day is CalendarDay => day !== null)
  const first = days[0]?.date
  const last = days.at(-1)?.date
  return first === undefined || last === undefined ? '' : spanOf(first, last)
}

// Antigravity blue theme constants for SVG charts.
const SVG_CELL = 11
const SVG_STEP = 13
const SVG_LEFT = 30
const SVG_TOP = 16
const SVG_LEGEND = 24
const SVG_FONT = 'text{font:10px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#5f6368}'
const SVG_TIPS =
  '.t{display:none;pointer-events:none}.t .b{fill:#141821;opacity:.95}' +
  '.t text{font-size:11px;fill:#f8faff}.t tspan:first-child{font-weight:600}'
const SVG_DARK_MEDIA =
  '@media (prefers-color-scheme:dark){' +
  'text{fill:#9ba1a9}.t .b{fill:#eef3ff}.t text{fill:#10141c}'
const SVG_DARK_ATTR =
  '[data-theme="dark"] text{fill:#9ba1a9}[data-theme="dark"] .t .b{fill:#eef3ff}[data-theme="dark"] .t text{fill:#10141c}'
const SVG_LIGHT_ATTR =
  '[data-theme="light"] text{fill:#5f6368}[data-theme="light"] .t .b{fill:#141821}[data-theme="light"] .t text{fill:#f8faff}'

const HEATMAP_STYLE = [
  SVG_FONT,
  SVG_TIPS,
  '.l0{fill:#e8ecf4}.l1{fill:#b8d0ff}.l2{fill:#6ea0ff}.l3{fill:#3a6ff7}.l4{fill:#1d43b8}',
  '.p{fill:none;stroke:#5f6368;stroke-dasharray:2 2}',
  'rect.d{outline:none}rect.d:hover,rect.d:focus-visible{stroke:#141821;stroke-width:1.5}',
  SVG_DARK_MEDIA,
  '.l0{fill:#232733}.l1{fill:#1b3668}.l2{fill:#2855ad}.l3{fill:#4c82f7}.l4{fill:#9ec0ff}',
  '.p{stroke:#9ba1a9}rect.d:hover,rect.d:focus-visible{stroke:#eef3ff}}',
  SVG_DARK_ATTR,
  '[data-theme="dark"] .l0{fill:#232733}[data-theme="dark"] .l1{fill:#1b3668}[data-theme="dark"] .l2{fill:#2855ad}[data-theme="dark"] .l3{fill:#4c82f7}[data-theme="dark"] .l4{fill:#9ec0ff}',
  '[data-theme="dark"] .p{stroke:#9ba1a9}[data-theme="dark"] rect.d:hover,[data-theme="dark"] rect.d:focus-visible{stroke:#eef3ff}',
  SVG_LIGHT_ATTR,
  '[data-theme="light"] .l0{fill:#e8ecf4}[data-theme="light"] .l1{fill:#b8d0ff}[data-theme="light"] .l2{fill:#6ea0ff}[data-theme="light"] .l3{fill:#3a6ff7}[data-theme="light"] .l4{fill:#1d43b8}',
  '[data-theme="light"] .p{stroke:#5f6368}[data-theme="light"] rect.d:hover,[data-theme="light"] rect.d:focus-visible{stroke:#141821}',
].join('')

const TIP_PAD = 8
const TIP_SWATCH = 12

export function svgWeeks(pixelWidth: number): number {
  return Math.max(8, Math.min(YEAR_WEEKS, Math.floor((pixelWidth - SVG_LEFT) / SVG_STEP)))
}

type TipLine = { text: string; swatch?: string }

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const r1 = (n: number) => Math.round(n * 10) / 10

function tipSize(lines: TipLine[]): { width: number; height: number } {
  const longest = Math.max(...lines.map(line => line.text.length * 6.2 + (line.swatch ? TIP_SWATCH : 0)))
  return { width: Math.ceil(longest) + TIP_PAD * 2, height: 8 + 14 * lines.length }
}

function tipAt(lines: TipLine[], x: number, y: number, width: number, height: number): string {
  const swatches: string[] = []
  const spans = lines.map((line, i) => {
    if (line.swatch) {
      swatches.push(
        `<rect fill="${line.swatch}" x="${r1(x + TIP_PAD)}" y="${r1(y + 7 + i * 14)}" width="8" height="8" rx="2"/>`,
      )
    }
    const lineX = r1(x + TIP_PAD + (line.swatch ? TIP_SWATCH : 0))
    return i === 0 ? `<tspan>${xml(line.text)}</tspan>` : `<tspan x="${lineX}" dy="14">${xml(line.text)}</tspan>`
  })

  return (
    `<rect class="b" x="${r1(x)}" y="${r1(y)}" width="${width}" height="${height}" rx="4"/>${swatches.join('')}` +
    `<text x="${r1(x + TIP_PAD)}" y="${r1(y + 15)}">${spans.join('')}</text>`
  )
}

function dayTip(day: CalendarDay, computedThrough: string): TipLine[] {
  const when = { text: longDate(day.date) }
  if (day.isPending) return [when, { text: `Not counted yet (counted through ${shortDate(computedThrough)})` }]
  if (day.messages === 0) return [when, { text: 'No activity' }]
  return [
    when,
    {
      text: `${plural(day.messages, 'message')} · ${plural(day.sessions, 'session')} · ${plural(day.toolCalls, 'tool call')}`,
    },
  ]
}

function squareTip(lines: TipLine[], cellX: number, cellY: number, width: number): string {
  const size = tipSize(lines)
  const boxWidth = Math.min(width, size.width)
  const x = Math.max(0, Math.min(width - boxWidth, cellX + SVG_CELL / 2 - boxWidth / 2))
  const above = cellY - size.height - 4
  return tipAt(lines, x, above >= 0 ? above : cellY + SVG_CELL + 4, boxWidth, size.height)
}

export function heatmapSvg(calendar: Calendar): { source: string; width: number; height: number } {
  const width = SVG_LEFT + calendar.weeks.length * SVG_STEP
  const height = SVG_TOP + 7 * SVG_STEP + SVG_LEGEND
  const parts: string[] = []

  for (const { week, label } of spacedMonths(calendar.months, 3)) {
    parts.push(`<text x="${SVG_LEFT + week * SVG_STEP}" y="${SVG_TOP - 5}">${label}</text>`)
  }
  for (const [weekday, label] of [
    [1, 'Mon'],
    [3, 'Wed'],
    [5, 'Fri'],
  ] as const) {
    parts.push(`<text x="0" y="${SVG_TOP + weekday * SVG_STEP + 9}">${label}</text>`)
  }

  const tips: string[] = []
  const tipRules: string[] = []
  calendar.weeks.forEach((column, week) => {
    column.forEach((day, weekday) => {
      if (day === null) return
      const x = SVG_LEFT + week * SVG_STEP
      const y = SVG_TOP + weekday * SVG_STEP
      const id = tips.length
      const tipText = dayTip(day, calendar.computedThrough)
        .map(l => l.text)
        .join(': ')
      parts.push(
        day.isPending
          ? `<rect id="c${id}" class="d p" tabindex="0" aria-label="${xml(tipText)}" x="${x + 0.5}" y="${y + 0.5}" width="${SVG_CELL - 1}" height="${SVG_CELL - 1}" rx="2"/>`
          : `<rect id="c${id}" class="d l${day.level}" tabindex="0" aria-label="${xml(tipText)}" x="${x}" y="${y}" width="${SVG_CELL}" height="${SVG_CELL}" rx="2"/>`,
      )
      tips.push(`<g class="t" id="t${id}">${squareTip(dayTip(day, calendar.computedThrough), x, y, width)}</g>`)
      tipRules.push(`#c${id}:hover~#t${id},#c${id}:focus-visible~#t${id}{display:inline}`)
    })
  })

  const legendY = SVG_TOP + 7 * SVG_STEP + 8
  const swatches = width - 36 - 5 * SVG_STEP
  parts.push(`<text x="${swatches - 26}" y="${legendY + 9}">Less</text>`)
  for (let level = 0; level <= 4; level += 1) {
    parts.push(
      `<rect class="l${level}" x="${swatches + level * SVG_STEP}" y="${legendY}" width="${SVG_CELL}" height="${SVG_CELL}" rx="2"/>`,
    )
  }
  parts.push(`<text x="${swatches + 5 * SVG_STEP + 3}" y="${legendY + 9}">More</text>`)

  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Activity heatmap">` +
    `<style>${HEATMAP_STYLE}${tipRules.join('')}</style>${parts.join('')}${tips.join('')}</svg>`

  return { source, width, height }
}

// Antigravity blue-first model palette; remaining models share slate gray.
export const MODEL_COLORS = ['#3a6ff7', '#00acc1', '#7c5dfa', '#26a69a', '#5c9dff', '#ec5f87']
export const OTHER_COLOR = '#7d8594'

export type TokenDay = {
  date: string
  total: number
  segments: { color: string; tokens: number }[]
  models: { name: string; tokens: number; color: string }[]
  isPending: boolean
  isEstimated: boolean
}

export type TokenChart = {
  days: TokenDay[]
  max: number
  computedThrough: string
}

const sum = (byModel: Record<string, number>) => Object.values(byModel).reduce((n, tokens) => n + tokens, 0)

export function modelColors(stats: UsageStats): Map<string, string> {
  const totals = new Map<string, number>()
  for (const row of stats.dailyTokens) {
    for (const [model, tokens] of Object.entries(row.tokensByModel)) {
      totals.set(model, (totals.get(model) ?? 0) + tokens)
    }
  }
  const ranked = [...totals].filter(([, tokens]) => tokens > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return new Map(ranked.slice(0, MODEL_COLORS.length).map(([model], i) => [model, MODEL_COLORS[i]!]))
}

export function colorOf(colors: Map<string, string>, model: string): string {
  return colors.get(model) ?? OTHER_COLOR
}

export function buildTokenChart(
  stats: UsageStats,
  range: StatsRange,
  today: string,
  dayCount: number,
  daysBack = 0,
): TokenChart {
  const colors = modelColors(stats)
  const slots = [...colors.values(), OTHER_COLOR]
  const byDate = new Map(stats.dailyTokens.map(row => [row.date, row]))
  const from = rangeStart(stats, range, today)
  const through = dayNumber(stats.computedThrough)

  const dayOf = (day: number): TokenDay => {
    const date = dateOf(day)
    const row = byDate.get(date)
    const models = Object.entries(row?.tokensByModel ?? {})
      .filter(([, tokens]) => tokens > 0)
      .map(([name, tokens]) => ({ name, tokens, color: colorOf(colors, name) }))
      .sort((a, b) => b.tokens - a.tokens)
    const segments = slots
      .map(color => ({ color, tokens: models.filter(m => m.color === color).reduce((n, m) => n + m.tokens, 0) }))
      .filter(segment => segment.tokens > 0)

    return {
      date,
      total: models.reduce((n, m) => n + m.tokens, 0),
      segments,
      models,
      isPending: day > through,
      isEstimated: row?.isEstimated === true,
    }
  }

  const max = Math.max(
    0,
    ...stats.dailyTokens.filter(row => row.date >= from && row.date <= today).map(row => sum(row.tokensByModel)),
  )
  const last = dayNumber(today) - daysBack
  const days: TokenDay[] = []
  for (let day = Math.max(dayNumber(from), last - dayCount + 1); day <= last; day += 1) days.push(dayOf(day))

  return { days, max, computedThrough: stats.computedThrough }
}

export function tokenSpan(chart: TokenChart): string {
  const first = chart.days[0]?.date
  const last = chart.days.at(-1)?.date
  return first === undefined || last === undefined ? '' : spanOf(first, last)
}

function niceCeiling(n: number): number {
  if (n <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(n))
  return ([1, 2, 2.5, 5, 10].find(step => step * power >= n) ?? 10) * power
}

const BAR_LEFT = 36
const BAR_TOP = 8
const BAR_PLOT = 120
const BAR_BOTTOM = 18
const BAR_MIN_STEP = 8
const BAR_WIDEST = 24
const BAR_GAP = 2
const BAR_MOST_DAYS = 62
const BARS_STYLE = [
  SVG_FONT,
  SVG_TIPS,
  '.g{stroke:#e4e8f2}.base{stroke:#b8c2d6}.x{text-anchor:middle}.y{text-anchor:end}',
  '.w{fill:transparent}.c{outline:none}.c:hover .w,.c:focus-visible .w{fill:#3a6ff7;fill-opacity:.08}',
  SVG_DARK_MEDIA,
  '.g{stroke:#232836}.base{stroke:#40485e}.c:hover .w,.c:focus-visible .w{fill:#7aa2ff;fill-opacity:.11}}',
  SVG_DARK_ATTR,
  '[data-theme="dark"] .g{stroke:#232836}[data-theme="dark"] .base{stroke:#40485e}[data-theme="dark"] .c:hover .w,[data-theme="dark"] .c:focus-visible .w{fill:#7aa2ff;fill-opacity:.11}',
  SVG_LIGHT_ATTR,
  '[data-theme="light"] .g{stroke:#e4e8f2}[data-theme="light"] .base{stroke:#b8c2d6}[data-theme="light"] .c:hover .w,[data-theme="light"] .c:focus-visible .w{fill:#3a6ff7;fill-opacity:.08}',
].join('')

const barsWidth = (pixelWidth: number) => Math.max(220, Math.floor(pixelWidth))

export function svgDays(pixelWidth: number): number {
  return Math.max(7, Math.min(BAR_MOST_DAYS, Math.floor((barsWidth(pixelWidth) - BAR_LEFT) / BAR_MIN_STEP)))
}

function tokenTip(day: TokenDay, computedThrough: string): TipLine[] {
  const when = { text: longDate(day.date) }
  if (day.isPending) return [when, { text: `Not counted yet (counted through ${shortDate(computedThrough)})` }]
  if (day.total === 0) return [when, { text: 'No tokens' }]
  return [
    when,
    { text: `${compact(day.total)} tokens` },
    ...day.models.map(model => ({ text: `${modelLabel(model.name)} · ${compact(model.tokens)}`, swatch: model.color })),
    ...(day.isEstimated ? [{ text: 'Estimated from web chat text' }] : []),
  ]
}

function barTop(x: number, width: number, top: number, bottom: number, color: string): string {
  const r = Math.min(4, width / 2, bottom - top)
  return (
    `<path fill="${color}" d="M${r1(x)} ${r1(bottom)}V${r1(top + r)}Q${r1(x)} ${r1(top)} ${r1(x + r)} ${r1(top)}` +
    `H${r1(x + width - r)}Q${r1(x + width)} ${r1(top)} ${r1(x + width)} ${r1(top + r)}V${r1(bottom)}Z"/>`
  )
}

export function tokenBarsSvg(chart: TokenChart, pixelWidth: number): { source: string; width: number; height: number } {
  const width = barsWidth(pixelWidth)
  const height = BAR_TOP + BAR_PLOT + BAR_BOTTOM
  const step = (width - BAR_LEFT) / Math.max(1, chart.days.length)
  const barWidth = Math.max(2, Math.min(BAR_WIDEST, step - BAR_GAP))
  const top = niceCeiling(chart.max)
  const baseline = BAR_TOP + BAR_PLOT
  const parts: string[] = []

  for (const share of [0, 0.5, 1]) {
    const y = Math.round(baseline - share * BAR_PLOT) + 0.5
    parts.push(`<line class="${share === 0 ? 'base' : 'g'}" x1="${BAR_LEFT}" x2="${width}" y1="${y}" y2="${y}"/>`)
    parts.push(`<text class="y" x="${BAR_LEFT - 6}" y="${y + 3}">${share === 0 ? '0' : compact(top * share)}</text>`)
  }

  const every = Math.ceil(46 / step)
  chart.days.forEach((day, i) => {
    if ((chart.days.length - 1 - i) % every !== 0) return
    const x = Math.min(width - 18, Math.max(BAR_LEFT + 18, BAR_LEFT + (i + 0.5) * step))
    parts.push(`<text class="x" x="${r1(x)}" y="${baseline + 14}">${shortDate(day.date)}</text>`)
  })

  const tips: string[] = []
  const tipRules: string[] = []
  chart.days.forEach((day, i) => {
    const columnX = BAR_LEFT + i * step
    const barX = columnX + (step - barWidth) / 2
    const bars: string[] = []
    let y = baseline
    day.segments.forEach((segment, k) => {
      const h = (segment.tokens / top) * BAR_PLOT
      if (k === day.segments.length - 1) {
        bars.push(barTop(barX, barWidth, y - Math.max(1, h), y, segment.color))
      } else {
        const drawn = Math.max(1, h - BAR_GAP)
        bars.push(
          `<rect fill="${segment.color}" x="${r1(barX)}" y="${r1(y - drawn)}" width="${r1(barWidth)}" height="${r1(drawn)}"/>`,
        )
      }
      y -= h
    })

    const tipLines = tokenTip(day, chart.computedThrough)
    const label = tipLines.map(l => l.text).join(', ')
    parts.push(
      `<g class="c" id="c${i}" tabindex="0" aria-label="${xml(label)}"><rect class="w" x="${r1(columnX)}" y="${BAR_TOP}" width="${r1(step)}" height="${BAR_PLOT}"/>` +
        `${bars.join('')}</g>`,
    )

    const size = tipSize(tipLines)
    const boxWidth = Math.min(width, size.width)
    const right = columnX + step + 4
    const x = right + boxWidth <= width ? right : Math.max(0, columnX - 4 - boxWidth)
    tips.push(`<g class="t" id="t${i}">${tipAt(tipLines, x, BAR_TOP, boxWidth, size.height)}</g>`)
    tipRules.push(`#c${i}:hover~#t${i},#c${i}:focus-visible~#t${i}{display:inline}`)
  })

  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily tokens by model">` +
    `<style>${BARS_STYLE}${tipRules.join('')}</style>${parts.join('')}${tips.join('')}</svg>`

  return { source, width, height }
}

// ============================================================================
// 24-bit Truecolor ANSI Terminal Renderers
// ============================================================================

const ANSI_RESET = '\x1b[0m'
const ANSI_BOLD = '\x1b[1m'
const ANSI_DIM = '\x1b[2m'
const TERMINAL_MUTED = 0x8d95a5
const TERMINAL_ACCENT = 0x7aa2ff
const TERMINAL_LEVELS = [0x252a36, 0x1e3f7a, 0x2d62c4, 0x4c82f7, 0x9ec0ff]
const TERMINAL_LEFT = 4
const TERMINAL_AXIS = 6
const BAR_ROWS = 8
const BLOCK_CHARS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█']

function rgb(hex: number): string {
  const r = (hex >> 16) & 255
  const g = (hex >> 8) & 255
  const b = hex & 255
  return `\x1b[38;2;${r};${g};${b}m`
}

function paint(text: string, hex: number): string {
  return `${rgb(hex)}${text}${ANSI_RESET}`
}

export function terminalWeeks(columns: number): number {
  return Math.max(4, Math.min(YEAR_WEEKS, Math.floor((columns - TERMINAL_LEFT) / 2)))
}

export function terminalDays(columns: number): number {
  return Math.max(7, Math.floor((columns - TERMINAL_AXIS) / 2))
}

export function heatmapAnsi(calendar: Calendar): string {
  const cols = TERMINAL_LEFT + calendar.weeks.length * 2
  const monthChars: string[] = Array(cols).fill(' ')
  for (const { week, label } of spacedMonths(calendar.months, 3)) {
    const pos = TERMINAL_LEFT + week * 2
    for (let i = 0; i < label.length && pos + i < cols; i += 1) {
      monthChars[pos + i] = label[i]!
    }
  }
  const lines: string[] = [paint(monthChars.join('').trimEnd(), TERMINAL_MUTED)]

  const dayNames: Record<number, string> = { 1: 'Mon ', 3: 'Wed ', 5: 'Fri ' }
  for (let weekday = 0; weekday < 7; weekday += 1) {
    let row = paint(dayNames[weekday] ?? '    ', TERMINAL_MUTED)
    for (let week = 0; week < calendar.weeks.length; week += 1) {
      const day = calendar.weeks[week]?.[weekday] ?? null
      if (day === null) {
        row += '  '
      } else if (day.isPending) {
        row += paint('□ ', TERMINAL_MUTED)
      } else {
        row += paint('■ ', TERMINAL_LEVELS[day.level]!)
      }
    }
    lines.push(row.trimEnd())
  }
  const legend =
    ' '.repeat(Math.max(0, cols - 19)) +
    paint('Less ', TERMINAL_MUTED) +
    TERMINAL_LEVELS.map(c => paint('■ ', c)).join('') +
    paint('More', TERMINAL_MUTED)
  lines.push(legend)
  return lines.join('\n')
}

export function tokenBarsAnsi(chart: TokenChart): string {
  const top = niceCeiling(chart.max)
  const cols = TERMINAL_AXIS + chart.days.length * 2
  const rows: string[] = []

  for (let r = BAR_ROWS - 1; r >= 0; r -= 1) {
    let axis = ' '.repeat(TERMINAL_AXIS)
    if (r === BAR_ROWS - 1) axis = paint(`${compact(top).padStart(TERMINAL_AXIS - 1)} `, TERMINAL_MUTED)
    else if (r === Math.floor(BAR_ROWS / 2) - 1) axis = paint(`${compact(top / 2).padStart(TERMINAL_AXIS - 1)} `, TERMINAL_MUTED)
    else if (r === 0) axis = paint(`${'0'.padStart(TERMINAL_AXIS - 1)} `, TERMINAL_MUTED)

    let line = axis
    for (const day of chart.days) {
      let reach = 0
      const tops = day.segments.map(seg => ({
        color: seg.color,
        top: (reach += (seg.tokens / top) * BAR_ROWS * 8),
      }))
      const height = day.total > 0 ? Math.max(1, Math.round(reach)) : 0
      const cellLow = r * 8
      if (height <= cellLow) {
        line += '  '
      } else {
        const filled = Math.min(8, height - cellLow)
        const mid = cellLow + filled / 2
        const colorHex = (tops.find(seg => seg.top >= mid) ?? tops.at(-1))?.color ?? '#3a6ff7'
        line += paint(`${BLOCK_CHARS[filled]} `, parseInt(colorHex.slice(1), 16))
      }
    }
    rows.push(line.trimEnd())
  }

  const axisChars: string[] = Array(cols).fill(' ')
  let free = TERMINAL_AXIS
  chart.days.forEach((day, i) => {
    const col = TERMINAL_AXIS + i * 2
    const label = shortDate(day.date)
    if (col < free || col + label.length > cols) return
    for (let k = 0; k < label.length; k += 1) axisChars[col + k] = label[k]!
    free = col + label.length + 2
  })
  rows.push(paint(axisChars.join('').trimEnd(), TERMINAL_MUTED))
  return rows.join('\n')
}

export type TerminalRenderOpts = {
  tab: StatsTab
  range: StatsRange
  columns: number
  weeksBack?: number
  daysBack?: number
  interactive?: boolean
}

export function renderTerminalView(stats: UsageStats, opts: TerminalRenderOpts): string {
  const today = localToday(Date.now())
  const summary = summarize(stats, opts.range, today)
  const columns = Math.max(40, opts.columns)
  const rangeLabel = opts.range === 'all' ? 'All' : opts.range
  const tabLabel = opts.tab === 'overview' ? 'Overview' : 'Models'
  const header =
    `${ANSI_BOLD}${paint('◆ Gemini Stats', TERMINAL_ACCENT)}${ANSI_RESET}  ` +
    `${paint(`[${tabLabel}]`, 0xe6e8ec)}  ${paint(`Range: ${rangeLabel}`, TERMINAL_MUTED)}`

  const freshness =
    stats.updatedAt === null
      ? `counted through ${shortDate(stats.computedThrough)}`
      : `updated ${clockTime(stats.updatedAt)}`

  const lines: string[] = [header, '']

  if (opts.tab === 'overview') {
    const hour = peakHour(stats.hourCounts)
    const fav = summary.models[0] ? modelLabel(summary.models[0].name) : '—'
    const metricPairs: [string, string][] = [
      ['Sessions', withCommas(summary.sessions)],
      ['Messages', withCommas(summary.messages)],
      ['Total tokens', compact(summary.tokens)],
      ['Active days', `${summary.activeDays} of ${summary.spanDays}`],
      ['Current streak', plural(summary.currentStreak, 'day')],
      ['Longest streak', plural(summary.longestStreak, 'day')],
      opts.range === 'all' && hour
        ? ['Peak hour', hour]
        : ['Most active day', summary.busiest ? shortDate(summary.busiest.date) : '—'],
      ['Favorite model', fav],
    ]
    const perRow = columns >= 76 ? 4 : 2
    const colW = Math.floor(columns / perRow)
    for (let i = 0; i < metricPairs.length; i += perRow) {
      const slice = metricPairs.slice(i, i + perRow)
      lines.push(slice.map(([lbl]) => paint(lbl.padEnd(colW), TERMINAL_MUTED)).join(''))
      lines.push(slice.map(([, val]) => `${ANSI_BOLD}${val.padEnd(colW)}${ANSI_RESET}`).join(''))
      lines.push('')
    }

    const visible = terminalWeeks(columns)
    const maxBack = YEAR_WEEKS - visible
    const back = Math.min(opts.weeksBack ?? 0, maxBack)
    const cal = buildCalendar(stats, today, visible, back)
    lines.push(heatmapAnsi(cal))
    const fact = funFact(summary.tokens)
    lines.push('')
    lines.push(
      paint(
        `Messages per day, ${calendarSpan(cal)}, ${freshness}.${fact ? ` ${fact}` : ''}`,
        TERMINAL_MUTED,
      ),
    )
  } else {
    const colors = modelColors(stats)
    const shownDays = Math.min(summary.spanDays, terminalDays(columns))
    const maxDaysBack = Math.max(0, summary.spanDays - shownDays)
    const back = Math.min(opts.daysBack ?? 0, maxDaysBack)
    const chart = buildTokenChart(stats, opts.range, today, shownDays, back)

    if (summary.models.length === 0) {
      lines.push(paint('No tokens recorded in this range.', TERMINAL_MUTED))
    } else {
      lines.push(tokenBarsAnsi(chart))
      lines.push('')
      lines.push(paint(`Tokens per day, ${tokenSpan(chart)}, ${freshness}.`, TERMINAL_MUTED))
      lines.push('')
      for (const m of summary.models) {
        const hex = parseInt(colorOf(colors, m.name).slice(1), 16)
        const pct = summary.tokens > 0 ? Math.round((m.tokens / summary.tokens) * 100) : 0
        const name = modelLabel(m.name)
        const stat = `${compact(m.tokens)} · ${pct}%`
        const pad = Math.max(2, Math.min(54, columns - 4) - name.length - stat.length)
        lines.push(`${paint('■', hex)} ${name}${' '.repeat(pad)}${ANSI_DIM}${stat}${ANSI_RESET}`)
      }
    }
  }

  if (opts.interactive) {
    lines.push('')
    lines.push(
      paint(
        '[Tab/1/2] View  [a/m/w] All/30d/7d  [[ / ]] Earlier/Later  [r] Refresh  [q] Quit',
        TERMINAL_MUTED,
      ),
    )
  }

  return lines.join('\n')
}
