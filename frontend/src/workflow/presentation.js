// How each node type looks and what its settings form contains.
// Facts about a node (its outputs, whether it is runnable) come from the backend catalog, not from here.

export const CATEGORY_STYLE = {
  trigger: { color: '#2563eb', tint: 'rgba(37,99,235,0.15)', text: '#60a5fa', tag: '⚡ Trigger', title: 'TRIGGERS' },
  ai: { color: '#a855f7', tint: 'rgba(168,85,247,0.15)', text: '#c084fc', tag: '⭐ AI', title: 'AI NODES' },
  filter: { color: '#ea580c', tint: 'rgba(234,88,12,0.15)', text: '#fb923c', tag: '❓ Filter', title: 'FILTERS' },
  action: { color: '#10b981', tint: 'rgba(16,185,129,0.15)', text: '#34d399', tag: '⚙️ Action', title: 'ACTIONS' },
}
export const CATEGORY_ORDER = ['trigger', 'ai', 'filter', 'action']

export const ICONS = {
  upload_list: '📁', voice_call: '📞', send_sms: '💬', schedule_follow_up: '🗓️', not_interested: '🚫',
  score_lead: '⭐', score_filter: '📊', interested_filter: '🔥', if_else: '❓',
  schedule_trigger: '⏰', webhook_trigger: '🔗', enrich_lead: '🔍', classify_lead: '🏷️', personalize_message: '✍️',
  tag_filter: '🏷️', split_segment: '✂️', push_crm: '📋', slack_alert: '🔔', webhook_action: '🌐',
}

// Human labels for output handles drawn on the node
export const HANDLE_LABEL = { interested: 'interested', not_interested: 'not interested', yes: 'yes', no: 'no', high: 'high ≥60', mid: 'mid 31-59', low: 'low ≤30', unscored: 'no score', out: '' }
export const HANDLE_COLOR = { interested: '#10b981', not_interested: '#ef4444', yes: '#10b981', no: '#ef4444', high: '#10b981', mid: '#f59e0b', low: '#ef4444', unscored: '#64748b' }

const SCENARIOS = ['auto', 'hot_lead', 'interested_callback', 'lukewarm', 'not_interested', 'do_not_call', 'no_answer', 'busy', 'voicemail']

// field types: text | textarea | select | number | checkbox
export const FORMS = {
  voice_call: [
    { key: 'firstMessage', label: 'First message (optional)', type: 'text', placeholder: 'Leave empty to use the opening line from the Script tab', hint: 'Tell people up front that they are speaking with an AI.' },
    { key: 'script', label: 'Script for this node (optional)', type: 'textarea', placeholder: 'Leave empty to use the Script tab on the left.', hint: 'Overrides the workflow script, for this Voice Call only.' },
    { key: 'language', label: 'Language', type: 'select', options: ['Hindi', 'English', 'Hinglish'] },
    { key: 'scenario', label: 'Simulated outcome (mock calls only)', type: 'select', options: SCENARIOS, hint: '"auto" gives each lead a different realistic outcome.' },
  ],
  send_sms: [
    { key: 'template', label: 'Message', type: 'textarea', placeholder: 'Leave empty for the default text. Use {{firstName}}.', hint: '"Reply STOP to opt out." is added automatically if missing.' },
    { key: 'stopCalling', label: 'Stop calling this lead after the SMS', type: 'checkbox' },
  ],
  score_filter: [
    { key: 'highMin', label: 'High: score at least', type: 'number', min: 2, max: 100 },
    { key: 'midMin', label: 'Mid: score at least', type: 'number', min: 1, max: 99, hint: 'Below this goes to "low". Anyone who asked not to be called always goes to "low".' },
  ],
  interested_filter: [
    { key: 'minScore', label: 'Interested: score at least', type: 'number', min: 1, max: 100, hint: 'Anyone who asked not to be called is never counted as interested.' },
  ],
  if_else: [
    { key: 'condition', label: 'Condition', type: 'select', options: [{ value: 'connected', label: 'Call connected' }, { value: 'score', label: 'Score is at least…' }] },
    { key: 'minScore', label: 'Minimum score', type: 'number', min: 0, max: 100, showIf: (c) => c.condition === 'score' },
  ],
}
