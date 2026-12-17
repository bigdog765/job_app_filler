import { predictionKind, predictionValue } from '@src/shared/utils/aiPrediction'
import type { FieldPath } from '@src/shared/utils/types'
type Result = { status: 'ok'; entryId: string | null; guess?: string | number[] } | { status: 'unavailable' | 'disabled' }
type Request = { revision: string; field: FieldPath; candidates: { id: string; labels: string[]; sections?: string[] }[] }

export function createProfileMatcher(token: string, fetchImpl = fetch, now = Date.now) {
  const cache = new Map<string, { until: number; result: Result }>()
  const pending = new Map<string, Promise<Result>>()
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const url = 'http://127.0.0.1:43127'
  let cooldown = 0
  let status = 'Waiting for an unmatched question.'
  async function health() {
    const response = await fetchImpl(`${url}/health`, { headers, signal: AbortSignal.timeout(2000) })
    if (!response.ok) throw new Error('unavailable')
    const data = await response.json()
    if (typeof data.version !== 'string') throw new Error('unavailable')
    if (!data.ready) throw new Error('missing-key')
    return data
  }
  return {
    clear() { cache.clear(); cooldown = 0 },
    async status() {
      try {
        const data = await health()
        const oldMatcher = data.version.includes(':profile-match-v1:')
        return { ready: true, model: data.model, message: oldMatcher
          ? 'Best guesses need the updated service. Stop and rerun npm start.' : status }
      }
      catch (error) {
        return { ready: false, message: error.message === 'missing-key'
          ? 'Add OPENAI_API_KEY to .env, then stop and rerun npm start.'
          : 'AI service unavailable. Run npm start and keep the terminal open.' }
      }
    },
    async match(data: Request): Promise<Result> {
      if (!data || typeof data.revision !== 'string' || !/^[a-f0-9]{64}$/.test(data.revision) || !Array.isArray(data.candidates) ||
          (!data.candidates.length && !predictionKind(data.field))) return { status: 'unavailable' }
      if (now() < cooldown) return { status: 'unavailable' }
      const requestKey = JSON.stringify(data)
      if (requestKey.length > 256000) return { status: 'unavailable' }
      if (pending.has(requestKey)) return pending.get(requestKey)
      if (pending.size >= 4) return { status: 'unavailable' }
      const work = (async (): Promise<Result> => {
        try {
          const config = await health()
          const key = config.version + requestKey
          const cached = cache.get(key)
          if (cached && cached.until > now()) return cached.result
          status = 'Matching an unmatched field'
          const response = await fetchImpl(`${url}/match`, { method: 'POST', headers,
            signal: AbortSignal.timeout(15000), body: JSON.stringify({ field: data.field, candidates: data.candidates }) })
          if (!response.ok) throw new Error('unavailable')
          const result = await response.json()
          const guessed = result?.guess !== undefined
          if (!result || Object.keys(result).length !== (guessed ? 2 : 1) || !Object.prototype.hasOwnProperty.call(result, 'entryId') ||
            (guessed && (result.entryId !== null || predictionValue(data.field, result.guess) === undefined)) ||
            (result.entryId !== null && !data.candidates.some(c => c.id === result.entryId))) throw new Error('invalid-response')
          const answer: Result = { status: 'ok', entryId: result.entryId, ...(guessed ? { guess: result.guess } : {}) }
          if (cache.size >= 200) cache.delete(cache.keys().next().value)
          cache.set(key, { until: now() + 600000, result: answer })
          status = guessed ? 'Review the latest AI guess on the form.' :
            result.entryId === null ? 'No usable answer. Field left unchanged.' : 'Selected a profile entry.'
          return answer
        } catch {
          cooldown = now() + 10000
          status = 'Last match failed; field left unchanged'
          return { status: 'unavailable' }
        }
      })()
      pending.set(requestKey, work)
      try { return await work } finally { pending.delete(requestKey) }
    },
  }
}
