import { ResponseBody } from '../types'
import { v4 as uuid4 } from 'uuid'

export class BridgeTimeoutError extends Error {
  constructor(timeout: number) {
    super(`Extension bridge did not respond within ${timeout} ms. Reload the extension and refresh this page.`)
    this.name = 'BridgeTimeoutError'
  }
}

export class Client {
  constructor(public url: string) {}

  public send<ResponseData = any>(
    methodName: string,
    data?: any,
    timeout: number = 5000
  ): Promise<ResponseBody<ResponseData>> {
    const requestId = uuid4()
    return new Promise<ResponseBody<ResponseData>>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer)
        document.removeEventListener(requestId, eventHandler)
      }
      const eventHandler = (event: CustomEvent) => {
        cleanup()
        resolve(event.detail)
      }
      // Install the timer before dispatch: a response can arrive synchronously.
      const timer = setTimeout(() => {
        cleanup()
        reject(new BridgeTimeoutError(timeout))
      }, timeout)
      document.addEventListener(requestId, eventHandler)

      try {
        document.dispatchEvent(new CustomEvent(this.url, {
          detail: { requestId, methodName, data },
        }))
      } catch (error) {
        cleanup()
        reject(error)
      }
    })
  }
}
