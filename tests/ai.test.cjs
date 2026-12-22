const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTs = require('./helpers/loadTs.cjs')
const resolver = loadTs('src/contentScript/utils/storage/profileResolver.ts')
const { createAnswerResolver } = loadTs('src/contentScript/utils/storage/aiFallback.ts', { './profileResolver': resolver })
const { createProfileMatcher } = loadTs('src/background/profileMatcher.ts')
const { matchProfile, instructions } = require('../server/matcher.cjs')
const { createBridge } = require('../server/index.cjs')
const field = { fieldName: 'Do you now, or will you in the future, require sponsorship (e.g., H-1B / H4 or F-1 OPT visa status) to work legally for Credit Acceptance in the United States?*', section: '', fieldType: 'SimpleDropdown', choices: ['Yes', 'No'] }
const entries = [
  { id: 'current', labels: ['Do you currently require visa sponsorship?'], value: 'No' },
  { id: 'future', labels: ['Will you require sponsorship in the future?'], value: 'No' },
  { id: 'combined', labels: ['Do you now or in the future require visa sponsorship?'], value: 'Yes' },
  { id: 'authorization', labels: ['Are you authorized to work in the United States?'], value: 'No' },
]
const profile = resolver.validateProfile({ entries })
const response = data => ({ ok: true, json: async () => data })

test('AI fallback returns original answer for the selected eligible entry without sending values', async () => {
  let payload
  const resolve = createAnswerResolver(profile, async data => { payload = data; return { status: 'ok', entryId: 'combined' } })
  const result = await resolve({ ...field, privateData: 'MUST NOT LEAK' })
  assert.deepEqual(result, { status: 'matched', entryId: 'combined', value: ['Yes'], matchType: 'ai' })
  assert.equal(payload.candidates.length, 4)
  assert.match(payload.revision, /^[a-f0-9]{64}$/)
  assert.ok(payload.candidates.every(c => !Object.hasOwn(c, 'value')))
  assert.ok(!JSON.stringify(payload).includes('MUST NOT LEAK'))
  let revision
  await createAnswerResolver(resolver.validateProfile({ entries: entries.map(e => ({ ...e, value: 'No' })) }), async data => {
    revision = data.revision; return { status: 'ok', entryId: null }
  })(field)
  assert.notEqual(revision, payload.revision)
})

test('exact/semantic matches, ambiguity, invalid profile and prohibited fields never invoke AI', async () => {
  const forbidden = () => { assert.fail('AI must not be called') }
  const p = resolver.validateProfile({ entries: [{ id: 'name', labels: ['First Name'], value: 'Ada' }] })
  const resolve = createAnswerResolver(p, forbidden)
  for (const fieldName of ['First Name', 'Given Name']) assert.equal((await resolve({ ...field, fieldName, fieldType: 'TextInput', choices: undefined })).status, 'matched')
  for (const fieldName of ['Signature', 'I agree', 'Password']) assert.equal((await resolve({ ...field, fieldName })).reason, 'unsupported')
  const duplicate = resolver.validateProfile({ entries: [entries[0], { ...entries[0], id: 'duplicate' }] })
  assert.equal((await createAnswerResolver(duplicate, forbidden)({ ...field, fieldName: entries[0].labels[0] })).reason, 'ambiguous')
  assert.equal((await createAnswerResolver(resolver.validateProfile(null), forbidden)(field)).reason, 'invalid-profile')
})

test('AI candidates respect enabled state, value shape, available options and record identity', async () => {
  const p = resolver.validateProfile({ entries: [
    { id: 'one', labels: ['Company'], sections: ['Work Experience 1'], value: 'One' },
    { id: 'two', labels: ['Company'], sections: ['Work Experience 2'], value: 'Two' },
    { id: 'unscoped', labels: ['Company'], value: 'Unscoped' },
    { id: 'disabled', labels: ['Company'], sections: ['Work Experience 2'], value: 'Disabled', enabled: false },
    { id: 'blank', labels: ['Company'], sections: ['Work Experience 2'], value: '' },
    { id: 'wrong-type', labels: ['Company'], sections: ['Work Experience 2'], value: false },
  ] })
  const resolve = createAnswerResolver(p, async data => {
    assert.deepEqual(data.candidates.map(c => c.id), ['two']); return { status: 'ok', entryId: 'one' }
  })
  assert.equal((await resolve({ fieldName: 'Organization worked for', section: 'Employment History 2', fieldType: 'TextInput' })).reason, 'ai-invalid-response')
  let eligible
  const choiceOnly = await createAnswerResolver(profile, async data => {
    eligible = data.candidates
    return { status: 'ok', entryId: null, guess: [0] }
  })({ ...field, choices: ['Other'] })
  assert.deepEqual(eligible, [])
  assert.deepEqual(choiceOnly.value, ['Other'])
})

