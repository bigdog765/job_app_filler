import { Client } from '@src/shared/utils/crossContextCommunication/client'

// Module scripts have no document.currentScript. The injecting script remains
// in the DOM until its load event, after this module has captured the channel.
const channel = document.querySelector('script[data-job-app-filler-channel]')
  ?.getAttribute('data-job-app-filler-channel')

// Keep compatibility with content scripts loaded before channel handoff existed.
export const contentScriptAPI = new Client(channel || process.env.CONTENT_SCRIPT_URL)
