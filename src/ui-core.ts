import type { StatsRange, StatsTab, UsageStats } from './types.js'
import {
  buildCalendar,
  buildTokenChart,
  calendarSpan,
  clockTime,
  colorOf,
  compact,
  funFact,
  heatmapSvg,
  localToday,
  modelColors,
  modelLabel,
  paged,
  peakHour,
  plural,
  shortDate,
  summarize,
  svgDays,
  svgWeeks,
  tokenBarsSvg,
  tokenSpan,
  withCommas,
  YEAR_WEEKS,
} from './stats.js'

export type DashboardState = {
  stats: UsageStats | null
  tab: StatsTab
  range: StatsRange
  weeksBack: number
  daysBack: number
  loading: boolean
  error: string | null
  width: number
}

export type DashboardHooks = {
  onRefresh?: () => void
  renderFooterExtra?: (container: HTMLElement) => void
}

const TABS: { id: StatsTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'models', label: 'Models' },
]

const RANGES: { id: StatsRange; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: '30d', label: '30d' },
  { id: '7d', label: '7d' },
]

function wireToolbarRovingTabindex(toolbar: HTMLElement) {
  if ('focusGroup' in HTMLElement.prototype) return
  const items = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button'))
  if (items.length === 0) return

  let active = items.findIndex(b => b.getAttribute('aria-pressed') === 'true')
  if (active < 0) active = 0
  items.forEach((b, i) => {
    b.tabIndex = i === active ? 0 : -1
  })

  toolbar.addEventListener('focusin', ev => {
    const target = ev.target
    if (!(target instanceof HTMLButtonElement)) return
    const idx = items.indexOf(target)
    if (idx < 0) return
    items.forEach((b, i) => {
      b.tabIndex = i === idx ? 0 : -1
    })
  })

  toolbar.addEventListener('keydown', ev => {
    const current = document.activeElement
    if (!(current instanceof HTMLButtonElement)) return
    const idx = items.indexOf(current)
    if (idx < 0) return

    const rtl = getComputedStyle(toolbar).direction === 'rtl'
    let nextIdx: number | null = null
    if (ev.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + items.length) % items.length
    else if (ev.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + items.length) % items.length
    else if (ev.key === 'Home') nextIdx = 0
    else if (ev.key === 'End') nextIdx = items.length - 1

    if (nextIdx !== null) {
      ev.preventDefault()
      items[nextIdx]!.focus()
    }
  })
}

