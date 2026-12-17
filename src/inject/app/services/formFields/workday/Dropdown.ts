import fieldFillerQueue from '@src/shared/utils/fieldFillerQueue'
import { getElement } from '@src/shared/utils/getElements'
import { scrollBack } from '@src/shared/utils/scroll'
import { Answer } from '@src/shared/utils/types'
import { addCharacterMutationObserver } from '../utils'
import { WorkdayBaseInput } from './WorkdayBaseInput'
import { AnswerValueBackupStrings } from '../../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueBackupStrings'

import { xpaths } from './xpaths'
import { answerValueInitList } from '../../../hooks/answerValueInit'
import { EditableAnswer } from '../../../hooks/useEditableAnswerState'

export class Dropdown extends WorkdayBaseInput<string[] | null> {
  static XPATH: string = xpaths.SIMPLE_DROPDOWN
  fieldType: string = 'SimpleDropdown'
  public get answerValue() {
    return {
      ...super.answerValue,
      displayComponent: AnswerValueBackupStrings,
      init: answerValueInitList,
      prepForSave: (values: [string, boolean][]) => {
        return values.map(([value, editable]) => value)
      },
      prepForFill: (answers: EditableAnswer[]): string[] => {
        return super.answerValue.prepForFill(answers).flat()
      },
    }
  }

  private get buttonElement(): HTMLButtonElement {
    return getElement(this.element, './/button[@aria-haspopup="listbox"]') as HTMLButtonElement
  }
  /** fires whenever the buttonElement's innerText changes */
  listenForChanges(): void {
    addCharacterMutationObserver(this.buttonElement, () => {
      this.triggerReactUpdate()
    })
  }

  currentValue(): string | null {
    return this.buttonElement.innerText
  }

  openDropdown() {
    if (!this.dropdownIsOpen) {
      this.buttonElement.click()
    }
  }

  public get fieldSnapshot(): Answer {
    return {
      path: this.path,
      answer: [this.currentValue()],
    }
  }

  closeDropdown() {
    if (this.dropdownIsOpen) {
      this.buttonElement.click()
    }
  }

  private get dropdownIsOpen(): boolean {
    return this.buttonElement.getAttribute('aria-expanded') === 'true'
  }

  get dropdownId(): string {
    return this.buttonElement.getAttribute('aria-controls')
  }

  private get dropdownElement(): HTMLElement | null {
    return this.dropdownIsOpen && this.dropdownId
      ? document.getElementById(this.dropdownId) : null
  }

  private get enabledOptions(): HTMLElement[] {
    const list = this.dropdownElement
    if (!list || list.getAttribute('aria-busy') === 'true') return []
    return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'))
      .filter(el => !el.matches('[aria-disabled="true"], [disabled], [hidden], [aria-hidden="true"]') &&
        !!el.textContent?.trim() && !/^(select one|select an option|loading)[.…]*$/i.test(el.textContent.trim()))
  }

  protected get availableChoices() {
    return this.enabledOptions.map(el => el.textContent.trim())
  }

  public clickIsInFormfield(e: PointerEvent): boolean {
    const target = e.target as HTMLElement
    return (
      super.clickIsInFormfield(e) ||
      Boolean(target.closest(`ul#${this.dropdownId}`))
    )
  }

  isFilled(current: string, stored: string[]): boolean {
    return stored.some(answer => this.normalizeOption(current) === this.normalizeOption(answer))
  }

  private normalizeOption(text: string): string {
    return text.trim().replace(/\s+/g, ' ').toLowerCase()
  }

  private get hasValue(): boolean {
    const value = this.buttonElement.getAttribute('value')
    if (value !== null) return value !== ''
    return !['', 'select one', 'select an option'].includes(this.normalizeOption(this.currentValue() || ''))
  }

  // React can add aria-controls and render the options in separate updates.
  // Re-read both until the condition is met, without a fixed rendering delay.
  private waitFor<T>(read: () => T | undefined): Promise<T | undefined> {
    return new Promise(resolve => {
      const finish = (value?: T) => {
        observer.disconnect()
        clearTimeout(timer)
        resolve(value)
      }
      const check = () => {
        const value = read()
        if (value !== undefined) finish(value)
      }
      const observer = new MutationObserver(check)
      const timer = setTimeout(() => finish(), 3000)
      observer.observe(document.documentElement, {
        childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['aria-controls', 'aria-expanded', 'aria-disabled', 'aria-busy', 'disabled', 'value'],
      })
      check()
    })
  }

  private async selectOption(values: string[]) {
    const option = await this.waitFor<HTMLElement | null>(() => {
      if (!this.element.isConnected || this.hasValue || !this.dropdownIsOpen) return null
      const options = this.enabledOptions
      for (const value of values) {
        const matches = options.filter(el => this.normalizeOption(el.textContent || '') === this.normalizeOption(value))
        if (matches.length > 1) return null
        if (matches.length === 1) return matches[0]
      }
      return undefined
    })
    if (option === undefined) throw new Error('No matching Workday dropdown option became available.')
    if (!option?.isConnected || !this.element.isConnected || this.hasValue) return
    option.click()
    const selected = await this.waitFor(() => {
      if (!this.element.isConnected) return false
      if (this.isFilled(this.currentValue() || '', values)) return true
      if (this.hasValue) return false
      return undefined
    })
    if (!selected) throw new Error('Workday did not retain the selected dropdown option.')
  }

  async fill(): Promise<void> {
    await fieldFillerQueue.enqueue(async () => {
      if (!this.element.isConnected || this.buttonElement.disabled || this.hasValue) return
      await scrollBack(async () => {
        if (this.dropdownIsOpen) return
        this.openDropdown()
        try {
          // Workday renders this control's choices in a separate listbox on open.
          const ready = await this.waitFor(() => {
            if (!this.element.isConnected || this.hasValue) return false
            return this.enabledOptions.length ? true : undefined
          })
          if (!ready) return
          const answers = await this.answer()
          const values = answers.flatMap(answer => answer.answer).filter(value => typeof value === 'string') as string[]
          if (!values.length || !this.element.isConnected || this.hasValue || !this.dropdownIsOpen) return
          await this.selectOption(values)
        } finally {
          if (this.element.isConnected && this.buttonElement && !this.hasValue) this.closeDropdown()
        }
      })
    })
  }
}
