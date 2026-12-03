const STORAGE_KEY = 'geminiWebEvents'

async function configureSidePanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  } catch (err) {
    console.error('Failed to configure side panel behavior:', err)
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await configureSidePanel()
  await chrome.alarms.create('heartbeat', { periodInMinutes: 15 })
})

chrome.runtime.onStartup.addListener(async () => {
  await configureSidePanel()
})

chrome.alarms.onAlarm.addListener(async () => {
  // Keep alarm registered cleanly; storage holds all state.
})

async function recordWebBatch(events) {
  if (!Array.isArray(events) || events.length === 0) return { added: 0 }
  const data = await chrome.storage.local.get(STORAGE_KEY)
  const existing = (data[STORAGE_KEY] && typeof data[STORAGE_KEY] === 'object') ? data[STORAGE_KEY] : {}
  let added = 0

  for (const ev of events) {
    if (!ev || typeof ev.key !== 'string' || typeof ev.date !== 'string') continue
    const prev = existing[ev.key]
    if (!prev || (ev.tokens || 0) > (prev.tokens || 0)) {
      existing[ev.key] = {
        date: ev.date,
        hour: typeof ev.hour === 'number' ? ev.hour : new Date().getHours(),
        sessionKey: typeof ev.sessionKey === 'string' ? ev.sessionKey : ev.date,
        model: typeof ev.model === 'string' && ev.model ? ev.model : 'gemini-web',
        tokens: Math.max(0, Number(ev.tokens) || 0),
        role: ev.role === 'user' ? 'user' : 'model',
      }
      added += 1
    }
  }

  if (added > 0) {
    await chrome.storage.local.set({ [STORAGE_KEY]: existing })
  }
  return { added }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      if (message?.type === 'RECORD_GEMINI_WEB_TURNS') {
        const res = await recordWebBatch(message.events)
        sendResponse({ ok: true, ...res })
        return
      }
      if (message?.type === 'CLEAR_WEB_EVENTS') {
        await chrome.storage.local.remove(STORAGE_KEY)
        sendResponse({ ok: true })
        return
      }
      sendResponse({ ok: false, error: 'Unknown message type' })
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })()
  return true
})
