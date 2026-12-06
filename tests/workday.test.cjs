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
  const globals = Object.fromEntries(['document', 'Node', 'MutationRecord', 'MutationObserver', 'XPathResult'].map(key => [key, window[key]]))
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
  return { document, window, requests, pending, TextInput, DropdownSearchable, Dropdown, elements }
}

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
    if (labels.length === 1) await assert.rejects(Promise.all(h.pending), /No matching Workday dropdown option/)
    else await Promise.all(h.pending)
    assert.equal(selections, 0)
    assert.equal(button.value, '')
    assert.equal(button.getAttribute('aria-expanded'), 'false')
    assert.equal(h.document.getElementById('source-options'), null)
  }
})
