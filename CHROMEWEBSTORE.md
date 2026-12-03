# Chrome Web Store Listing — Gemini Stats Sidebar

> Last Updated: 2026-12-03

## Store Listing

**Extension Name**
Gemini Stats Sidebar

**Short Description**
View an activity heatmap, daily streaks, and token usage breakdown by model right in Chrome's Side Panel for Gemini web chats.

**Detailed Description**
Keep track of your Gemini activity right beside your browser tabs with a clean, Antigravity-blue statistics sidebar.

Key features:
Overview tab: sessions, messages, estimated tokens, active days, current and longest streaks, peak hour, favorite model, and a year-long calendar heatmap with hover details and date paging.
Models tab: daily stacked bar chart by model, share breakdown, and All / 30d / 7d time range filters.
Optional local import: load your exported `gemini-stats --json` file to view or merge your Antigravity and Gemini CLI activity alongside web chats.
Automatic light and dark appearance that matches your system theme.

How to use:
1. Click the Gemini Stats Sidebar icon in Chrome's toolbar to open the Side Panel.
2. Chat on gemini.google.com as usual — activity updates automatically in the panel.
3. Optionally click "Import Local JSON" at the bottom of the panel to include stats exported from your local terminal tools.

Privacy:
All counting and chart rendering happen entirely on your device. No conversation text, prompts, or statistics are transmitted to any external server.

**Category**
Productivity

**Single Purpose**
Displays personal activity heatmaps, streaks, and model usage statistics for Gemini web conversations in Chrome's Side Panel.

**Primary Language**
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon | 128×128 PNG | ✅ Ready | `chrome-extension/icons/icon-128.png` |
| Screenshot 1 | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile | 440×280 | ⬜ Not created | |

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `sidePanel` | permissions | Opens and displays the Gemini Stats Sidebar dashboard in Chrome's Side Panel alongside active browser tabs. |
| `storage` | permissions | Stores counted daily message totals, token estimates per model, user display preferences, and optional imported local summary JSON on the user's device. |
| `alarms` | permissions | Schedules lightweight background wakeups without keeping persistent background memory active. |
| `tabs` | permissions | Allows the Side Panel and toolbar action to associate open Gemini web tabs with the active browser window. |
| `https://gemini.google.com/*` | host_permissions | Detects message turns and the selected Gemini model label on gemini.google.com so daily message and estimated token statistics update automatically while chatting. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | No | No | N/A | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | N/A | No |
| User activity | Local only | No | Daily turn/model counts stored in `chrome.storage.local` | No |
| Website content | Local only | No | Turn character length measured locally to estimate token counts; message text is never stored or transmitted | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Distribution

**Visibility**: Public
**Regions**: All regions

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-03 | Initial release with Overview heatmap, Models stacked bar chart, Antigravity blue theme, and local JSON import | Draft |
