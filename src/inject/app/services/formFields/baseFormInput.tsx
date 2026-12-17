import React, { FC } from 'react'
import { getElement, getElements } from '@src/shared/utils/getElements'
import '@fontsource/roboto'
import { v4 as uuid4 } from 'uuid'
import { Answer, FieldPath } from '@src/shared/utils/types'
import { AnswerValueSingleString } from '../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueSingleString'
import stringMatch from '@src/shared/utils/stringMatch'
import { startAutofill } from '../startAutofill'
import { SaveButtonClickHndler, saveButtonClickHandlers } from '../../hooks/saveButtonClickHandlers'
import { EditableAnswer, useEditableAnswerState } from '../../hooks/useEditableAnswerState'
import { contentScriptAPI } from '../contentScriptApi'

export type AnswerValueMethods = {
  displayComponent: FC<{ id: number }>
  init: (_: any) => any
  prepForSave: (_: any) => any
  prepForFill: (answers: EditableAnswer[]) => any[]
}

export function isRegistered(el: HTMLElement): boolean {
  return el.hasAttribute('job-app-filler')
}

export function isVisible(el: HTMLElement): boolean {
  return el.getBoundingClientRect().height > 0
}

export abstract class BaseFormInput<AnswerType> {
  public editableAnswerHook = useEditableAnswerState
  public saveButtonClickHandler: SaveButtonClickHndler =
    saveButtonClickHandlers.basic
  /** Supports Markdown */
  fieldNotice: string | null
  fieldNoticeLink: {
    url: string
    display: string
  }

  public get answerValue(): AnswerValueMethods {
    return {
      displayComponent: AnswerValueSingleString,
      init: (answer) => structuredClone(answer),
      prepForSave: (_) => _,
      prepForFill: (answers) => answers.map((a) => a.originalAnswer.answer),
    }
  }

  /**
   * The xpath used to identify the element.
   * Ususally an enclosing div since the label is contained within.
   */
  static XPATH: string
  /**
   * The parent element of the field. Should include the field and the
   * label.
   */
  element: HTMLElement
  uuid: string
  /**
   * used to send message events from this class to the rendered
   * react app.
   */
  reactMessageEventId: `reactMessage-${string}`
  /**
   * Should be the subclasses name. `this.constructor.name` doesn't
   * work because the name changes when the js is minified and this name
   * is used as part of the path to the answer.
   */
  fieldType: string

  /**
   * for fill errors.
   */
  public error: string | null

  abstract attachReactApp(
    app: React.ReactNode,
    inputContainer: HTMLElement
  ): void

  constructor(element: HTMLElement) {
    this.element = element
    this.uuid = uuid4()
    this.reactMessageEventId = `reactMessage-${this.uuid}`
    /** prevents the element from being registered twice */
    this.element.setAttribute('job-app-filler', this.uuid)
    this.listenForChanges()
    void startAutofill(this)
  }

  static async autoDiscover(node: Node = document) {
    const elements = getElements(node, this.XPATH)
    elements.forEach((el) => {
      if (isRegistered(el)) {
        return
      }
        // @ts-ignore
        new this(el)
    })
  }

  /**
   * Listen for changes on the form field of the job site.
   * Logic depends on field structure
   * call `triggerReactUpdate` on each change.
   * This method is ususally field specific.
   */
  abstract listenForChanges(): void

  /**
   * communicate with the react display element by dispatching
   * an event on the form field parent element for which the react
   * display element is listening for.
   */
  triggerReactUpdate() {
    this.element.dispatchEvent(new CustomEvent(this.reactMessageEventId))
  }

  public get page(): string {
    return getElement(document, './/h2')?.innerText || ''
  }

  /**
   * can sometimes be overriden but is mostly the same.
   * Default is first nonblank label or legend.
   */

  get labelElement(): HTMLElement {
    const XPATH = [
      './/*[self::label or self::legend]',
      "[.//text()[(normalize-space() != '')]]",
    ].join('')
    return getElement(this.element, XPATH)
  }
  public get fieldName(): string {
    return this.labelElement?.innerText
  }