export function createStatsController(root: HTMLElement, hooks: DashboardHooks = {}) {
  const state: DashboardState = {
    stats: null,
    tab: 'overview',
    range: 'all',
    weeksBack: 0,
    daysBack: 0,
    loading: true,
    error: null,
    width: Math.max(240, root.clientWidth - 52 || 340),
  }

  const ro = new ResizeObserver(entries => {
    const w = entries[0]?.contentRect.width
    if (typeof w === 'number' && w > 0) {
      const next = Math.max(240, Math.floor(w - 28))
      if (Math.abs(next - state.width) >= 12) {
        state.width = next
        render()
      }
    }
  })
  ro.observe(root)

  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs: Record<string, string> = {},
    children: (Node | string)[] = [],
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v)
    }
    for (const child of children) {
      node.append(typeof child === 'string' ? document.createTextNode(child) : child)
    }
    return node
  }

  function makeToolbar(): HTMLElement {
    const bar = el('div', {
      class: 'toolbar',
      role: 'toolbar',
      focusgroup: 'toolbar wrap',
      'aria-label': 'Stats view and range controls',
    })

    const left = el('div', { class: 'toolbar-left' })

    const tabGroup = el('div', { class: 'seg-group', role: 'group', 'aria-label': 'View' })
    for (const opt of TABS) {
      const btn = el(
        'button',
        {
          type: 'button',
          class: 'btn',
          'aria-pressed': String(state.tab === opt.id),
        },
        [opt.label],
      )
      btn.addEventListener('click', () => {
        if (state.tab !== opt.id) {
          state.tab = opt.id
          render()
        }
      })
      tabGroup.append(btn)
    }

    const sep = el('span', { class: 'toolbar-sep', role: 'separator', 'aria-orientation': 'vertical' })

    const rangeGroup = el('div', { class: 'seg-group', role: 'group', 'aria-label': 'Time range' })
    for (const opt of RANGES) {
      const btn = el(
        'button',
        {
          type: 'button',
          class: 'btn',
          'aria-pressed': String(state.range === opt.id),
        },
        [opt.label],
      )
      btn.addEventListener('click', () => {
        if (state.range !== opt.id) {
          state.range = opt.id
          state.daysBack = 0
          render()
        }
      })
      rangeGroup.append(btn)
    }

    left.append(tabGroup, sep, rangeGroup)
    bar.append(left)

    if (hooks.onRefresh) {
      const refreshBtn = el(
        'button',
        {
          type: 'button',
          class: 'btn btn-secondary',
          'aria-label': 'Refresh stats',
          title: 'Refresh stats',
        },
        ['↻'],
      )
      refreshBtn.addEventListener('click', () => hooks.onRefresh?.())
      bar.append(refreshBtn)
    }

    wireToolbarRovingTabindex(bar)
    return bar
  }

  function makePager(
    back: number,
    maxBack: number,
    spanText: string,
    onMove: (direction: 1 | -1) => void,
  ): HTMLElement | null {
    if (maxBack <= 0) return null
    const row = el('div', { class: 'pager' })
    const earlier = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-secondary',
        'aria-disabled': String(back >= maxBack),
      },
      ['‹ Earlier'],
    )
    earlier.addEventListener('click', () => {
      if (back < maxBack) onMove(1)
    })

    const span = el('span', { class: 'caption' }, [spanText])

    const later = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-secondary',
        'aria-disabled': String(back === 0),
      },
      ['Later ›'],
    )
    later.addEventListener('click', () => {
      if (back > 0) onMove(-1)
    })

    row.append(earlier, span, later)
    return row
  }

  function render() {
    root.replaceChildren()
    const shell = el('main', { class: 'stats-shell' })
    shell.append(makeToolbar())

    if (state.stats === null) {
      const box = el('div', { class: 'empty-state' })
      box.append(el('div', {}, [state.error ?? (state.loading ? 'Loading your usage stats…' : 'No usage recorded yet.')]))
      if (state.error && hooks.onRefresh) {
        const retry = el('button', { type: 'button', class: 'btn btn-secondary' }, ['Try again'])
        retry.addEventListener('click', () => hooks.onRefresh?.())
        box.append(retry)
      }
      if (hooks.renderFooterExtra) {
        const extra = el('div', { class: 'extra-bar' })
        hooks.renderFooterExtra(extra)
        box.append(extra)
      }
      shell.append(box)
      root.append(shell)
      return
    }

    const current = state.stats
    if (current.daily.length === 0) {
      const box = el('div', { class: 'empty-state' }, ['No usage recorded yet.'])
      if (hooks.renderFooterExtra) {
        const extra = el('div', { class: 'extra-bar' })
        hooks.renderFooterExtra(extra)
        box.append(extra)
      }
      shell.append(box)
      root.append(shell)
      return
    }

    const today = localToday(Date.now())
    const summary = summarize(current, state.range, today)
    const freshness =
      current.updatedAt === null
        ? `counted through ${shortDate(current.computedThrough)}`
        : `updated ${clockTime(current.updatedAt)}`

    if (state.tab === 'overview') {
      const hour = peakHour(current.hourCounts)
      const tiles: [string, string][] = [
        ['Sessions', withCommas(summary.sessions)],
        ['Messages', withCommas(summary.messages)],
        ['Total tokens', compact(summary.tokens)],
        ['Active days', `${summary.activeDays} of ${summary.spanDays}`],
        ['Current streak', plural(summary.currentStreak, 'day')],
        ['Longest streak', plural(summary.longestStreak, 'day')],
        state.range === 'all' && hour
          ? ['Peak hour', hour]
          : ['Most active day', summary.busiest ? shortDate(summary.busiest.date) : '—'],
        ['Favorite model', summary.models[0] ? modelLabel(summary.models[0].name) : '—'],
      ]

      const grid = el('section', { class: 'tiles-grid', 'aria-label': 'Usage summary' })
      for (const [label, value] of tiles) {
        grid.append(
          el('div', { class: 'tile' }, [
            el('span', { class: 'tile-label' }, [label]),
            el('span', { class: 'tile-value' }, [value]),
          ]),
        )
      }
      shell.append(grid)

      const visible = svgWeeks(state.width)
      const maxBack = Math.max(0, YEAR_WEEKS - visible)
      const back = Math.min(state.weeksBack, maxBack)
      const step = Math.max(4, Math.floor(visible / 2))
      const cal = buildCalendar(current, today, visible, back)
      const { source } = heatmapSvg(cal)

      const card = el('section', { class: 'chart-card', 'aria-label': 'Activity heatmap' })
      const host = el('div', { class: 'chart-host' })
      host.innerHTML = source
      card.append(host)

      const pager = makePager(back, maxBack, calendarSpan(cal), dir => {
        state.weeksBack = paged(back, dir, step, maxBack)
        render()
      })
      if (pager) card.append(pager)

      const fact = funFact(summary.tokens)
      const captionText = `Messages per day${maxBack > 0 ? '' : `, ${calendarSpan(cal)}`}, ${freshness}.${fact ? ` ${fact}` : ''}`
      card.append(el('div', { class: 'caption' }, [captionText]))

      if (state.error) {
        card.append(el('div', { class: 'caption' }, [`Scan warning: ${state.error}`]))
      }
      shell.append(card)
    } else {
      const colors = modelColors(current)
      const shownDays = Math.min(summary.spanDays, svgDays(state.width))
      const maxDaysBack = Math.max(0, summary.spanDays - shownDays)
      const back = Math.min(state.daysBack, maxDaysBack)
      const step = Math.max(7, Math.floor(shownDays / 2))
      const chart = buildTokenChart(current, state.range, today, shownDays, back)
      const span = tokenSpan(chart)

      const card = el('section', { class: 'chart-card', 'aria-label': 'Tokens per day by model' })
      if (summary.models.length === 0) {
        card.append(el('div', { class: 'caption' }, ['No tokens recorded in this range.']))
      } else {
        const { source } = tokenBarsSvg(chart, state.width)
        const host = el('div', { class: 'chart-host' })
        host.innerHTML = source
        card.append(host)

        const pager = makePager(back, maxDaysBack, span, dir => {
          state.daysBack = paged(back, dir, step, maxDaysBack)
          render()
        })
        if (pager) card.append(pager)

        card.append(
          el('div', { class: 'caption' }, [
            `Tokens per day${maxDaysBack > 0 ? '' : `, ${span}`}, ${freshness}. Tokens include prompt-cache reads.`,
          ]),
        )
      }
      shell.append(card)

      if (summary.models.length > 0) {
        const list = el('section', { class: 'model-list', 'aria-label': 'Model breakdown' })
        for (const model of summary.models) {
          const swatch = el('span', { class: 'swatch' })
          swatch.style.backgroundColor = colorOf(colors, model.name)
          const pct = summary.tokens > 0 ? Math.round((model.tokens / summary.tokens) * 100) : 0
          list.append(
            el('div', { class: 'model-row' }, [
              el('div', { class: 'model-name' }, [swatch, el('span', {}, [modelLabel(model.name)])]),
              el('span', { class: 'model-tokens' }, [`${compact(model.tokens)} · ${pct}%`]),
            ]),
          )
        }
        shell.append(list)
      }
    }

    if (hooks.renderFooterExtra) {
      const extra = el('div', { class: 'extra-bar' })
      hooks.renderFooterExtra(extra)
      shell.append(extra)
    }

    root.append(shell)
  }

  render()

  return {
    setStats(next: UsageStats | null, error: string | null = null) {
      state.stats = next
      state.loading = false
      state.error = error
      render()
    },
    setTab(tab: StatsTab) {
      state.tab = tab
      render()
    },
    setRange(range: StatsRange) {
      state.range = range
      state.daysBack = 0
      render()
    },
    setError(error: string) {
      state.loading = false
      state.error = error
      render()
    },
    rerender: render,
    destroy() {
      ro.disconnect()
    },
  }
}
