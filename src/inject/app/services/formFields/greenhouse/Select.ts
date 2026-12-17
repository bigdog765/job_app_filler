import { AnswerValueBackupStrings } from '../../../MoreInfoPopup/AnswerDisplay/AnswerValueDisplay/AnswerValueBackupStrings'
import fieldFillerQueue from '@src/shared/utils/fieldFillerQueue'
import { getElement } from '@src/shared/utils/getElements'
import { GreenhouseBaseInput } from './GreenhouseBaseInput'
import { xpaths } from './xpaths'
import { answerValueInitList } from '../../../hooks/answerValueInit'
import { EditableAnswer } from '../../../hooks/useEditableAnswerState'

export class Select extends GreenhouseBaseInput<any> {
  static XPATH: string = xpaths.BASIC_SELECT
  fieldType = 'SimpleDropdown'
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

  public get fieldSnapshot() {
    return {
      path: this.path,
      answer: [this.currentValue()],
    }
  }


  get selectElement(): HTMLSelectElement {
    return getElement(this.element, './/select') as HTMLSelectElement
  }

  inputElement(): HTMLInputElement {
    return this.selectElement as unknown as HTMLInputElement
  }
  listenForChanges(): void {
    this.selectElement.addEventListener("change", () => {
      this.triggerReactUpdate()
    })
  }
  get selectedAnswerElement(): HTMLOptionElement {
    return this.selectElement.selectedOptions[0]
  }
  currentValue(): string {
    return this.selectElement.selectedOptions[0]?.innerText || ''
  }
  async fill(): Promise<void> {
    const answers = await this.answer()
    await fieldFillerQueue.enqueue(async () => {
      if (!this.element.isConnected || this.hasExistingValue || this.selectElement.disabled) return
      if (this.selectElement.multiple) {
        const values = answers.flatMap(answer => answer.answer)
        if (!values.length) return
        const enabled = Array.from(this.selectElement.options).filter(o => o.value && !o.matches(':disabled, [aria-disabled="true"]'))
        const matches = values.map(value => enabled.filter(o => o.textContent.trim().toLowerCase() === value.trim().toLowerCase()))
        if (matches.some(options => options.length !== 1)) return
        for (const [option] of matches) option.selected = true
        this.selectElement.dispatchEvent(new Event('input', { bubbles: true }))
        this.selectElement.dispatchEvent(new Event('change', { bubbles: true }))
        return
      }
      for (const answer of answers) {
        for (const value of [answer.answer].flat()) {
          const options = Array.from(this.selectElement.options).filter(o => !o.matches(':disabled, [aria-disabled="true"]') && o.value && o.textContent.trim().toLowerCase() === String(value).trim().toLowerCase())
          if (options.length > 1) return
          if (options.length === 1) {
            this.selectElement.selectedIndex = options[0].index
            this.selectElement.dispatchEvent(new Event('input', { bubbles: true }))
            this.selectElement.dispatchEvent(new Event('change', { bubbles: true }))
            return
          }
        }
      }
    })
  }
}
