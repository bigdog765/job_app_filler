const { test } = require('node:test')
const assert = require('node:assert/strict')
const { JSDOM } = require('jsdom')
const loadTs = require('./helpers/loadTs.cjs')
const { xpaths } = loadTs('src/inject/app/services/formFields/workday/xpaths.ts')

const sourceField = `<div data-automation-id="formField-sourcePrompt">
  <label>How Did You Hear About Us?*</label>
  <div id="source-prompt" data-automation-id="multiSelectContainer">
    <input type="text" role="combobox" aria-expanded="false">
  </div>
</div>`

function setup(t, html = sourceField, beforeFill = () => {}) {
  const dom = new JSDOM(`<h2>My Information</h2>${html}`)
  t.after(() => dom.window.close())
  const { window } = dom
  const { document } = window
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return this.textContent } })
  const globals = Object.fromEntries(['document', 'Node', 'CustomEvent', 'MutationRecord', 'MutationObserver', 'XPathResult'].map(key => [key, window[key]]))
  const elements = loadTs('src/shared/utils/getElements.ts', { './async': { sleep: async () => {} } }, globals)
  const utils = loadTs('src/inject/app/services/formFields/utils/index.ts', {}, globals)
  const queue = loadTs('src/shared/utils/fieldFillerQueue.ts').default
  const resolver = loadTs('src/contentScript/utils/storage/profileResolver.ts')
  const profile = resolver.validateProfile({ entries: [
    { id: 'source', labels: ['How did you hear about us?'], value: 'LinkedIn', fieldTypes: ['SimpleDropdown'] },
    { id: 'name', labels: ['First Name'], value: 'Ada' },
    { id: 'address', labels: ['Address Line 1'], value: '' },
  ] })
  const requests = [], pending = []
  const api = { send: async (method, path) => {
    assert.equal(method, 'getAnswer')
    requests.push(path)
    const result = resolver.resolveProfile(profile, path)
    return { ok: true, data: result.status === 'matched' ? [{ answer: result.value, path }] : [] }
  } }
  let sequence = 0
  const base = loadTs('src/inject/app/services/formFields/baseFormInput.tsx', {
    react: {}, '@fontsource/roboto': {}, uuid: { v4: () => `field-${++sequence}` },
    '@src/shared/utils/getElements': elements,
    '../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueSingleString': {},
    '@src/shared/utils/stringMatch': { exact: (a, b) => a === b },
    '../startAutofill': { startAutofill: field => { const task = Promise.resolve().then(() => field.fill()); pending.push(task); return task } },
    '../../hooks/saveButtonClickHandlers': { saveButtonClickHandlers: {} },
    '../../hooks/useEditableAnswerState': {},
    '../contentScriptApi': { contentScriptAPI: api },
  }, globals)
  const workdayBase = loadTs('src/inject/app/services/formFields/workday/WorkdayBaseInput.ts', {
    'react-dom/client': {}, '@src/shared/utils/getElements': elements, '../baseFormInput': base,
  }, globals)
  const common = {
    '@src/shared/utils/fieldFillerQueue': { default: queue, __esModule: true },
    '@src/shared/utils/getElements': { ...elements, waitForElement: async (node, xpath) => elements.getElement(node, xpath) },
    './WorkdayBaseInput': workdayBase, './xpaths': { xpaths }, '../utils': utils,
  }
  const { TextInput } = loadTs('src/inject/app/services/formFields/workday/TextInput.ts', common, globals)
  const { CheckboxesSingle } = loadTs('src/inject/app/services/formFields/workday/CheckboxesSingle.ts', {
    ...common, '@src/shared/utils/scroll': { scrollBack: async fn => fn() },
    '../../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueBackupStrings': {},
    '../../../hooks/answerValueInit': {}, '@src/shared/utils/stringMatch': loadTs('src/shared/utils/stringMatch.ts'),
  }, globals)
  const { DropdownSearchable } = loadTs('src/inject/app/services/formFields/workday/DropdownSearchable.ts', {
    ...common,
    '../../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueBackupStrings': {},
    '@src/shared/utils/async': { sleep: async () => beforeFill() },
    '@src/shared/utils/scroll': { scrollBack: async fn => fn() },
    '../../../hooks/answerValueInit': {},
    '../../../hooks/useEditableAnswerState': {},
  }, globals)
  const { Dropdown } = loadTs('src/inject/app/services/formFields/workday/Dropdown.ts', {
    ...common,
    '../../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueBackupStrings': {},
    '@src/shared/utils/async': { sleep: async () => beforeFill() },
    '@src/shared/utils/scroll': { scrollBack: async fn => fn() },
    '../../../hooks/answerValueInit': {},
    '@src/shared/utils/stringMatch': loadTs('src/shared/utils/stringMatch.ts'),
    '@src/shared/utils/xpath': loadTs('src/shared/utils/xpath.ts'),
  }, globals)
  const greenhouseBase = loadTs('src/inject/app/services/formFields/greenhouse/GreenhouseBaseInput.ts', {
    'react-dom/client': {}, '@src/shared/utils/getElements': elements, '../baseFormInput': base,
  }, globals)
  const { Select } = loadTs('src/inject/app/services/formFields/greenhouse/Select.ts', {
    ...common, './GreenhouseBaseInput': greenhouseBase,
    '../../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueBackupStrings': {},
    '../../../hooks/answerValueInit': {},
  }, { ...globals, Event: window.Event })
  return { document, window, requests, pending, TextInput, DropdownSearchable, Dropdown, Select, CheckboxesSingle, elements, api }
}

