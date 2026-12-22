const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTs = require('./helpers/loadTs.cjs')
const resolver = loadTs('src/contentScript/utils/storage/profileResolver.ts')
const executionLog = loadTs('src/contentScript/executionLog.ts', {}, { console: { log() {}, warn() {}, error() {} } })
const { validateProfile, resolveProfile } = resolver
const fallback = loadTs('src/contentScript/utils/storage/aiFallback.ts', { './profileResolver': resolver })
const entry = (overrides = {}) => ({ id: 'given-name', labels: ['First Name'], value: 'Ada', ...overrides })
const field = (overrides = {}) => ({ fieldName: 'First Name', section: '', fieldType: 'TextInput', ...overrides })
const match = (entries, path = field()) => resolveProfile(validateProfile({ entries }), path)

test('exact aliases normalize markers; semantic matching is whole-phrase only', () => {
  assert.equal(match([entry()], field({ fieldName: ' First   Name (required) ✱: ' })).matchType, 'exact')
  assert.equal(match([entry()], field({ fieldName: 'Given Name' })).matchType, 'semantic')
  for (const fieldName of ['Manager First Name', 'Not your First Name', 'Preferred First Name']) {
    assert.equal(match([entry()], field({ fieldName })).status, 'unmatched')
  }
})
test('contractor aliases substitute only the employer and defer to explicitly named companies', () => {
  const prefix = 'Are you currently working, or have you worked, as third party labor or an independent contractor to '
  const generic = entry({ id: 'contractor', labels: [prefix + '{company}?'], value: 'No' })
  const question = fieldName => field({ fieldName, fieldType: 'BooleanRadio', choices: ['Yes', 'No'] })
  const specific = entry({ id: 'specific', labels: [prefix + 'Example Co.'], value: 'Yes' })
  assert.equal(match([generic], question(prefix + 'Example Co.?*')).value, 'No')
  assert.equal(match([generic, specific], question(prefix + 'Example Co.?')).value, 'Yes')
  for (const label of [prefix + 'Example or its clients?', prefix + 'Example within the last year?',
    prefix.replace('you', 'your relatives') + 'Example?', 'Are you an independent contractor to Example?']) {
    assert.equal(match([generic], question(label)).status, 'unmatched')
  }
})
test('exact matches beat synonyms; ambiguity never depends on array order', () => {
  const other = entry({ id: 'other', labels: ['Given Name'], value: 'Grace' })
  assert.equal(match([other, entry()]).entryId, 'given-name')
  const duplicate = entry({ id: 'duplicate', value: 'Grace' })
  for (const entries of [[entry(), duplicate], [duplicate, entry()]]) assert.equal(match(entries).reason, 'ambiguous')
  assert.equal(match([entry(), other], field({ fieldName: 'Legal First Name' })).reason, 'ambiguous')
})
test('invalid profiles fail closed without leaking values into diagnostics', () => {
  for (const data of [null, {}, { entries: [entry(), entry()] }, { entries: [entry({ value: { secret: 'PRIVATE' } })] },
    { entries: [entry({ labels: [] })] }, { entries: [entry({ fieldTypes: [] })] }]) {
    const profile = validateProfile(data)
    assert.ok(profile.errors.length)
    assert.equal(profile.entries.length, 0)
    assert.equal(resolveProfile(profile, field()).reason, 'invalid-profile')
    assert.ok(!JSON.stringify(profile.errors).includes('PRIVATE'))
  }
})
test('blank and disabled entries skipped; false is a real answer', () => {
  for (const value of ['', '  ', null, [], ['']]) assert.equal(match([entry({ value })]).reason, 'no-match')
  assert.equal(match([entry({ enabled: false })]).reason, 'no-match')
  assert.equal(match([entry({ value: false })], field({ fieldType: 'SingleCheckbox' })).value, false)
})
test('record scope preserves employment and education identities', () => {
  assert.equal(match([entry({ sections: [''] })]).status, 'matched')
  const one = entry({ id: 'job-one', labels: ['Company'], sections: ['Work Experience 1'], value: 'One' })
  const two = entry({ id: 'job-two', labels: ['Company'], sections: ['Work Experience 2'], value: 'Two' })
  assert.equal(match([one, two], field({ fieldName: 'Employer Name', section: 'Employment History 2' })).value, 'Two')
  for (const section of ['', 'Work Experience', 'Work Experience 3', 'Education 1']) {
    assert.equal(match([one, two], field({ fieldName: 'Company', section })).status, 'unmatched')
  }
  assert.equal(match([entry()], field({ section: 'Education 1' })).status, 'unmatched')
})
test('value shapes and field type restrictions are enforced', () => {
  assert.deepEqual(match([entry({ value: 'Yes' })], field({ fieldType: 'SimpleDropdown' })).value, ['Yes'])
  assert.equal(match([entry({ value: ['08', '2024'], fieldTypes: ['MonthYear'] })], field({ fieldType: 'MonthYear' })).status, 'matched')
  assert.equal(match([entry({ value: ['13', '2024'], fieldTypes: ['MonthYear'] })], field({ fieldType: 'MonthYear' })).status, 'unmatched')
  assert.equal(match([entry({ value: ['08', '2024'] })], field({ fieldType: 'MonthYear' })).status, 'unmatched')
  assert.equal(match([entry({ value: ['Ada'] })]).status, 'unmatched')
  assert.equal(match([entry({ fieldTypes: ['SimpleDropdown'] })]).status, 'unmatched')
  assert.equal(match([entry({ fieldTypes: ['FutureUnsupportedType'] })]).status, 'unmatched')
})
test('factual certification and agreement questions require explicit matches and never infer assent', async () => {
  const labels = ['Do you currently hold the required certification?', 'Are you subject to a non-competition agreement?']
  const blocked = ['I accept the agreement', 'Do you currently hold a certification and agree to these terms?',
    'Are you subject to an agreement and willing to sign it?', 'Certification of accuracy']
  const profile = validateProfile({ entries: [entry({ labels: [...labels, ...blocked], value: 'Yes' })] })
  const resolve = fallback.createAnswerResolver(profile, () => assert.fail('Unexpected AI request'))
  const question = fieldName => field({ fieldName, fieldType: 'BooleanRadio', choices: ['Yes', 'No'] })
  for (const label of labels) assert.equal((await resolve(question(label + '*'))).matchType, 'exact')
  for (const label of [...blocked, 'Do you hold a different certification?', 'Are you subject to another agreement?']) {
    assert.equal((await resolve(question(label))).reason, 'unsupported')
  }
})
test('unsupported and invalid requests return explicit no-match', () => {
  for (const fieldType of ['PasswordInput', 'SingleFileUpload', 'MonthDayYear', 'unknown']) assert.equal(match([entry()], field({ fieldType })).reason, 'unsupported')
  assert.equal(match([entry({ labels: ['I agree'], value: true })], field({ fieldName: 'I agree', fieldType: 'SingleCheckbox' })).reason, 'unsupported')
  for (const path of [null, {}, field({ fieldName: '' })]) assert.equal(match([entry()], path).reason, 'invalid-field')
})
test('answer service and content bridge use profile only and never touch Chrome storage', async () => {
  const service = loadTs('src/contentScript/utils/storage/answerService.ts', {
    'local-profile': { data: { entries: [entry()] }, error: null }, './profileResolver': resolver,
    '../../executionLog': executionLog,
    './aiFallback': fallback,
  })
  const methods = {}
  let listener
  loadTs('src/contentScript/contentScript.ts', {
    '@src/shared/utils/crossContextCommunication/server': { Server: class { register(name, fn) { methods[name] = fn } } },
    './app/App': { EVENT_LISTENER_ID: 'test', loadApp() {} },
    './utils/storage/answerService': service,
    './executionLog': executionLog,
  }, {
    chrome: { runtime: { getURL: x => x, onMessage: { addListener: fn => { listener = fn } } }, storage: new Proxy({}, { get() { throw new Error('Storage accessed') } }) },
    document: { createElement: () => ({ setAttribute() {} }), head: { appendChild() {} } },
  })
  assert.equal((await methods.getAnswer(field()))[0].answer, 'Ada')
  assert.deepEqual(await methods.getAnswer(field({ fieldName: 'Unknown' })), [])
  for (const name of ['addAnswer', 'saveAnswer', 'updateAnswer', 'deleteAnswer']) await assert.rejects(methods[name]({}), /read-only/)
  let status
  listener({ type: 'GET_PROFILE_STATUS' }, {}, value => { status = value })
  assert.deepEqual(status, { ready: true, entryCount: 1, errors: [] })
  assert.ok(!JSON.stringify(status).includes('Ada'))
})

test('lookup diagnostics identify mismatched field metadata without logging answers or extra request data', async () => {
  const logs = []
  const service = loadTs('src/contentScript/utils/storage/answerService.ts', {
    'local-profile': { data: { entries: [entry({ value: 'PRIVATE ANSWER' })] }, error: null },
    './profileResolver': resolver,
    './aiFallback': fallback,
    '../../executionLog': { logEvent: message => logs.push(message) },
  })
  await service.getAnswers(field({ fieldName: 'Employer Name', section: 'Work Experience 2', value: 'PRIVATE REQUEST' }))
  assert.match(logs.at(-1), /no-match.*Field="Employer Name", section="Work Experience 2", type="TextInput"/)
  await service.getAnswers(field())
  await service.getAnswers(null)
  assert.ok(!logs.join('\n').includes('PRIVATE'))
  await service.getAnswers(field({ fieldName: 'x'.repeat(1000) + '\nforged log' }))
  assert.ok(logs.at(-1).length < 300)
})