test('null, invented IDs, disabled AI, failures and malformed replies leave fields unchanged', async () => {
  for (const [reply, reason] of [
    [{ status: 'ok', entryId: null }, 'ai-uncertain'], [{ status: 'ok', entryId: 'invented' }, 'ai-invalid-response'],
    [{ status: 'disabled' }, 'ai-disabled'], [{ status: 'unavailable' }, 'ai-unavailable'], [{ answer: 'Yes' }, 'ai-invalid-response'],
  ]) assert.equal((await createAnswerResolver(profile, async () => reply)(field)).reason, reason)
  assert.equal((await createAnswerResolver(profile, async () => { throw new Error('private failure') })(field)).reason, 'ai-unavailable')
})

test('background deduplicates, caches and invalidates on profile, context, service config and TTL changes', async () => {
  let calls = 0, now = 0, version = 'model-prompt-1'
  const matcher = createProfileMatcher('local-token', async (url, options) => {
    if (url.endsWith('/health')) return response({ ready: true, version })
    calls++
    assert.equal(options.headers.Authorization, 'Bearer local-token')
    assert.ok(!JSON.parse(options.body).revision)
    return response({ entryId: 'combined' })
  }, () => now)
  const data = { revision: 'a'.repeat(64), field, candidates: entries.map(({ id, labels }) => ({ id, labels })) }
  const results = await Promise.all([matcher.match(data), matcher.match(data)])
  assert.deepEqual(results[0], { status: 'ok', entryId: 'combined' })
  assert.equal(calls, 1)
  await matcher.match(data); assert.equal(calls, 1)
  await matcher.match({ ...data, revision: 'b'.repeat(64) }); assert.equal(calls, 2)
  await matcher.match({ ...data, field: { ...field, section: 'New' } }); assert.equal(calls, 3)
  version = 'model-prompt-2'; await matcher.match(data); assert.equal(calls, 4)
  now = 600001; await matcher.match(data); assert.equal(calls, 5)
})

test('AI status distinguishes a stopped service from a running service without a key', async () => {
  const stopped = createProfileMatcher('token', async () => { throw new Error('offline') })
  assert.match((await stopped.status()).message, /Run npm start/)
  const missingKey = createProfileMatcher('token', async () => response({ ready: false, version: '1' }))
  assert.match((await missingKey.status()).message, /OPENAI_API_KEY/)
})

test('background rejects invalid provider selections and bounds outage retries', async () => {
  let calls = 0, now = 0
  const matcher = createProfileMatcher('token', async url => {
    calls++; return response(url.endsWith('/health') ? { ready: true, version: '1' } : { entryId: 'invented' })
  }, () => now)
  const data = { revision: 'a'.repeat(64), field, candidates: [{ id: 'combined', labels: ['Question'] }] }
  assert.equal((await matcher.match(data)).status, 'unavailable')
  await matcher.match(data); assert.equal(calls, 2)
  now = 10001; await matcher.match(data); assert.equal(calls, 4)
})

test('OpenAI request uses strict structured output and never trusts refusals, incomplete output or foreign IDs', async () => {
  const data = { field, candidates: entries.map(({ id, labels }) => ({ id, labels })) }
  const good = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"decision":{"entryId":"combined"}}' }] }] }
  const result = await matchProfile(data, { apiKey: 'secret', fetchImpl: async (_, options) => {
    const body = JSON.parse(options.body)
    assert.equal(body.store, false); assert.equal(body.text.format.strict, true)
    assert.equal(body.model, 'gpt-6-luna')
    assert.deepEqual(body.reasoning, { effort: 'none' })
    assert.match(body.instructions, /negation/); assert.match(instructions, /now OR future/)
    assert.equal(options.headers.Authorization, 'Bearer secret')
    return response(good)
  } })
  assert.equal(result.entryId, 'combined')
  for (const body of [ { ...good, status: 'incomplete' }, { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"decision":{"entryId":"foreign"}}' }] }] } ]) {
    await assert.rejects(matchProfile(data, { apiKey: 'secret', fetchImpl: async () => response(body) }))
  }
  await assert.rejects(matchProfile({ ...data, candidates: entries }, { apiKey: 'secret', fetchImpl: () => assert.fail('Values must be rejected') }))
})

