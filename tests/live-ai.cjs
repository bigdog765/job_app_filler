// Opt-in paid API smoke check. Sends question metadata only, never answer values.
require('dotenv').config()
const fs = require('node:fs')
const loadTs = require('./helpers/loadTs.cjs')
const { validateProfile, resolveProfile, eligibleEntries } = loadTs('src/contentScript/utils/storage/profileResolver.ts')
const { matchProfile } = require('../server/matcher.cjs')
async function main() {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is missing')
  const profile = validateProfile(JSON.parse(fs.readFileSync('profile.local.json', 'utf8').replace(/^\uFEFF/, '')))
  if (profile.errors.length) throw new Error('Invalid profile')
  const field = { fieldName: 'Do you now, or will you in the future, require sponsorship (e.g., H-1B / H4 or F-1 OPT visa status) to work legally for Credit Acceptance in the United States?*', section: '', fieldType: 'SimpleDropdown' }
  const candidates = eligibleEntries(profile, field).map(({ id, labels, sections }) => ({ id, labels, ...(sections ? { sections } : {}) }))
  console.log('Local lookup:', resolveProfile(profile, field).status)
  const result = await matchProfile({ field, candidates }, { apiKey: process.env.OPENAI_API_KEY })
  console.log('Live sponsorship match entry ID:', result.entryId)
  if (!result.entryId) throw new Error('Sponsorship match was uncertain')
}
main().catch(error => { console.error('AI smoke check failed:', ['OPENAI_API_KEY is missing', 'Invalid profile', 'provider-unavailable', 'invalid-response', 'Sponsorship match was uncertain'].includes(error.message) ? error.message : 'connection or timeout'); process.exitCode = 1 })