function usePrediction(h, guess) {
  const resolver = loadTs('src/contentScript/utils/storage/profileResolver.ts')
  const fallback = loadTs('src/contentScript/utils/storage/aiFallback.ts', { './profileResolver': resolver })
  const logs = []
  const service = loadTs('src/contentScript/utils/storage/answerService.ts', {
    'local-profile': { data: { entries: [{ id: 'first', labels: ['First Name'], value: 'Private', fieldTypes: ['TextInput'] }] } },
    './profileResolver': resolver, './aiFallback': fallback,
    '../../executionLog': { logEvent: (message, level, reviewField) => logs.push({ message, level, reviewField }) },
  }, { chrome: { runtime: { sendMessage: async ({ data }) => {
    h.requests.push(data.field)
    return { status: 'ok', entryId: null, guess }
  } } } })
  h.api.send = async (_, path) => ({ ok: true, data: await service.getAnswers(path) })
  return logs
}

test('Workday fills an AI draft, marks the question for review, and keeps answer text out of logs', async t => {
  const h = setup(t, '<div data-automation-id="formField-why"><label>What motivates you?</label><input type="text"></div>')
  const logs = usePrediction(h, 'Solving problems with teammates.')
  h.document.querySelector('input').__reactProps$fixture = { onChange() {} }
  await h.TextInput.autoDiscover(h.document)
  await Promise.all(h.pending)
  assert.equal(h.document.querySelector('input').value, 'Solving problems with teammates.')
  assert.equal(logs.at(-1).reviewField, 'What motivates you?')
  assert.equal(logs.at(-1).level, 'warn')
  assert.doesNotMatch(JSON.stringify(logs), /teammates|Private/)
})

test('Workday checkbox groups and native Greenhouse multiselects apply multiple guesses and preserve edits', async t => {
  for (const existing of [true, false]) {
    const h = setup(t, '<div data-automation-id="formField-shift"><legend>What shifts work for you?</legend>' +
      '<label><input type="checkbox">AM</label><label><input type="checkbox" disabled>Closed</label>' +
      '<label><input type="checkbox">PM</label><label><input type="checkbox">Evening</label></div>' +
      '<div id="native"><label>Shifts?</label><select multiple><option>AM</option><option disabled>Closed</option><option>PM</option><option>Evening</option></select></div>')
    usePrediction(h, [0, 2])
    const boxes = [...h.document.querySelectorAll('input')]
    const select = h.document.querySelector('select')
    if (existing) { boxes[2].checked = true; select.options[2].selected = true }
    await h.CheckboxesSingle.autoDiscover(h.document)
    new h.Select(h.document.querySelector('#native'))
    await Promise.all(h.pending)
    assert.deepEqual(boxes.map(b => b.checked), existing ? [false, false, true, false] : [true, false, false, true])
    assert.deepEqual([...select.selectedOptions].map(o => o.textContent), existing ? ['PM'] : ['AM', 'Evening'])
    assert.equal(h.requests.length, existing ? 0 : 2)
    for (const path of h.requests) {
      assert.equal(path.fieldType, 'MultiCheckbox')
      assert.deepEqual(path.choices, ['AM', 'PM', 'Evening'])
    }
  }
})