test('a single OpenAI call can predict choices or draft text and the worker caches the validated guess', async () => {
  for (const [fieldType, choices, guess, value] of [
    ['SimpleDropdown', ['No', 'Yes'], [1], ['Yes']],
    ['MultiCheckbox', ['Morning', 'Evening', 'Weekend'], [2, 0], ['Weekend', 'Morning']],
    ['BooleanRadio', ['Yes', 'No'], [1], 'No'],
    ['TextInput', undefined, '  I enjoy solving challenging problems. ', 'I enjoy solving challenging problems.'],
  ]) {
    let calls = 0
    const matcher = createProfileMatcher('local', async (url, options) => {
      if (url.endsWith('/health')) return response({ ready: true, version: '2' })
      const result = await matchProfile(JSON.parse(options.body), { apiKey: 'secret', fetchImpl: async (_, request) => {
        calls++
        const body = JSON.parse(request.body)
        assert.deepEqual(body.text.format.schema.required, ['decision'])
        assert.ok(JSON.parse(body.input).candidates.every(c => !('value' in c)))
        return response({ status: 'completed', output: [{ type: 'message', content: [
          { type: 'output_text', text: JSON.stringify({ decision: { guess } }) },
        ] }] })
      } })
      return response(result)
    })
    const resolve = createAnswerResolver(profile, data => matcher.match(data))
    const path = { fieldName: 'A new application question', section: '', fieldType, choices }
    const expected = { status: 'matched', value, matchType: 'ai-guess' }
    assert.deepEqual(await resolve(path), expected)
    assert.deepEqual(await resolve(path), expected)
    assert.equal(calls, 1)
  }
})

test('guesses cannot override a profile match, invent choices, double-select, or fill protected fields', async () => {
  for (const [overrides, guess, entryId = null] of [
    [{}, [2]], [{}, [-1]], [{}, [0, 1]], [{}, ['Yes']], [{}, []], [{}, [1], 'combined'],
    [{ choices: ['Select One', 'Other'] }, [0]], [{ choices: ['Yes', 'YES'] }, [1]],
    [{ fieldType: 'MultiCheckbox' }, [1, 1]], [{ fieldType: 'TextInput' }, '   '],
    [{ fieldType: 'TextInput' }, 'a'.repeat(1201)], [{ fieldName: 'What is your disability status?' }, [0]],
  ]) {
    const resolve = createAnswerResolver(profile, async () => ({ status: 'ok', entryId, guess }))
    assert.equal((await resolve({ ...field, ...overrides })).reason, 'ai-invalid-response')
  }
  let calls = 0
  const resolve = createAnswerResolver(profile, async () => { calls++; return { status: 'ok', entryId: null, guess: [0] } })
  assert.equal((await resolve({ ...field, fieldName: entries[0].labels[0] })).matchType, 'exact')
  assert.equal((await resolve({ ...field, fieldName: 'I agree to these terms' })).reason, 'unsupported')
  assert.equal(calls, 0)
})

test('local bridge requires authorization, rejects websites and never forwards raw provider errors', async t => {
  const server = createBridge({ token: 'token', apiKey: 'key', match: async () => { throw new Error('SECRET PROVIDER DATA') } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  const url = `http://127.0.0.1:${server.address().port}`
  assert.equal((await fetch(`${url}/health`)).status, 401)
  assert.equal((await fetch(`${url}/health`, { headers: { Authorization: 'Bearer token', Origin: 'https://example.com' } })).status, 403)
  const health = await (await fetch(`${url}/health`, { headers: { Authorization: 'Bearer token' } })).json()
  assert.equal(health.ready, true)
  const reply = await fetch(`${url}/match`, { method: 'POST', headers: { Authorization: 'Bearer token' }, body: JSON.stringify({ field, candidates: entries.map(({ id, labels }) => ({ id, labels })) }) })
  assert.equal(reply.status, 502); assert.ok(!(await reply.text()).includes('SECRET'))
})

test('background messaging gates callers and honors disabling AI while a match is pending', async () => {
  let listener, on = true, complete, calls = 0
  loadTs('src/background/background.ts', { './profileMatcher': { createProfileMatcher: () => ({
    match: () => { calls++; return new Promise(resolve => { complete = resolve }) },
    clear() {}, status: async () => ({ ready: true }),
  }) } }, { process: { env: { AI_BRIDGE_TOKEN: 'local' } }, chrome: {
    runtime: { id: 'extension', getURL: x => `chrome-extension://extension/${x}`, onMessage: { addListener: fn => { listener = fn } } },
    storage: { local: { get: async () => ({ aiFallbackEnabled: on }), set: async data => { on = data.aiFallbackEnabled } } },
  } })
  const site = { id: 'extension', tab: { id: 1 }, url: 'https://creditacceptance.wd5.myworkdayjobs.com/application' }
  const popup = { id: 'extension', url: 'chrome-extension://extension/popup.html' }
  assert.equal(listener({ type: 'AI_MATCH' }, { ...site, url: 'https://untrusted.example/' }, () => assert.fail()), undefined)
  assert.equal(listener({ type: 'SET_AI_ENABLED', enabled: false }, site, () => assert.fail()), undefined)
  const result = new Promise(resolve => { assert.equal(listener({ type: 'AI_MATCH', data: {} }, site, resolve), true) })
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => listener({ type: 'SET_AI_ENABLED', enabled: false }, popup, resolve))
  complete({ status: 'ok', entryId: 'combined' })
  assert.deepEqual(await result, { status: 'disabled' })
  const disabled = await new Promise(resolve => listener({ type: 'AI_MATCH' }, site, resolve))
  assert.deepEqual(disabled, { status: 'disabled' })
  assert.equal(calls, 1)
})
