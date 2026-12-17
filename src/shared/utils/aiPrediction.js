// Shared by the service, worker and content script. Option indexes refer only
// to this field's enabled choices, in the order offered to the model.
const normalize = text => text.trim().replace(/\s+/g, ' ').toLowerCase()
const demographic = field => /\b(disability|race|ethnicity|veteran|gender|pronouns?)\b/i.test(field.fieldName.split('?')[0])
const decline = label => /\b(decline|prefer not|do not wish)\b/i.test(label)

function predictionKind(field) {
  if (!field || typeof field.fieldName !== 'string') return null
  if (/\b(consent|agree|agreement|acknowledge|attest|certify|certification|signature|password|upload|social security|ssn|date of birth|birthdate|passport)\b/i.test(field.fieldName) ||
      /^(work experience|employment( history)?|work history|education)(\s|$)/i.test(field.section.trim())) return null
  if (/^(?:your )?(?:e-?mail|phone|address|legal name|first name|last name|full name)\b/i.test(field.fieldName.trim())) return null
  if (demographic(field) && !field.choices?.some(decline)) return null
  if (field.fieldType === 'TextInput') return 'text'
  if (['SimpleDropdown', 'MultiCheckbox', 'BooleanRadio'].includes(field.fieldType) && field.choices?.length) return 'options'
  return null
}

function predictionValue(field, guess) {
  const kind = predictionKind(field)
  if (kind === 'text' && typeof guess === 'string' && guess.trim() && guess.length <= 1200 && !guess.includes('\0')) return guess.trim()
  if (kind !== 'options' || !Array.isArray(guess) || !guess.length || new Set(guess).size !== guess.length) return
  if (field.fieldType !== 'MultiCheckbox' && guess.length !== 1) return
  const choices = field.choices
  const values = []
  for (const index of guess) {
    if (!Number.isInteger(index) || index < 0 || index >= choices.length) return
    const value = choices[index]
    const label = normalize(value)
    if (demographic(field) && !decline(label)) return
    if (!label || /^(select( one| an option)?|please select|choose one)[.…]*$/.test(label) ||
        choices.filter(c => normalize(c) === label).length !== 1) return
    values.push(value)
  }
  return field.fieldType === 'BooleanRadio' ? values[0] : values
}

module.exports = { predictionKind, predictionValue }
