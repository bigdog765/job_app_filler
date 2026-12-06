const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTs = require('./helpers/loadTs.cjs')
const bridgeHarness = require('./helpers/bridge.cjs')

test('queue settles each caller, serializes fills, and continues after a rejection', async () => {
  const queue = loadTs('src/shared/utils/fieldFillerQueue.ts').default
  const order = []
  let release
  const first = queue.enqueue(async () => {
    order.push('first started')
    await new Promise(resolve => { release = resolve })
    order.push('first finished')
  })
  const failure = new Error('fill failed')
  const failed = queue.enqueue(async () => { order.push('second'); throw failure })
  const last = queue.enqueue(async () => { order.push('third') })
  const settled = Promise.allSettled([first, failed, last])
  assert.deepEqual(order, ['first started'])
  release()
  assert.deepEqual(await settled, [
    { status: 'fulfilled', value: undefined },
    { status: 'rejected', reason: failure },
    { status: 'fulfilled', value: undefined },
  ])
  assert.deepEqual(order, ['first started', 'first finished', 'second', 'third'])
})

test('a bridge timeout reaches autofill error reporting without changing the field or blocking the next fill', async () => {
  const h = bridgeHarness()
  const queue = loadTs('src/shared/utils/fieldFillerQueue.ts').default
  const events = [], warnings = []
  const { startAutofill } = loadTs('src/inject/app/services/startAutofill.ts', {
    './contentScriptApi': { contentScriptAPI: { send: async (_, data) => events.push(data.event) } },
    '@src/shared/utils/crossContextCommunication/client': { BridgeTimeoutError: h.BridgeTimeoutError },
  }, { console: { warn: (...args) => warnings.push(args) } })
  let value = 'user edit'
  const client = new h.Client('missing')
  const failedFill = startAutofill({ fill: () => queue.enqueue(async () => {
    await client.send('getAnswer')
    value = 'replacement'
  }) })
  await Promise.resolve()
  let nextFilled = false
  const nextFill = queue.enqueue(async () => { nextFilled = true })
  h.expire()
  await Promise.all([failedFill, nextFill])
  assert.equal(value, 'user edit')
  assert.equal(nextFilled, true)
  assert.deepEqual(events, ['start', 'error'])
  assert.match(warnings[0][1], /Reload the extension and refresh/)
  await startAutofill({ async fill() { throw new h.BridgeTimeoutError(5000) } })
  assert.equal(warnings.length, 1)
})
