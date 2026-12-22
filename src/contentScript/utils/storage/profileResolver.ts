import type { FieldPath } from '@src/shared/utils/types'

export type ProfileValue = string | boolean | string[] | null
export type ProfileEntry = {
  id: string
  labels: string[]
  value: ProfileValue
  sections?: string[]
  fieldTypes?: string[]
  enabled?: boolean
}
export type Profile = { entries: ProfileEntry[]; errors: string[] }
export type Resolution =
  | { status: 'matched'; entryId: string; value: ProfileValue; matchType: 'exact' | 'semantic' | 'ai' }
  | { status: 'matched'; entryId?: never; value: string | string[]; matchType: 'ai-guess' }
  | { status: 'unmatched'; reason: 'invalid-profile' | 'invalid-field' | 'unsupported' | 'ambiguous' | 'no-match' | 'ai-disabled' | 'ai-unavailable' | 'ai-uncertain' | 'ai-invalid-response' }

const fieldTypes = ['TextInput', 'SimpleDropdown', 'MultiCheckbox', 'BooleanRadio', 'SingleCheckbox', 'Year', 'MonthYear']
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 &&
  value.every(item => typeof item === 'string' && item.trim().length > 0)
const populated = (value: ProfileValue) => value !== null &&
  (typeof value === 'boolean' || (typeof value === 'string' ? !!value.trim() : value.length > 0 && value.every(v => !!v.trim())))

export function validateProfile(data: unknown, loadError?: string): Profile {
  if (loadError) return { entries: [], errors: [loadError] }
  if (!data || typeof data !== 'object' || !Array.isArray((data as any).entries)) {
    return { entries: [], errors: ['Profile must contain an entries array.'] }
  }
  const errors: string[] = []
  const ids = new Set<string>()
  const entries: ProfileEntry[] = []
  ;(data as any).entries.forEach((entry: any, index: number) => {
    const error = (message: string) => errors.push(`Entry ${index + 1}: ${message}`)
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { error('must be an object.'); return }
    if (typeof entry.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(entry.id) || ids.has(entry.id)) {
      error('id must be a unique nonempty identifier (letters, digits, dots, underscores or hyphens).')
    } else ids.add(entry.id)
    if (!strings(entry.labels)) error('labels must be a nonempty list of nonempty strings.')
    if (entry.sections !== undefined && (!Array.isArray(entry.sections) || !entry.sections.length || !entry.sections.every(s => typeof s === 'string'))) error('sections must be a nonempty list of strings (empty string means no section).')
    if (entry.fieldTypes !== undefined && !strings(entry.fieldTypes)) error('fieldTypes must be a nonempty list of type names.')
    if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') error('enabled must be a boolean.')
    if (!(entry.value === null || typeof entry.value === 'string' || typeof entry.value === 'boolean' ||
      (Array.isArray(entry.value) && entry.value.every(v => typeof v === 'string')))) error('value must be a string, boolean, string array, or null.')
    entries.push(entry)
  })
  // Reject the entire malformed document instead of silently using a partial profile.
  return { entries: errors.length ? [] : entries.filter(e => e.enabled !== false && populated(e.value)), errors }
}

export function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\*✱✳]/g, '')
    .replace(/\((required|optional)\)/g, '').trim().replace(/[:?]+$/g, '').replace(/\s+/g, ' ').trim()
}

// Deliberately bounded aliases: no substring/fuzzy matching of personal questions.
const meanings = [
  ['first name', 'given name', 'legal first name'],
  ['last name', 'family name', 'surname', 'legal last name'],
  ['email', 'email address'], ['phone', 'phone number', 'telephone number'],
  ['postal code', 'zip code', 'zip/postal code'],
  ['company', 'employer', 'company name', 'employer name', 'name of employer'],
  ['job title', 'role title', 'position title'],
  ['school', 'school name', 'university', 'university name'],
]
const meaning = (label: string) => meanings.findIndex(group => group.includes(normalize(label)))

// Only substitute a trailing employer in contractor questions. Keep the full
// question prefix so changes to the subject or time frame cannot match.
function contractorTemplate(label: string): string | undefined {
  const match = /^(.*\bindependent contractor (?:to|for|with) )([a-z0-9][a-z0-9&.'’-]*(?: [a-z0-9&.'’-]+){0,7})$/.exec(label)
  if (!match || /\b(or|if|not|never|except|within|during|since|before|after|but|who|without)\b/.test(match[2])) return
  return match[1] + '{company}'
}

