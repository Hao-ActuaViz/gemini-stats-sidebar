---
name: stats-panel
description: Open the Gemini Stats Sidebar in the side pane to view your Antigravity & Gemini CLI activity heatmap, streaks, and daily tokens by model.
---

# Open Stats Panel

When the user invokes `/stats-panel` or asks to see their usage stats sidebar, call the `open_stats` tool from the `gemini-stats-sidebar_gemini_stats` MCP server (`call_mcp_tool` with `ServerName: "gemini-stats-sidebar_gemini_stats"`, `ToolName: "open_stats"`, and `Arguments: {}`, or `tab: "models"` / `range: "30d"` / `"7d"` if requested).

This opens (or refreshes) the interactive **Stats** panel in Antigravity's side pane. After calling it, summarize the key figures briefly from the tool output and remind the user they can also click **Stats** in the left sidebar or the side pane `+` menu anytime.