test('pending AI answers cannot overwrite typing, cleared edits, or a replaced field', async t => {
  for (const mode of ['typed', 'cleared', 'removed']) {
    const h = setup(t, '<div data-automation-id="formField-name"><label>First Name</label><input type="text"></div>')
    let finish, started
    const requested = new Promise(resolve => { started = resolve })
    h.api.send = async (_, path, timeout) => {
      assert.equal(timeout, 25000)
      started()
      return new Promise(resolve => { finish = () => resolve({ ok: true, data: [{ answer: 'AI selected profile value', path }] }) })
    }
    const input = h.document.querySelector('input')
    input.__reactProps$fixture = { onChange() {} }
    await h.TextInput.autoDiscover(h.document)
    await requested
    input.value = 'My edit'
    input.dispatchEvent(new h.window.Event('input', { bubbles: true }))
    if (mode === 'cleared') input.value = ''
    if (mode === 'removed') input.parentElement.remove()
    finish()
    await Promise.all(h.pending)
    assert.notEqual(input.value, 'AI selected profile value')
  }
})

test('AI-selected profile answer fills a native Greenhouse select and emits change', async t => {
  const h = setup(t, '<div id="field"><label>Will visa sponsorship ever be needed?</label><select><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></div>')
  const resolver = loadTs('src/contentScript/utils/storage/profileResolver.ts')
  const { createAnswerResolver } = loadTs('src/contentScript/utils/storage/aiFallback.ts', { './profileResolver': resolver })
  const resolve = createAnswerResolver(resolver.validateProfile({ entries: [{ id: 'sponsor', labels: ['Require sponsorship now or in future?'], value: 'No' }] }), async data => {
    assert.deepEqual(data.field.choices, ['Yes', 'No'])
    return { status: 'ok', entryId: 'sponsor' }
  })
  h.api.send = async (_, path) => {
    const result = await resolve(path)
    return { ok: true, data: result.status === 'matched' ? [{ answer: result.value, matchType: result.matchType }] : [] }
  }
  let changes = 0
  h.document.querySelector('select').addEventListener('change', () => changes++)
  new h.Select(h.document.querySelector('#field'))
  await Promise.all(h.pending)
  assert.equal(h.document.querySelector('select').value, 'no')
  assert.equal(changes, 1)
})

test('source prompts and date parts are left to their specialized Workday adapters', t => {
  const h = setup(t, `${sourceField}
    <div data-automation-id="formField-date"><label>From</label><input type="text" aria-label="Month"><input type="text" aria-label="Year"></div>
    <div data-automation-id="formField-name"><label>First Name</label><input type="text"></div>`)
  assert.deepEqual(h.elements.getElements(h.document, xpaths.TEXT_INPUT).map(el => el.getAttribute('data-automation-id')), ['formField-name'])
  assert.equal(h.elements.getElements(h.document, xpaths.SEARCHABLE_SINGLE_DROPDOWN).length, 1)
  assert.equal(h.elements.getElements(h.document, xpaths.MONTH_YEAR).length, 1)
})

test('discovery, profile lookup and source selection work together without choosing the first suggestion', async t => {
  const h = setup(t)
  const input = h.document.querySelector('input')
  const clicked = []
  input.__reactProps$fixture = { onKeyDown(event) {
    assert.equal(event.target.value, 'LinkedIn')
    const popup = h.document.createElement('div')
    popup.setAttribute('data-automation-widget', 'wd-popup')
    popup.innerHTML = '<div data-associated-widget="source-prompt"><div data-automation-id="promptOption">Indeed</div><div data-automation-id="promptOption">LinkedIn</div></div>'
    for (const option of popup.querySelectorAll('[data-automation-id="promptOption"]')) {
      option.onclick = () => {
        clicked.push(option.textContent)
        h.document.querySelector('#source-prompt').insertAdjacentHTML('beforeend', `<ul data-automation-id="selectedItemList"><li>${option.textContent}</li></ul>`)
      }
    }
    h.document.body.appendChild(popup)
  } }
  // Use the production order: the text adapter scans first.
  await h.TextInput.autoDiscover(h.document)
  await h.DropdownSearchable.autoDiscover(h.document)
  await Promise.all(h.pending)
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].fieldType, 'SimpleDropdown')
  assert.deepEqual(clicked, ['LinkedIn'])
  assert.equal(h.document.querySelector('[data-automation-id="selectedItemList"]').textContent, 'LinkedIn')
})

