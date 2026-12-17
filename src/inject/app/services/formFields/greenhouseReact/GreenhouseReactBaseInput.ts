import { createRoot } from 'react-dom/client'
import { BaseFormInput } from '../baseFormInput'
import { getElement } from '@src/shared/utils/getElements'

export abstract class GreenhouseReactBaseInput<
  AnswerType
> extends BaseFormInput<AnswerType> {
  get labelDisplayElement(): HTMLElement {
    return this.labelElement
  }
  abstract get labelElement(): HTMLElement

  protected get availableChoices() {
    const choices = this.menuOptions.map(el => el.textContent.trim()).filter(Boolean)
    return choices.length ? choices : super.availableChoices
  }

  protected get menuOptions() {
    return Array.from(this.element.querySelectorAll<HTMLElement>('[class^="select__option"]'))
      .filter(el => !el.matches('[aria-disabled="true"], [hidden], .select__option--is-disabled'))
  }

  sectionElement(): HTMLElement {
    return getElement(
      this.element,
      `ancestor::div[@jaf-section][1]`
    )
  }

  get section(): string {
    return this.sectionElement()?.getAttribute("jaf-section") || ""
  }
  attachReactApp(app: React.ReactNode, inputContainer: HTMLElement): void {
    const rootElement = document.createElement('div')
    rootElement.classList.add('jaf-widget')
    this.labelDisplayElement.insertAdjacentElement('afterend', rootElement)
    createRoot(rootElement).render(app)
  }
}
