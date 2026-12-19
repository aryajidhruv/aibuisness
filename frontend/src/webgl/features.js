// The 7 reel cards: copy for the HUD plus the kind of mock UI that is drawn for each.
export const FEATURES = [
  { name: 'Outbound calls', tag: 'Voice agent', kind: 'transcript', desc: 'An AI agent phones every contact on your list, holds a real two-way conversation and says up front that it is an AI.' },
  { name: 'Live audio', tag: 'Voice agent', kind: 'waveform', desc: 'Every call is recorded with a transcript, so you can listen back to exactly what was said and how it landed.' },
  { name: 'Lead scoring', tag: 'LLM scoring', kind: 'gauge', desc: 'An LLM reads each transcript and returns a 0 to 100 score, a reason, a callback time and a do-not-call flag.' },
  { name: 'Workflows', tag: 'Workflows', kind: 'graph', desc: 'Drag steps onto a canvas: upload a list, call, score, filter. Runs resume where they stopped if the server restarts.' },
  { name: 'Call scripts', tag: 'Workflows', kind: 'script', desc: 'Write the opening, questions and objection replies once. Placeholders fill in each name, and the AI disclosure is always on.' },
  { name: 'Follow-ups and SMS', tag: 'Rules engine', kind: 'sms', desc: 'Hot leads get a follow-up call. Warm ones get an SMS. Cold ones are never called again, and retries stop after three.' },
  { name: 'Analytics', tag: 'Rules engine', kind: 'analytics', desc: 'Calls, interest rate, follow-ups and SMS in one view, with the not-interested list kept apart from live leads.' },
]
