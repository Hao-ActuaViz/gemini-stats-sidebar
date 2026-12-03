# gemini-stats-sidebar

A Gemini & Antigravity counterpart to [`claude_stats_sidebar`](https://github.com/KobyashiMaru/claude_stats_sidebar): an interactive **Stats** sidebar and companion tools showing your year-long activity heatmap, streaks, peak hour, favorite model, and daily stacked tokens by model — themed in Antigravity's blue palette.

Everything runs locally on your machine using your existing Antigravity and Gemini CLI session files.

## Surfaces

1. **Antigravity Plugin (`aux_pane` + `global` + `/stats-panel`)**
   - Packaged under `~/.gemini/config/plugins/gemini-stats-sidebar/`
   - Renders as an interactive MCP App in the side pane (`+` menu -> **Stats**), in the left sidebar (**Stats**), or via `/stats-panel`
   - Automatically refreshes via MCP app polling and a non-blocking `Stop` hook

2. **Terminal CLI & `tmux` Live Sidebar (`gemini-stats`) + Gemini CLI Extension**
   - `gemini-stats` prints 24-bit truecolor ANSI heatmaps and stacked eighth-block token bars
   - `gemini-stats --watch` runs an interactive live sidebar for `tmux` / terminal split panes (`Tab`/`1`/`2` switch tabs, `a`/`m`/`w` switch `All`/`30d`/`7d`, `[`/`]` page earlier/later, `r` refresh, `q` quit)
   - Also valid as a Gemini CLI extension (`gemini-extension.json` + `/stats-panel` custom command)

3. **Chrome Manifest V3 Side Panel Extension (`chrome-extension/`)**
   - Tracks activity on `https://gemini.google.com/*` (estimated tokens from message text)
   - Supports importing `gemini-stats --json` output to merge or compare local Antigravity + Gemini CLI stats inside Chrome's Side Panel

## How It Counts

- **Antigravity transcripts**: `~/.gemini/{antigravity,antigravity-ide,antigravity-cli}/brain/*/.system_generated/logs/transcript.jsonl` (deduplicated globally across directories)
- **Historical fallback**: `~/.gemini/{antigravity,antigravity-cli,antigravity-ide}/conversation_summaries.db` for pre-transcript sessions not present in `transcript.jsonl`
- **Gemini CLI sessions**: `~/.gemini/tmp/**/chats/session-*.{json,jsonl}` (including `$patch` and `$rewindTo` reconstruction)
- **Incremental cache**: `~/.cache/gemini-usage-stats/scan-state.json` (only re-reads files whose `size` or `mtime` changed)

## Development

```bash
npm install
npm run build
npm test
python3 -m unittest discover -s tests -p "test_*.py"
python3 tests/verify_extension.py
```
