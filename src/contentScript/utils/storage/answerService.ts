import localProfile from 'local-profile'
import type { Answer, FieldPath } from '@src/shared/utils/types'
import { validateProfile, resolveProfile } from './profileResolver'
import { logEvent } from '../../executionLog'

const profile = validateProfile(localProfile.data, localProfile.error)
logEvent(profile.errors.length ? `Profile rejected: ${profile.errors.length} validation error(s). See profile status.` : `Profile loaded: ${profile.entries.length} populated entries.`, profile.errors.length ? 'error' : 'info')
export const profileStatus = () => ({ ready: profile.errors.length === 0, entryCount: profile.entries.length, errors: [...profile.errors] })
export const resolveAnswer = (path: FieldPath) => resolveProfile(profile, path)
// Website metadata helps explain mismatches. Never serialize profile values or
// the whole request (which could contain unrelated data from the page).
const diagnosticText = (value: unknown) => JSON.stringify(typeof value === 'string' ? value.slice(0, 160) : '')
export function getAnswers(path: FieldPath): Answer[] {
  const result = resolveAnswer(path)
  const context = `Field=${diagnosticText(path?.fieldName)}, section=${diagnosticText(path?.section)}, type=${diagnosticText(path?.fieldType)}.`
  logEvent(`${result.status === 'matched' ? `Answer lookup: ${result.matchType} profile match.` : `Answer lookup skipped: ${result.reason}.`} ${context}`, result.status === 'matched' ? 'info' : 'warn')
  return result.status === 'matched' ? [{
    answer: result.value, path: { ...path }, profileEntryId: result.entryId,
    matchType: `Profile: ${result.matchType}`,
  }] : []
}
