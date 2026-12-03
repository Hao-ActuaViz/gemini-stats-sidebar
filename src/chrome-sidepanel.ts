import type { DailyActivity, DailyModelTokens, UsageStats } from './types.js'
import { localToday } from './stats.js'
import { createStatsController } from './ui-core.js'

declare const chrome: {
  storage: {
    local: {
      get: (keys: string[]) => Promise<Record<string, unknown>>
      set: (items: Record<string, unknown>) => Promise<void>
    }
    onChanged: {
      addListener: (cb: (changes: Record<string, unknown>, area: string) => void) => void
    }
  }
  runtime: {
    sendMessage: (msg: unknown) => Promise<unknown>
  }
}

type WebEvent = {
  date: string
  hour: number
  sessionKey: string
  model: string
  tokens: number
  role: 'user' | 'model'
}

type SourceMode = 'merged' | 'web' | 'local'

const WEB_KEY = 'geminiWebEvents'
const LOCAL_KEY = 'geminiImportedLocalStats'
const MODE_KEY = 'geminiSourceMode'

function buildWebUsageStats(eventsMap: Record<string, WebEvent> | undefined): UsageStats | null {
  const entries = Object.values(eventsMap ?? {})
  if (entries.length === 0) return null

  const dayMap = new Map<string, DailyActivity>()
  const tokMap = new Map<string, Record<string, number>>()
  const sessionsSeen = new Map<string, string>()
  const hourCounts: Record<string, number> = {}

  for (const ev of entries) {
    if (!ev?.date) continue
    let day = dayMap.get(ev.date)
    if (!day) {
      day = { date: ev.date, messageCount: 0, sessionCount: 0, toolCallCount: 0 }
      dayMap.set(ev.date, day)
    }
    day.messageCount += 1

    const sk = ev.sessionKey || ev.date
    const prevDate = sessionsSeen.get(sk)
    if (!prevDate || ev.date < prevDate) {
      sessionsSeen.set(sk, ev.date)
    }

    if (ev.tokens > 0 && ev.model) {
      const byModel = tokMap.get(ev.date) ?? {}
      byModel[ev.model] = (byModel[ev.model] ?? 0) + ev.tokens
      tokMap.set(ev.date, byModel)
    }
  }

  for (const [sk, date] of sessionsSeen) {
    const day = dayMap.get(date)
    if (day) day.sessionCount += 1
    const sample = entries.find(e => (e.sessionKey || e.date) === sk && e.date === date)
    const h = String(sample?.hour ?? 12)
    hourCounts[h] = (hourCounts[h] ?? 0) + 1
  }

  const daily = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date))
  const dailyTokens: DailyModelTokens[] = [...tokMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, tokensByModel]) => ({ date, tokensByModel, isEstimated: true }))

  return {
    computedThrough: localToday(Date.now()),
    updatedAt: Date.now(),
    firstDay: daily[0]?.date ?? null,
    hourCounts,
    daily,
    dailyTokens,
    sources: { webSessions: sessionsSeen.size },
  }
}

function mergeUsageStats(local: UsageStats | null, web: UsageStats | null): UsageStats | null {
  if (!local && !web) return null
  if (!local) return web
  if (!web) return local

  const dayMap = new Map<string, DailyActivity>()
  for (const d of local.daily) dayMap.set(d.date, { ...d })
  for (const d of web.daily) {
    const cur = dayMap.get(d.date)
    if (!cur) dayMap.set(d.date, { ...d })
    else {
      cur.messageCount += d.messageCount
      cur.sessionCount += d.sessionCount
      cur.toolCallCount += d.toolCallCount
    }
  }

  const tokMap = new Map<string, { tokensByModel: Record<string, number>; isEstimated: boolean }>()
  for (const r of local.dailyTokens) {
    tokMap.set(r.date, { tokensByModel: { ...r.tokensByModel }, isEstimated: r.isEstimated === true })
  }
  for (const r of web.dailyTokens) {
    const cur = tokMap.get(r.date) ?? { tokensByModel: {}, isEstimated: true }
    for (const [m, t] of Object.entries(r.tokensByModel)) {
      cur.tokensByModel[m] = (cur.tokensByModel[m] ?? 0) + t
    }
    if (r.isEstimated) cur.isEstimated = true
    tokMap.set(r.date, cur)
  }

  const hourCounts: Record<string, number> = { ...local.hourCounts }
  for (const [h, n] of Object.entries(web.hourCounts)) {
    hourCounts[h] = (hourCounts[h] ?? 0) + n
  }

  const daily = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date))
  const dailyTokens = [...tokMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, val]) => ({
      date,
      tokensByModel: val.tokensByModel,
      ...(val.isEstimated ? { isEstimated: true } : {}),
    }))

  return {
    computedThrough: localToday(Date.now()),
    updatedAt: Math.max(local.updatedAt ?? 0, web.updatedAt ?? 0) || Date.now(),
    firstDay: daily[0]?.date ?? null,
    hourCounts,
    daily,
    dailyTokens,
  }
}

