const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTs = require('./helpers/loadTs.cjs')
const bridgeHarness = require('./helpers/bridge.cjs')

test('page adapter uses the live content-script channel across different builds', async () => {
  const h = bridgeHarness()
  const answers = [{ answer: 'Ada', profileEntryId: 'first-name' }]
  loadTs('src/contentScript/contentScript.ts', {
    '@src/shared/utils/crossContextCommunication/server': { Server: h.Server },
    './utils/storage/answerService': { getAnswers: () => answers },
    './executionLog': { logEvent() {} },
  }, {
    ...h.globals,
    process: { env: { CONTENT_SCRIPT_URL: 'content-build' } },
    chrome: { runtime: { getURL: x => x, onMessage: { addListener() {} } } },
  })
  const { contentScriptAPI } = loadTs('src/inject/app/services/contentScriptApi.ts', {
    '@src/shared/utils/crossContextCommunication/client': { Client: h.Client },
  }, { ...h.globals, process: { env: { CONTENT_SCRIPT_URL: 'new-page-build' } } })
  assert.equal(contentScriptAPI.url, 'content-build')
  h.scripts[0].onload()
  assert.equal(h.scripts.length, 0)
  assert.deepEqual(await contentScriptAPI.send('getAnswer', { fieldName: 'First Name' }), { ok: true, data: answers })
  assert.equal(h.timers.size, 0)
  assert.deepEqual([...h.listeners.keys()], ['content-build'])
})

test('legacy injection without an explicit channel still uses the build channel', async () => {
  const h = bridgeHarness()
  const server = new h.Server('legacy-build')
  server.register('getAnswer', async () => [])
  const { contentScriptAPI } = loadTs('src/inject/app/services/contentScriptApi.ts', {
    '@src/shared/utils/crossContextCommunication/client': { Client: h.Client },
  }, { ...h.globals, process: { env: { CONTENT_SCRIPT_URL: 'legacy-build' } } })
  assert.deepEqual(await contentScriptAPI.send('getAnswer'), { ok: true, data: [] })
})

test('bridge clears its deadline and listener even for synchronous responses', async () => {
  const h = bridgeHarness()
  h.globals.document.addEventListener('bridge', event => {
    h.globals.document.dispatchEvent(new h.globals.CustomEvent(event.detail.requestId, { detail: { ok: true, data: [] } }))
  })
  assert.deepEqual(await new h.Client('bridge').send('getAnswer'), { ok: true, data: [] })
  assert.equal(h.timers.size, 0)
  assert.deepEqual([...h.listeners.keys()], ['bridge'])
})

test('missing bridge rejects with recovery instructions and removes pending resources', async () => {
  const h = bridgeHarness()
  const pending = new h.Client('missing').send('getAnswer', { fieldName: 'PRIVATE FIELD' })
  const rejected = assert.rejects(pending, error => {
    assert.ok(error instanceof h.BridgeTimeoutError)
    assert.match(error.message, /5000 ms/)
    assert.match(error.message, /Reload the extension and refresh/)
    assert.ok(!error.message.includes('PRIVATE'))
    return true
  })
  h.expire()
  await rejected
  assert.equal(h.listeners.size, 0)
  assert.equal(h.timers.size, 0)
})

test('late replies cannot revive timed-out requests; subsequent requests can succeed', async () => {
  const h = bridgeHarness()
  const server = new h.Server('bridge')
  let respond
  server.register('slow', () => new Promise(resolve => { respond = resolve }))
  server.register('getAnswer', async () => [])
  const client = new h.Client('bridge')
  const rejected = assert.rejects(client.send('slow'), h.BridgeTimeoutError)
  h.expire()
  await rejected
  respond('late')
  assert.deepEqual(await client.send('getAnswer'), { ok: true, data: [] })
  assert.equal(h.timers.size, 0)
  assert.deepEqual([...h.listeners.keys()], ['bridge'])
})

test('server errors respond immediately instead of becoming timeouts', async () => {
  const h = bridgeHarness()
  const server = new h.Server('bridge')
  server.register('getAnswer', async () => { throw new Error('lookup failed') })
  const client = new h.Client('bridge')
  assert.equal((await client.send('getAnswer')).ok, false)
  assert.equal((await client.send('unknown')).ok, false)
  assert.equal(h.timers.size, 0)
  assert.deepEqual([...h.listeners.keys()], ['bridge'])
})

test('failed dispatch removes both the timer and response listener', async () => {
  const h = bridgeHarness()
  h.globals.document.dispatchEvent = () => { throw new Error('dispatch failed') }
  await assert.rejects(new h.Client('bridge').send('getAnswer'), /dispatch failed/)
  assert.equal(h.timers.size, 0)
  assert.equal(h.listeners.size, 0)
})
