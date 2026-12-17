import type { FieldPath } from '@src/shared/utils/types'
import { predictionKind, predictionValue } from '@src/shared/utils/aiPrediction'
import { adaptValue, eligibleEntries, Profile, Resolution, resolveProfile } from './profileResolver'

// Only IDs and question metadata cross the AI boundary. Never send answer values.
export function createAnswerResolver(profile: Profile, request: (data: unknown) => Promise<any>) {
  let revision: Promise<string>
  return async (path: FieldPath): Promise<Resolution> => {
    const local = resolveProfile(profile, path)
    if (local.status === 'matched' || local.reason !== 'no-match') return local
    const candidates = eligibleEntries(profile, path)
    if (!candidates.length && !predictionKind(path)) return local
    try {
      revision ||= crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(profile.entries)))
        .then(hash => Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''))
      const result = await request({
        revision: await revision,
        field: { fieldName: path.fieldName, section: path.section, fieldType: path.fieldType, ...(path.choices ? { choices: path.choices } : {}) },
        candidates: candidates.map(({ id, labels, sections }) => ({ id, labels, ...(sections ? { sections } : {}) })),
      })
      if (result?.status === 'disabled') return { status: 'unmatched', reason: 'ai-disabled' }
      if (result?.status === 'unavailable') return { status: 'unmatched', reason: 'ai-unavailable' }
      if (result?.status !== 'ok') return { status: 'unmatched', reason: 'ai-invalid-response' }
      if (result.guess !== undefined) {
        const value = predictionValue(path, result.guess)
        if (result.entryId !== null || value === undefined) return { status: 'unmatched', reason: 'ai-invalid-response' }
        return { status: 'matched', value, matchType: 'ai-guess' }
      }
      if (result.entryId === null) return { status: 'unmatched', reason: 'ai-uncertain' }
      const entry = candidates.find(e => e.id === result.entryId)
      if (!entry) return { status: 'unmatched', reason: 'ai-invalid-response' }
      return { status: 'matched', entryId: entry.id, value: adaptValue(entry.value, path.fieldType), matchType: 'ai' }
    } catch {
      return { status: 'unmatched', reason: 'ai-unavailable' }
    }
  }
}
