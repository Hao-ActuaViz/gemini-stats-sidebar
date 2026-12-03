(() => {
  const BATCH_SIZE = 20
  let scheduled = false
  const sentDigests = new Map()

  function localDateParts(now = new Date()) {
    const pad = n => String(n).padStart(2, '0')
    return {
      date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      hour: now.getHours(),
    }
  }

  function hashText(text) {
    let h = 2166136261
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    return (h >>> 0).toString(36)
  }

  function detectModelName() {
    const selectors = [
      '[data-test-id="bard-mode-menu-button"]',
      'button[aria-label*="model" i]',
      '.model-picker-button',
      '[data-model-name]',
    ]
    for (const sel of selectors) {
      const el = document.querySelector(sel)
      const txt = el?.textContent?.trim()
      if (txt && txt.length <= 40) {
        return txt.toLowerCase().replace(/\s+/g, '-')
      }
    }
    return 'gemini-web'
  }

  function collectTurnElements() {
    const nodes = Array.from(
      document.querySelectorAll('user-query, model-response, [data-message-id], [data-turn-id]'),
    )
    if (nodes.length > 0) return nodes
    return Array.from(document.querySelectorAll('main article, main [role="article"]'))
  }

  async function scanDomBatched() {
    const elements = collectTurnElements()
    if (elements.length === 0) return

    const sessionKey = location.pathname || '/app'
    const model = detectModelName()
    const { date, hour } = localDateParts()
    const events = []

    for (let i = 0; i < elements.length; i += BATCH_SIZE) {
      const chunk = elements.slice(i, i + BATCH_SIZE)
      await new Promise(resolve => {
        requestAnimationFrame(() => {
          for (let j = 0; j < chunk.length; j += 1) {
            const el = chunk[j]
            const idx = i + j
            const text = (el.innerText || '').trim()
            if (!text) continue
            const tag = el.tagName.toLowerCase()
            const role = tag.includes('user') ? 'user' : 'model'
            const estTokens = Math.max(1, Math.ceil(text.length / 4))
            const key = `${sessionKey}#${idx}:${role}`
            const digest = `${estTokens}:${hashText(text.slice(0, 120))}`
            if (sentDigests.get(key) === digest) continue
            sentDigests.set(key, digest)
            events.push({
              key,
              date,
              hour,
              sessionKey,
              model: role === 'model' ? model : '',
              tokens: role === 'model' ? estTokens : 0,
              role,
            })
          }
          resolve()
        })
      })
    }

    if (events.length > 0) {
      try {
        await chrome.runtime.sendMessage({ type: 'RECORD_GEMINI_WEB_TURNS', events })
      } catch {
        // Extension context may reload while tab stays open.
      }
    }
  }

  function scheduleScan() {
    if (scheduled) return
    scheduled = true
    setTimeout(() => {
      scheduled = false
      void scanDomBatched()
    }, 800)
  }

  const observer = new MutationObserver(() => scheduleScan())
  observer.observe(document.documentElement, { childList: true, subtree: true })
  window.addEventListener('load', () => scheduleScan(), { once: true })
  scheduleScan()
})()
