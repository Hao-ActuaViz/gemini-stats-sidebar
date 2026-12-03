import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { StatsRange, StatsTab, UsageStats } from './types.js'
import {
  localToday,
  paged,
  renderTerminalView,
  summarize,
  terminalDays,
  terminalWeeks,
  YEAR_WEEKS,
} from './stats.js'

const execFileAsync = promisify(execFile)

function getScannerPath(): string {
  const __dirname = dirname(fileURLToPath(import.meta.url))
  return resolve(__dirname, '..', 'scripts', 'scan_transcripts.py')
}

async function scanStats(configDir?: string, stateFile?: string): Promise<UsageStats> {
  const args = ['-I', getScannerPath()]
  if (configDir) args.push('--config-dir', configDir)
  if (stateFile) args.push('--state', stateFile)
  else args.push('--state', join(homedir(), '.cache', 'gemini-usage-stats', 'scan-state.json'))

  const { stdout } = await execFileAsync('python3', args, {
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(stdout) as UsageStats
}

function parseFlags(argv: string[]) {
  let watch = false
  let jsonOut = false
  let tab: StatsTab = 'overview'
  let range: StatsRange = 'all'
  let configDir: string | undefined
  let stateFile: string | undefined
  let help = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === '--watch' || arg === '-w') watch = true
    else if (arg === '--json') jsonOut = true
    else if (arg === '--help' || arg === '-h') help = true
    else if (arg === '--tab' && argv[i + 1]) {
      const val = argv[++i]!
      if (val === 'overview' || val === 'models') tab = val
    } else if (arg.startsWith('--tab=')) {
      const val = arg.slice('--tab='.length)
      if (val === 'overview' || val === 'models') tab = val
    } else if (arg === '--range' && argv[i + 1]) {
      const val = argv[++i]!
      if (val === 'all' || val === '30d' || val === '7d') range = val
    } else if (arg.startsWith('--range=')) {
      const val = arg.slice('--range='.length)
      if (val === 'all' || val === '30d' || val === '7d') range = val
    } else if (arg === '--config-dir' && argv[i + 1]) {
      configDir = argv[++i]!
    } else if (arg === '--state' && argv[i + 1]) {
      stateFile = argv[++i]!
    }
  }
  return { watch, jsonOut, tab, range, configDir, stateFile, help }
}

function printHelp() {
  console.log(`gemini-stats — Antigravity & Gemini CLI usage stats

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
  q / Ctrl-C    Quit`)
}

async function runWatch(
  initialTab: StatsTab,
  initialRange: StatsRange,
  configDir?: string,
  stateFile?: string,
) {
  let tab: StatsTab = initialTab
  let range: StatsRange = initialRange
  let weeksBack = 0
  let daysBack = 0
  let stats = await scanStats(configDir, stateFile)
  let refreshing = false

  const cleanup = () => {
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false)
      } catch {
        // ignore
      }
      process.stdin.pause()
    }
    process.stdout.write('\x1b[?25h\x1b[?1049l')
  }

  const draw = () => {
    const columns = process.stdout.columns || 80
    const output = renderTerminalView(stats, {
      tab,
      range,
      columns,
      weeksBack,
      daysBack,
      interactive: true,
    })
    process.stdout.write('\x1b[2J\x1b[H' + output + '\n')
  }

  const refresh = async () => {
    if (refreshing) return
    refreshing = true
    try {
      stats = await scanStats(configDir, stateFile)
      draw()
    } catch {
      // Keep last good frame visible if a transient read error occurs
    } finally {
      refreshing = false
    }
  }

  process.stdout.write('\x1b[?1049h\x1b[?25l')
  draw()

  const timer = setInterval(() => {
    void refresh()
  }, 5_000)

  const onResize = () => draw()
  process.stdout.on('resize', onResize)

  const exitClean = () => {
    clearInterval(timer)
    process.stdout.off('resize', onResize)
    cleanup()
    process.exit(0)
  }

  process.on('SIGINT', exitClean)
  process.on('SIGTERM', exitClean)

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (key: string) => {
      if (key === 'q' || key === '\u0003') {
        exitClean()
      } else if (key === '\t' || key === '1' || key === '2') {
        if (key === '1') tab = 'overview'
        else if (key === '2') tab = 'models'
        else tab = tab === 'overview' ? 'models' : 'overview'
        draw()
      } else if (key === 'a') {
        range = 'all'
        daysBack = 0
        draw()
      } else if (key === 'm') {
        range = '30d'
        daysBack = 0
        draw()
      } else if (key === 'w') {
        range = '7d'
        daysBack = 0
        draw()
      } else if (key === '[' || key === '\x1b[D' || key === 'h') {
        const cols = process.stdout.columns || 80
        if (tab === 'overview') {
          const vis = terminalWeeks(cols)
          const maxBack = Math.max(0, YEAR_WEEKS - vis)
          weeksBack = paged(weeksBack, 1, Math.max(4, Math.floor(vis / 2)), maxBack)
        } else {
          const summary = summarize(stats, range, localToday(Date.now()))
          const shown = Math.min(summary.spanDays, terminalDays(cols))
          const maxBack = Math.max(0, summary.spanDays - shown)
          daysBack = paged(daysBack, 1, Math.max(7, Math.floor(shown / 2)), maxBack)
        }
        draw()
      } else if (key === ']' || key === '\x1b[C' || key === 'l') {
        const cols = process.stdout.columns || 80
        if (tab === 'overview') {
          const vis = terminalWeeks(cols)
          const maxBack = Math.max(0, YEAR_WEEKS - vis)
          weeksBack = paged(weeksBack, -1, Math.max(4, Math.floor(vis / 2)), maxBack)
        } else {
          const summary = summarize(stats, range, localToday(Date.now()))
          const shown = Math.min(summary.spanDays, terminalDays(cols))
          const maxBack = Math.max(0, summary.spanDays - shown)
          daysBack = paged(daysBack, -1, Math.max(7, Math.floor(shown / 2)), maxBack)
        }
        draw()
      } else if (key === 'r') {
        void refresh()
      }
    })
  }
}

async function main() {
  const opts = parseFlags(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    return
  }

  if (opts.watch) {
    await runWatch(opts.tab, opts.range, opts.configDir, opts.stateFile)
    return
  }

  const stats = await scanStats(opts.configDir, opts.stateFile)
  if (opts.jsonOut) {
    process.stdout.write(JSON.stringify(stats, null, 2) + '\n')
    return
  }

  const columns = process.stdout.columns || 80
  console.log(
    renderTerminalView(stats, {
      tab: opts.tab,
      range: opts.range,
      columns,
      interactive: false,
    }),
  )
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
