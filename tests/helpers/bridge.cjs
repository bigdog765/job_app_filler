const loadTs = require('./loadTs.cjs')

// A DOM event bus and controllable clock; no browser or real five-second waits.
module.exports = function bridgeHarness() {
  const listeners = new Map()
  const timers = new Map()
  const scripts = []
  let sequence = 0
  const document = {
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(fn)
    },
    removeEventListener(name, fn) {
      listeners.get(name)?.delete(fn)
      if (!listeners.get(name)?.size) listeners.delete(name)
    },
    dispatchEvent(event) {
      for (const fn of [...(listeners.get(event.type) || [])]) fn(event)
      return true
    },
    createElement() {
      const attributes = new Map()
      const script = {
        setAttribute: (name, value) => attributes.set(name, value),
        getAttribute: name => attributes.get(name) ?? null,
        remove: () => scripts.splice(scripts.indexOf(script), 1),
      }
      return script
    },
    head: { appendChild: script => scripts.push(script) },
    querySelector: () => scripts.find(script => script.getAttribute('data-job-app-filler-channel')) || null,
  }
  class CustomEvent {
    constructor(type, { detail }) { this.type = type; this.detail = detail }
  }
  const globals = {
    document, CustomEvent,
    setTimeout: fn => { const id = ++sequence; timers.set(id, fn); return id },
    clearTimeout: id => timers.delete(id),
  }
  const clientModule = loadTs('src/shared/utils/crossContextCommunication/client.ts', {
    uuid: { v4: () => `request-${++sequence}` },
  }, globals)
  const { Server } = loadTs('src/shared/utils/crossContextCommunication/server.ts', {}, globals)
  return {
    ...clientModule, Server, globals, listeners, timers, scripts,
    expire: () => { for (const fn of [...timers.values()]) fn() },
  }
}
