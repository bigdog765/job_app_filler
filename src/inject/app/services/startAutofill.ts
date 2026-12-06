import { contentScriptAPI } from './contentScriptApi'
import { BridgeTimeoutError } from '@src/shared/utils/crossContextCommunication/client'

let bridgeWarningShown = false

// Defer until the site's subclass constructor has initialized its field type.
// Autofill has no dependency on mounting a React widget or editor.
export function startAutofill(field: { fill(): Promise<void> }) {
  const report = (event: string) => {
    contentScriptAPI.send('reportExecutionEvent', { event }).catch(() => {})
  }
  return Promise.resolve().then(async () => {
    report('start')
    try {
      await field.fill()
      report('complete')
    } catch (error) {
      // An unavailable bridge cannot deliver diagnostics to the popup either.
      // Show one actionable message without field labels or profile values.
      if (error instanceof BridgeTimeoutError && !bridgeWarningShown) {
        bridgeWarningShown = true
        console.warn('[Job App Filler]', error.message)
      }
      report('error')
    }
  })
}
