import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import type { StatsRange, StatsTab, UsageStats } from './types.js'
import { createStatsController } from './ui-core.js'

const POLL_MS = 15_000

function isUsageStats(val: unknown): val is UsageStats {
  return (
    typeof val === 'object' &&
    val !== null &&
    Array.isArray((val as UsageStats).daily) &&
    Array.isArray((val as UsageStats).dailyTokens)
  )
}

function applyThemeContext(ctx: ReturnType<App['getHostContext']>) {
  if (!ctx) return
  if (ctx.theme === 'light' || ctx.theme === 'dark') {
    document.documentElement.dataset.theme = ctx.theme
    applyDocumentTheme(ctx.theme)
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables)
  }
}

async function boot() {
  const root = document.getElementById('app')
  if (!root) return

  let receivedInitialResult = false
  let refreshInFlight = false

  const controller = createStatsController(root, {
    onRefresh: () => {
      void refreshFromServer()
    },
  })

  const app = new App({ name: 'Gemini Stats Sidebar', version: '1.0.0' }, {})

  app.ontoolinput = params => {
    const args = params.arguments as { tab?: StatsTab; range?: StatsRange } | undefined
    if (args?.tab === 'overview' || args?.tab === 'models') controller.setTab(args.tab)
    if (args?.range === 'all' || args?.range === '30d' || args?.range === '7d') controller.setRange(args.range)
  }

  app.ontoolresult = result => {
    receivedInitialResult = true
    const sc = result.structuredContent as { stats?: unknown; tab?: StatsTab; range?: StatsRange } | undefined
    if (sc?.tab === 'overview' || sc?.tab === 'models') controller.setTab(sc.tab)
    if (sc?.range === 'all' || sc?.range === '30d' || sc?.range === '7d') controller.setRange(sc.range)
    if (isUsageStats(sc?.stats)) {
      controller.setStats(sc.stats)
    } else if (result.isError) {
      const msg = result.content?.find(c => c.type === 'text')?.text ?? 'Failed to load usage stats.'
      controller.setError(msg)
    }
  }

  app.onhostcontextchanged = ctx => {
    applyThemeContext(ctx)
  }

  async function refreshFromServer() {
    if (refreshInFlight) return
    if (!app.getHostCapabilities()?.serverTools) return
    refreshInFlight = true
    try {
      const result = await app.callServerTool({ name: 'app_refresh_stats', arguments: {} })
      const sc = result.structuredContent as { stats?: unknown } | undefined
      if (isUsageStats(sc?.stats)) {
        controller.setStats(sc.stats)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      controller.setError(`Refresh error: ${msg}`)
    } finally {
      refreshInFlight = false
    }
  }

  await app.connect()
  applyThemeContext(app.getHostContext())

  // If opened from an entrypoint or surface where ontoolresult arrives asynchronously or was omitted,
  // request fresh stats shortly after connect if needed.
  setTimeout(() => {
    if (!receivedInitialResult) {
      void refreshFromServer()
    }
  }, 500)

  setInterval(() => {
    if (document.visibilityState === 'visible') {
      void refreshFromServer()
    }
  }, POLL_MS)

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void refreshFromServer()
    }
  })
}

void boot()
