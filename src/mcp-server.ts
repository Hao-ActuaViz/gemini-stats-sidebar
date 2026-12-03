import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod/v4'
import type { StatsRange, StatsTab, UsageStats } from './types.js'
import { compact, localToday, modelLabel, plural, summarize, withCommas } from './stats.js'

const execFileAsync = promisify(execFile)
const APP_URI = 'ui://gemini-stats/app.html'

function parseCliArgs(argv: string[]) {
  const __dirname = dirname(fileURLToPath(import.meta.url))
  let pluginRoot = resolve(__dirname, '..')
  let dataDir = join(homedir(), '.cache', 'gemini-usage-stats')
  let htmlPath = process.env.GEMINI_STATS_APP_HTML || join(pluginRoot, 'dist', 'app.html')

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg.startsWith('--plugin-root=')) {
      pluginRoot = resolve(arg.slice('--plugin-root='.length))
      htmlPath = process.env.GEMINI_STATS_APP_HTML || join(pluginRoot, 'dist', 'app.html')
    } else if (arg === '--plugin-root' && argv[i + 1]) {
      pluginRoot = resolve(argv[++i]!)
      htmlPath = process.env.GEMINI_STATS_APP_HTML || join(pluginRoot, 'dist', 'app.html')
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = resolve(arg.slice('--data-dir='.length))
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = resolve(argv[++i]!)
    }
  }
  return { pluginRoot, dataDir, htmlPath }
}

const { pluginRoot, dataDir, htmlPath } = parseCliArgs(process.argv.slice(2))
const scannerScript = join(pluginRoot, 'scripts', 'scan_transcripts.py')
const stateFile = join(dataDir, 'scan-state.json')

async function runScan(): Promise<UsageStats> {
  const { stdout } = await execFileAsync(
    'python3',
    ['-I', scannerScript, '--state', stateFile],
    { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
  )
  return JSON.parse(stdout) as UsageStats
}

function formatTextSummary(stats: UsageStats, range: StatsRange): string {
  const today = localToday(Date.now())
  const s = summarize(stats, range, today)
  const fav = s.models[0] ? `${modelLabel(s.models[0].name)} (${compact(s.models[0].tokens)})` : 'none'
  return [
    `Gemini & Antigravity Stats (${range}) — counted through ${stats.computedThrough}`,
    `Sessions: ${withCommas(s.sessions)} | Messages: ${withCommas(s.messages)} | Total tokens: ${compact(s.tokens)} | Active days: ${s.activeDays}/${s.spanDays}`,
    `Current streak: ${plural(s.currentStreak, 'day')} | Longest streak: ${plural(s.longestStreak, 'day')} | Favorite model: ${fav}`,
  ].join('\n')
}

async function main() {
  const server = new McpServer(
    { name: 'gemini-stats-sidebar', version: '1.0.0' },
    { capabilities: { tools: {}, resources: {} } },
  )

  registerAppResource(
    server,
    'Gemini Stats Sidebar UI',
    APP_URI,
    {
      description: 'Interactive Antigravity-blue activity heatmap and daily model token charts',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => {
      const html = readFileSync(htmlPath, 'utf-8')
      return {
        contents: [
          {
            uri: APP_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      }
    },
  )

  registerAppTool(
    server,
    'open_stats',
    {
      title: 'Stats',
      description: 'Open the Gemini & Antigravity usage stats panel (activity heatmap, streaks, and daily tokens by model).',
      inputSchema: z.object({
        tab: z.enum(['overview', 'models']).optional(),
        range: z.enum(['all', '30d', '7d']).optional(),
      }),
      _meta: {
        ui: { resourceUri: APP_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Stats' },
            { type: 'global', title: 'Stats' },
          ],
        },
      },
    },
    async args => {
      const tab: StatsTab = args?.tab === 'models' ? 'models' : 'overview'
      const range: StatsRange = args?.range === '7d' || args?.range === '30d' ? args.range : 'all'
      const stats = await runScan()
      return {
        content: [{ type: 'text', text: formatTextSummary(stats, range) }],
        structuredContent: { stats, tab, range },
      }
    },
  )

  registerAppTool(
    server,
    'app_refresh_stats',
    {
      title: 'Refresh Stats',
      description: 'Refresh local Antigravity and Gemini CLI usage statistics for the open Stats UI.',
      inputSchema: z.object({}),
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['app'],
        },
      },
    },
    async () => {
      const stats = await runScan()
      return {
        content: [{ type: 'text', text: 'Refreshed.' }],
        structuredContent: { stats },
      }
    },
  )

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch(err => {
  console.error('gemini-stats MCP server failed:', err)
  process.exit(1)
})
