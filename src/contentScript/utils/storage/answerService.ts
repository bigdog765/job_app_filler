import localProfile from 'local-profile'
import type { Answer, FieldPath } from '@src/shared/utils/types'
import { validateProfile } from './profileResolver'
import { createAnswerResolver } from './aiFallback'
import { logEvent } from '../../executionLog'

const profile = validateProfile(localProfile.data, localProfile.error)
logEvent(profile.errors.length ? `Profile rejected: ${profile.errors.length} validation error(s). See profile status.` : `Profile loaded: ${profile.entries.length} populated entries.`, profile.errors.length ? 'error' : 'info')
export const profileStatus = () => ({ ready: profile.errors.length === 0, entryCount: profile.entries.length, errors: [...profile.errors] })
export const resolveAnswer = createAnswerResolver(profile, data => {
  logEvent('Local lookup had no match; requesting AI fallback.')
  return chrome.runtime.sendMessage({ type: 'AI_MATCH', data })
})
// Website metadata helps explain mismatches. Never serialize profile values or
// the whole request (which could contain unrelated data from the page).
const diagnosticText = (value: unknown) => JSON.stringify(typeof value === 'string' ? value.slice(0, 160) : '')
export async function getAnswers(path: FieldPath): Promise<Answer[]> {
  const result = await resolveAnswer(path)
  const context = `Field=${diagnosticText(path?.fieldName)}, section=${diagnosticText(path?.section)}, type=${diagnosticText(path?.fieldType)}.`
  if (result.status === 'matched' && result.matchType === 'ai-guess') {
    const label = [path.section, path.fieldName].filter(Boolean).join(' · ').slice(0, 200)
    logEvent(`AI best guess — review this field. ${context}`, 'warn', label)
    return [{ answer: result.value, path: { ...path }, matchType: 'AI best guess' }]
  }
  logEvent(`${result.status === 'matched' ? `Answer lookup: ${result.matchType} profile match (${result.entryId}).` : `Answer lookup skipped: ${result.reason}.`} ${context}`, result.status === 'matched' ? 'info' : 'warn')
  return result.status === 'matched' ? [{
    answer: result.value, path: { ...path }, profileEntryId: result.entryId,
    matchType: `Profile: ${result.matchType}`,
  }] : []
}