async function boot() {
  const root = document.getElementById('app')
  const fileInput = document.getElementById('import-json-input') as HTMLInputElement | null
  if (!root) return

  let sourceMode: SourceMode = 'merged'
  let webStats: UsageStats | null = null
  let localStats: UsageStats | null = null
  let statusNote = ''

  async function loadFromStorage() {
    const data = await chrome.storage.local.get([WEB_KEY, LOCAL_KEY, MODE_KEY])
    webStats = buildWebUsageStats(data[WEB_KEY] as Record<string, WebEvent> | undefined)
    localStats = (data[LOCAL_KEY] as UsageStats | undefined) ?? null
    const savedMode = data[MODE_KEY]
    if (savedMode === 'merged' || savedMode === 'web' || savedMode === 'local') {
      sourceMode = savedMode
    }
  }

  function activeStats(): UsageStats | null {
    if (sourceMode === 'web') return webStats
    if (sourceMode === 'local') return localStats
    return mergeUsageStats(localStats, webStats)
  }

  const controller = createStatsController(root, {
    onRefresh: () => {
      void (async () => {
        await loadFromStorage()
        controller.setStats(activeStats(), statusNote || null)
      })()
    },
    renderFooterExtra: container => {
      const modeRow = document.createElement('div')
      modeRow.className = 'seg-group'
      modeRow.setAttribute('role', 'group')
      modeRow.setAttribute('aria-label', 'Data source')

      for (const [id, label] of [
        ['merged', 'Merged'],
        ['web', 'Web'],
        ['local', 'Local'],
      ] as const) {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'btn'
        b.textContent = label
        b.setAttribute('aria-pressed', String(sourceMode === id))
        b.addEventListener('click', () => {
          void (async () => {
            sourceMode = id
            await chrome.storage.local.set({ [MODE_KEY]: id })
            controller.setStats(activeStats(), statusNote || null)
          })()
        })
        modeRow.append(b)
      }

      const actions = document.createElement('div')
      actions.className = 'toolbar-left'

      const importBtn = document.createElement('button')
      importBtn.type = 'button'
      importBtn.className = 'btn btn-secondary'
      importBtn.textContent = 'Import Local JSON'
      importBtn.title = 'Import output from: gemini-stats --json > stats.json'
      importBtn.addEventListener('click', () => fileInput?.click())

      const clearBtn = document.createElement('button')
      clearBtn.type = 'button'
      clearBtn.className = 'btn btn-secondary'
      clearBtn.textContent = 'Clear Web'
      clearBtn.addEventListener('click', () => {
        void (async () => {
          await chrome.runtime.sendMessage({ type: 'CLEAR_WEB_EVENTS' })
          await loadFromStorage()
          statusNote = 'Cleared recorded gemini.google.com events.'
          controller.setStats(activeStats(), statusNote)
        })()
      })

      actions.append(importBtn, clearBtn)
      container.append(modeRow, actions)
    },
  })

  if (fileInput) {
    fileInput.addEventListener('change', () => {
      void (async () => {
        const file = fileInput.files?.[0]
        if (!file) return
        try {
          const parsed = JSON.parse(await file.text()) as UsageStats
          if (!Array.isArray(parsed.daily) || !Array.isArray(parsed.dailyTokens)) {
            throw new Error('JSON must come from `gemini-stats --json`')
          }
          await chrome.storage.local.set({ [LOCAL_KEY]: parsed })
          statusNote = `Imported ${parsed.daily.length} local days from ${file.name}.`
          await loadFromStorage()
          controller.setStats(activeStats(), statusNote)
        } catch (err) {
          controller.setError(err instanceof Error ? err.message : String(err))
        } finally {
          fileInput.value = ''
        }
      })()
    })
  }

  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area !== 'local') return
    void (async () => {
      await loadFromStorage()
      controller.setStats(activeStats(), statusNote || null)
    })()
  })

  await loadFromStorage()
  const initial = activeStats()
  if (!initial) {
    controller.setStats(
      null,
      'Visit gemini.google.com to track web chats, or click "Import Local JSON" with `gemini-stats --json` output.',
    )
  } else {
    controller.setStats(initial)
  }
}

void boot()