test('source suggestions without one exact match remain unselected', async t => {
  for (const labels of [['Indeed'], ['LinkedIn', 'LinkedIn']]) {
    const h = setup(t)
    let clicks = 0
    h.document.querySelector('input').__reactProps$fixture = { onKeyDown() {
      const popup = h.document.createElement('div')
      popup.setAttribute('data-automation-widget', 'wd-popup')
      popup.innerHTML = `<div data-associated-widget="source-prompt">${labels.map(label => `<div data-automation-id="promptOption">${label}</div>`).join('')}</div>`
      for (const option of popup.querySelectorAll('[data-automation-id="promptOption"]')) option.onclick = () => clicks++
      h.document.body.appendChild(popup)
    } }
    await h.DropdownSearchable.autoDiscover(h.document)
    await Promise.all(h.pending)
    assert.equal(clicks, 0)
  }
})

test('source selections and searches made by the user are preserved, including during lookup', async t => {
  for (const mode of ['selection', 'typed', 'during-lookup']) {
    let h
    h = setup(t, sourceField, () => {
      if (mode === 'during-lookup') h.document.querySelector('input').value = 'user search'
    })
    if (mode === 'selection') h.document.querySelector('#source-prompt').insertAdjacentHTML('beforeend', '<ul data-automation-id="selectedItemList"><li>Referral</li></ul>')
    if (mode === 'typed') h.document.querySelector('input').value = 'user search'
    let searches = 0
    h.document.querySelector('input').__reactProps$fixture = { onKeyDown() { searches++ } }
    await h.DropdownSearchable.autoDiscover(h.document)
    await Promise.all(h.pending)
    assert.equal(searches, 0)
  }
})

test('a blank address in the profile is skipped while populated text fields fill', async t => {
  const h = setup(t, '<div data-automation-id="formField-address"><label>Address Line 1</label><input type="text"></div><div data-automation-id="formField-name"><label>First Name</label><input type="text"></div>')
  for (const input of h.document.querySelectorAll('input')) input.__reactProps$fixture = { onChange() {} }
  await h.TextInput.autoDiscover(h.document)
  await Promise.all(h.pending)
  assert.equal(h.document.querySelector('[data-automation-id="formField-address"] input').value, '')
  assert.equal(h.document.querySelector('[data-automation-id="formField-name"] input').value, 'Ada')
})

// Markup observed on the Credit Acceptance application (regular button/listbox,
// rather than Workday's searchable prompt). Option IDs are synthetic.
const regularSourceField = `<div data-automation-id="formField-source">
  <label for="source--source">How Did You Hear About Us?*</label>
  <div><button id="source--source" type="button" aria-haspopup="listbox" value="">Select One</button><input type="text" value=""></div>
</div>`

test('Workday sends delayed enabled choices to AI and applies the predicted essential-functions option', async t => {
  const question = 'Are you able to perform the essential functions of the job for which you are seeking employment with or without a reasonable accommodation? Please let us know if you need assistance.'
  const h = setup(t, regularSourceField.replace('How Did You Hear About Us?*', question))
  const logs = usePrediction(h, [1])
  const button = h.document.querySelector('button')
  button.onclick = () => {
    button.setAttribute('aria-expanded', 'true')
    button.setAttribute('aria-controls', 'essential-options')
    setTimeout(() => {
      h.document.body.insertAdjacentHTML('beforeend', '<ul id="essential-options"><li role="option" aria-disabled="true">Select One</li><li role="option">No</li><li role="option">Yes</li></ul>')
      for (const option of h.document.querySelectorAll('li')) option.onclick = () => {
        button.value = button.textContent = option.textContent
        button.setAttribute('aria-expanded', 'false')
        option.parentElement.remove()
      }
    }, 5)
  }
  await h.Dropdown.autoDiscover(h.document)
  await Promise.all(h.pending)
  assert.equal(button.value, 'Yes')
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].fieldName, question)
  assert.deepEqual(h.requests[0].choices, ['No', 'Yes'])
  assert.equal(logs.at(-1).reviewField, question)
})

