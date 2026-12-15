import { createProfileMatcher } from './profileMatcher'

// Only this background bundle references the local bridge token. The OpenAI key
// stays in server/.env's environment and is never compiled into the extension.
const matcher = createProfileMatcher(process.env.AI_BRIDGE_TOKEN)
const enabled = async () => (await chrome.storage.local.get('aiFallbackEnabled')).aiFallbackEnabled !== false
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return
  const popup = !sender.tab && sender.url?.startsWith(chrome.runtime.getURL('popup.html'))
  const site = sender.tab && /^https:\/\/([\w-]+\.)*(myworkdayjobs\.com|myworkdaysite\.com|greenhouse\.io)\//.test(sender.url || '')
  if (message?.type === 'AI_MATCH' && site) {
    enabled().then(async on => {
      if (!on) return { status: 'disabled' }
      const result = await matcher.match(message.data)
      return await enabled() ? result : { status: 'disabled' }
    }).then(sendResponse).catch(() => sendResponse({ status: 'unavailable' }))
    return true
  }
  if (message?.type === 'GET_AI_STATUS' && popup) {
    enabled().then(async on => ({ enabled: on, ...(on ? await matcher.status() : { ready: false, message: 'AI fallback is off' }) })).then(sendResponse)
    return true
  }
  if (message?.type === 'SET_AI_ENABLED' && popup && typeof message.enabled === 'boolean') {
    chrome.storage.local.set({ aiFallbackEnabled: message.enabled }).then(() => { matcher.clear(); sendResponse({ ok: true }) })
    return true
  }
})