  /**
   * A section is a grouping of fields that can be repeating
   * e.g. work history.
   * In such cases the form field name can appear twice on a page.
   *
   * Job site specific
   */
  public get section(): string {
    // must always return a string, even a blank one
    return ''
  }

  protected get choiceInputs() {
    return Array.from(this.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"], input[type="radio"]'))
      .filter(input => !input.matches(':disabled, [aria-disabled="true"]'))
      .map(input => ({
        input,
        label: (input.labels?.[0] || input.closest('[role="cell"], .checkbox__wrapper')?.querySelector('label')
          || input.parentElement?.querySelector('label'))?.textContent?.trim(),
      })).filter(choice => !!choice.label)
  }

  protected async fillChoiceInputs() {
    const answers = await this.answer()
    const values = answers.flatMap(answer => answer.answer)
    if (!values.length || this.hasExistingValue || !this.element.isConnected) return
    const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
    const choices = this.choiceInputs
    const targets = values.map(value => choices.filter(c => normalize(c.label) === normalize(value)))
    if (targets.some(matches => matches.length !== 1)) return
    for (const [target] of targets) {
      if (!target.input.isConnected || target.input.disabled) return
      if (!target.input.checked) target.input.click()
    }
  }

  protected get availableChoices(): string[] {
    const select = this.element.querySelector('select')
    if (select) return Array.from(select.options).filter(o => !o.matches(':disabled, [aria-disabled="true"]') && o.value)
      .map(o => o.textContent?.trim()).filter(Boolean)
    if (this.fieldType === 'MultiCheckbox' || this.fieldType === 'BooleanRadio') return this.choiceInputs.map(c => c.label)
    return []
  }

  public get path(): FieldPath {
    const choices = this.availableChoices
    return {
      page: this.page,
      section: this.section,
      fieldType: this.element.querySelector('select[multiple]') ? 'MultiCheckbox' : this.fieldType,
      fieldName: this.fieldName,
      ...(choices.length && choices.length <= 200 && choices.every(c => c.length <= 500) ? { choices } : {}),
    }
  }

  abstract currentValue(): any

  public get fieldSnapshot(): Answer {
    return {
      path: this.path,
      answer: this.currentValue(),
    }
  }

  async save(answer: Answer): Promise<Answer> {
    const response = await contentScriptAPI.send('saveAnswer', answer)
    return response.data
  }

  async deleteAnswer(id: number): Promise<boolean> {
    const res = await contentScriptAPI.send('deleteAnswer', id)
    return res.ok
  }

  async answer(path?: FieldPath): Promise<Answer[]> {
    path = path || this.path
    if (this.hasExistingValue || !this.element.isConnected) return []
    const originalPath = JSON.stringify(this.path)
    let edited = false
    const changed = () => { edited = true }
    this.element.addEventListener('input', changed)
    this.element.addEventListener('change', changed)
    let res
    try {
      // Local service has a 12s provider limit; allow the background round trip.
      res = await contentScriptAPI.send('getAnswer', path, 25000)
    } finally {
      this.element.removeEventListener('input', changed)
      this.element.removeEventListener('change', changed)
    }
    if (edited || this.hasExistingValue || !this.element.isConnected || JSON.stringify(this.path) !== originalPath) return []
    if (res.ok) {
      return res.data
    } else {
      console.log(res, this.path)
      return []
    }
  }

  public get hasExistingValue(): boolean {
    if (this.element.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked, input[aria-checked="true"]')) return true
    const select = this.element.querySelector('select')
    if (select) return !!select.value
    const populated = (value: any): boolean => Array.isArray(value) ? value.some(populated)
      : typeof value === 'boolean' ? value
      : typeof value === 'string' && !['', 'select one', 'select an option', 'select...'].includes(value.trim().toLowerCase())
    return populated(this.currentValue())
  }

  public clickIsInFormfield(e: PointerEvent) {
    return e.composedPath().includes(this.element)
  }

  public isFilled(current: any, stored: any[]): boolean {
    return stored.some((answer) => stringMatch.exact(current, answer))
  }

  /**
   * general logic that applies to all fields.
   *
   * for most fields it's enough to put the actual filling logic in the `fillField` method.
   */
  abstract fill(): Promise<void>
}