test('unmatched Workday sponsorship wording uses AI selection then clicks the saved answer', async t => {
  const question = 'Do you now, or will you in the future, require sponsorship (e.g., H-1B / H4 or F-1 OPT visa status) to work legally for Credit Acceptance in the United States?*'
  const h = setup(t, regularSourceField.replace('How Did You Hear About Us?*', question))
  const resolver = loadTs('src/contentScript/utils/storage/profileResolver.ts')
  const { createAnswerResolver } = loadTs('src/contentScript/utils/storage/aiFallback.ts', { './profileResolver': resolver })
  let calls = 0
  const resolve = createAnswerResolver(resolver.validateProfile({ entries: [
    { id: 'combined', labels: ['Do you now or in the future require visa sponsorship?'], value: 'No' },
    { id: 'authorized', labels: ['Are you authorized to work?'], value: 'Yes' },
  ] }), async data => {
    calls++
    assert.equal(data.field.fieldName, question)
    assert.ok(data.candidates.every(c => !Object.hasOwn(c, 'value')))
    return { status: 'ok', entryId: 'combined' }
  })
  h.api.send = async (_, path) => {
    const result = await resolve(path)
    assert.equal(result.matchType, 'ai')
    return { ok: true, data: [{ answer: result.value }] }
  }
  const button = h.document.querySelector('button')
  button.onclick = () => {
    button.setAttribute('aria-expanded', 'true')
    button.setAttribute('aria-controls', 'options')
    h.document.body.insertAdjacentHTML('beforeend', '<ul id="options"><li role="option">Yes</li><li role="option">No</li></ul>')
    for (const option of h.document.querySelectorAll('[role="option"]')) option.onclick = () => {
      button.textContent = option.textContent
      button.value = option.textContent
      button.setAttribute('aria-expanded', 'false')
      h.document.querySelector('#options').remove()
    }
  }
  await h.Dropdown.autoDiscover(h.document)
  await Promise.all(h.pending)
  assert.equal(calls, 1)
  assert.equal(button.textContent, 'No')
})

test('regular source dropdown waits for delayed controls and options and sends a real click', async t => {
  const h = setup(t, regularSourceField)
  const button = h.document.querySelector('button')
  button.onclick = () => {
    setTimeout(() => {
      button.setAttribute('aria-expanded', 'true')
      button.setAttribute('aria-controls', 'source-options')
      const list = h.document.createElement('ul')
      list.id = 'source-options'
      list.setAttribute('role', 'listbox')
      h.document.body.appendChild(list)
      setTimeout(() => {
        list.innerHTML = '<li role="option" aria-disabled="true"><div>Select One</div></li><li role="option" data-value="linkedin"><div>LinkedIn</div></li>'
        const option = list.querySelector('[data-value="linkedin"]')
        option.onclick = event => {
          assert.equal(event.currentTarget, option)
          button.value = 'linkedin'
          button.textContent = 'LinkedIn'
          button.removeAttribute('aria-expanded')
          list.remove()
        }
      }, 5)
    }, 5)
  }
  await h.TextInput.autoDiscover(h.document)
  await h.Dropdown.autoDiscover(h.document)
  await Promise.all(h.pending)
  assert.equal(button.value, 'linkedin')
  assert.equal(button.textContent, 'LinkedIn')
})

test('regular dropdown preserves existing answers and edits made while options load', async t => {
  for (const initial of [true, false]) {
    const h = setup(t, regularSourceField)
    const button = h.document.querySelector('button')
    let opens = 0
    const userSelection = () => { button.value = 'referral'; button.textContent = 'Referral' }
    if (initial) userSelection()
    button.onclick = () => { opens++; setTimeout(userSelection, 5) }
    await h.Dropdown.autoDiscover(h.document)
    await Promise.all(h.pending)
    assert.equal(button.textContent, 'Referral')
    assert.equal(opens, initial ? 0 : 1)
  }
})

test('regular dropdown rejects missing options and skips ambiguous options without choosing a fallback', async t => {
  for (const labels of [['Indeed'], ['LinkedIn', 'LinkedIn']]) {
    const h = setup(t, regularSourceField)
    const button = h.document.querySelector('button')
    let selections = 0
    button.onclick = () => {
      if (button.getAttribute('aria-expanded') === 'true') {
        button.setAttribute('aria-expanded', 'false')
        h.document.getElementById('source-options').remove()
        return
      }
      button.setAttribute('aria-expanded', 'true')
      button.setAttribute('aria-controls', 'source-options')
      const list = h.document.createElement('ul')
      list.id = 'source-options'
      for (const label of labels) {
        const option = h.document.createElement('li')
        option.setAttribute('role', 'option')
        option.textContent = label
        option.onclick = () => selections++
        list.appendChild(option)
      }
      h.document.body.appendChild(list)
    }
    await h.Dropdown.autoDiscover(h.document)
    await Promise.all(h.pending)
    assert.deepEqual(h.requests[0].choices, labels)
    assert.equal(selections, 0)
    assert.equal(button.value, '')
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    assert.equal(h.document.getElementById('source-options'), null)
  }
})
