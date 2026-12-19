// Shape helpers for the call script (the server is the authority on what is valid)
export const emptyScript = () => ({
  business: { company: '', offer: '', agentName: '', language: 'English', tone: 'friendly' },
  opening: { greeting: '', aiDisclosure: 'I am an AI assistant.' },
  pitch: '',
  questions: [''],
  objections: [{ objection: '', response: '' }],
  closing: { interested: '', notInterested: '' },
  rules: { maxCallMinutes: 5, extra: '' },
})

// Fill gaps so the editor never meets a missing field (older or partial scripts)
export function withDefaults(raw) {
  const d = emptyScript()
  if (!raw || typeof raw !== 'object' || !raw.business) return d
  const questions = Array.isArray(raw.questions) && raw.questions.length ? raw.questions : ['']
  const objections = Array.isArray(raw.objections) && raw.objections.length ? raw.objections : [{ objection: '', response: '' }]
  return {
    business: { ...d.business, ...raw.business },
    opening: { ...d.opening, ...raw.opening },
    pitch: raw.pitch ?? '',
    questions,
    objections: objections.map((o) => ({ objection: o?.objection ?? '', response: o?.response ?? '' })),
    closing: { ...d.closing, ...raw.closing },
    rules: { ...d.rules, ...raw.rules },
  }
}

export const PLACEHOLDERS = ['name', 'firstName', 'company', 'agentName']

// Fill known placeholders with sample values; return [{ text, unknown }] pieces so unknown ones can be shown in red
export function previewPieces(str, vars) {
  const out = []
  let last = 0
  for (const m of String(str || '').matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
    if (m.index > last) out.push({ text: str.slice(last, m.index) })
    const known = PLACEHOLDERS.includes(m[1])
    out.push(known && vars[m[1]] ? { text: vars[m[1]] } : { text: m[0], unknown: !known })
    last = m.index + m[0].length
  }
  if (last < str.length) out.push({ text: str.slice(last) })
  return out
}
