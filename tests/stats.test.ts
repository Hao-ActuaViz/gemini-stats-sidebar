import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCalendar,
  buildTokenChart,
  compact,
  funFact,
  heatmapAnsi,
  heatmapSvg,
  MODEL_COLORS,
  modelColors,
  modelLabel,
  peakHour,
  summarize,
  tokenBarsAnsi,
  tokenBarsSvg,
} from '../src/stats.js'
import type { UsageStats } from '../src/types.js'

const SAMPLE: UsageStats = {
  computedThrough: '2026-12-03',
  updatedAt: 1796290000000,
  firstDay: '2026-12-01',
  hourCounts: { '9': 5, '14': 12 },
  daily: [
    { date: '2026-12-01', messageCount: 10, sessionCount: 2, toolCallCount: 4 },
    { date: '2026-12-02', messageCount: 25, sessionCount: 3, toolCallCount: 8 },
    { date: '2026-12-03', messageCount: 40, sessionCount: 4, toolCallCount: 15 },
  ],
  dailyTokens: [
    { date: '2026-12-01', tokensByModel: { 'gemini-4-carbon-high': 50_000 } },
    {
      date: '2026-12-02',
      tokensByModel: { 'gemini-4-carbon-high': 100_000, 'gemini-4-neon-xhigh': 40_000 },
    },
    {
      date: '2026-12-03',
      tokensByModel: { 'gemini-4-hydrogen-high': 300_000, 'gemini-4-carbon-high': 150_000 },
    },
  ],
}

test('summarize computes totals, streaks, and sorted models', () => {
  const s = summarize(SAMPLE, 'all', '2026-12-03')
  assert.equal(s.sessions, 9)
  assert.equal(s.messages, 75)
  assert.equal(s.toolCalls, 27)
  assert.equal(s.tokens, 640_000)
  assert.equal(s.activeDays, 3)
  assert.equal(s.currentStreak, 3)
  assert.equal(s.longestStreak, 3)
  assert.equal(s.busiest?.date, '2026-12-03')
  assert.equal(s.models[0]?.name, 'gemini-4-carbon-high')
  assert.equal(s.models[0]?.tokens, 300_000)
  assert.equal(s.models[1]?.name, 'gemini-4-hydrogen-high')
})

test('modelLabel formats Antigravity, Gemini CLI, and Claude IDs', () => {
  assert.equal(modelLabel('gemini-4-carbon-high'), 'Gemini 4 Carbon (High)')
  assert.equal(modelLabel('gemini-4-neon-xhigh'), 'Gemini 4 Neon (XHigh)')
  assert.equal(modelLabel('gemini-4-hydrogen-tiered-high'), 'Gemini 4 Hydrogen Tiered (High)')
  assert.equal(modelLabel('gemini-2.5-pro'), 'Gemini 2.5 Pro')
  assert.equal(modelLabel('claude-opus-4-6-thinking'), 'Claude Opus 4.6 (Thinking)')
  assert.equal(modelLabel('gemini'), 'Gemini')
})

test('Antigravity blue heatmap & stacked token SVGs render cleanly', () => {
  const cal = buildCalendar(SAMPLE, '2026-12-03', 12, 0)
  const hm = heatmapSvg(cal)
  assert.ok(hm.source.includes('#3a6ff7'))
  assert.ok(hm.source.includes('#4c82f7'))
  assert.ok(hm.source.includes('#c0:hover~#t0'))

  const colors = modelColors(SAMPLE)
  assert.equal(colors.get('gemini-4-carbon-high'), MODEL_COLORS[0])

  const chart = buildTokenChart(SAMPLE, '7d', '2026-12-03', 7, 0)
  const bars = tokenBarsSvg(chart, 320)
  assert.ok(bars.source.includes('#3a6ff7'))
  assert.ok(bars.source.includes('Gemini 4 Carbon (High)'))

  const ansiHm = heatmapAnsi(cal)
  const ansiBars = tokenBarsAnsi(chart)
  assert.ok(ansiHm.includes('\x1b[38;2;'))
  assert.ok(ansiBars.includes('\x1b[38;2;'))
})

test('helpers: compact, peakHour, funFact', () => {
  assert.equal(compact(1_250_000), '1.3M')
  assert.equal(peakHour({ '0': 2, '14': 8 }), '2 PM')
  assert.ok(funFact(630_000)?.includes('The Great Gatsby'))
})