function sectionKey(section: string): string {
  return normalize(section).replace(/^(employment history|employment|work history)(?=\s|$)/, 'work experience')
    .replace(/^education history(?=\s|$)/, 'education')
}

export function adaptValue(value: ProfileValue, type: string): ProfileValue | undefined {
  switch (type) {
    case 'TextInput': case 'BooleanRadio': return typeof value === 'string' && value.trim() ? value : undefined
    case 'SingleCheckbox': return typeof value === 'boolean' ? value : undefined
    case 'SimpleDropdown': case 'MultiCheckbox': return typeof value === 'string' && value.trim() ? [value] : strings(value) ? [...value] : undefined
    case 'Year': return typeof value === 'string' && /^\d{4}$/.test(value) ? value : undefined
    case 'MonthYear': return Array.isArray(value) && value.length === 2 && /^(0?[1-9]|1[0-2])$/.test(value[0]) && /^\d{4}$/.test(value[1]) ? [...value] : undefined
    default: return undefined
  }
}

export function eligibleEntries(profile: Profile, path: FieldPath): ProfileEntry[] {
  if (profile.errors.length || !path) return []
  const section = sectionKey(path.section)
  const repeated = /^(work experience|education)(\s|$)/.test(section)
  return profile.entries.filter(entry =>
    entry.enabled !== false && populated(entry.value) &&
    (!entry.fieldTypes || entry.fieldTypes.includes(path.fieldType)) &&
    (entry.sections ? entry.sections.some(s => sectionKey(s) === section) : !repeated) &&
    // Date pairs must be explicitly scoped to avoid treating them as dropdown choices.
    (!Array.isArray(entry.value) || path.fieldType !== 'MonthYear' || entry.fieldTypes?.includes('MonthYear')) &&
    adaptValue(entry.value, path.fieldType) !== undefined && compatibleChoices(entry.value, path))
}

function compatibleChoices(value: ProfileValue, path: FieldPath): boolean {
  if (!path.choices?.length || !['SimpleDropdown', 'MultiCheckbox', 'BooleanRadio'].includes(path.fieldType)) return true
  const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
  const matches = (v: string) => path.choices.filter(c => normalize(c) === normalize(v)).length === 1
  return path.fieldType === 'MultiCheckbox' ? values.every(matches) : values.some(matches)
}

export function resolveProfile(profile: Profile, path: FieldPath): Resolution {
  const none = (reason: Extract<Resolution, { status: 'unmatched' }>['reason']): Resolution => ({ status: 'unmatched', reason })
  if (profile.errors.length) return none('invalid-profile')
  if (!path || typeof path.fieldName !== 'string' || !path.fieldName.trim() || path.fieldName.length > 2000 || typeof path.section !== 'string' || path.section.length > 300 || typeof path.fieldType !== 'string' ||
    (path.choices !== undefined && (!strings(path.choices) || path.choices.length > 200 || path.choices.some(c => c.length > 500)))) return none('invalid-field')
  const label = normalize(path.fieldName)
  if (!fieldTypes.includes(path.fieldType) || /\b(consent|agree|acknowledge|attest|certify|signature|password|upload)\b/.test(label)) return none('unsupported')
  const candidates = eligibleEntries(profile, path)
  const exact = candidates.filter(entry => entry.labels.some(l => normalize(l) === label))
  // These nouns can describe a fact or a request for assent. Only allow
  // explicitly saved factual questions, never AI fallback for either noun.
  if (/\b(agreement|certification)\b/.test(label)) {
    const factual = /^(do you (currently )?hold\b|are you (currently )?subject to\b)/.test(label)
    if (!factual || !exact.length || /\b(accept|sign|confirm|authorize|declare)\b/.test(label)) return none('unsupported')
  }
  const semantic = meaning(label)
  const template = contractorTemplate(label)
  const matches = exact.length ? exact : candidates.filter(entry => entry.labels.some(l =>
    (semantic >= 0 && meaning(l) === semantic) || (template && normalize(l) === template)))
  if (!matches.length) return none('no-match')
  if (matches.length !== 1) return none('ambiguous')
  return { status: 'matched', entryId: matches[0].id, value: adaptValue(matches[0].value, path.fieldType), matchType: exact.length ? 'exact' : 'semantic' }
}
