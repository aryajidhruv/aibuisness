const { z } = require('zod');
const { SCENARIO_NAMES } = require('../providers/mockCallProvider');

/**
 * The single source of truth for what a workflow node is. The editor palette is built from this
 * (GET /api/workflows/catalog) and the compiler validates against it, so they can never disagree.
 *
 *   status:   'ready' nodes run; 'soon' nodes are shown in the palette but refused by the compiler
 *   outputs:  named output handles (edges leave from one of these)
 *   requires: node types that must appear upstream (they produce the call results this node reads)
 */
const text = (max) => z.string().max(max).optional();

const NODE_TYPES = {
  // ---- Triggers ----
  upload_list: {
    label: 'Upload List', category: 'trigger', status: 'ready', inputs: 0, outputs: ['out'],
    description: 'Starts the workflow with the leads from an uploaded CSV (or your latest upload).',
    config: z.object({ uploadId: z.string().max(64).optional(), fileName: z.string().max(200).optional() }),
  },
  // ---- Actions ----
  voice_call: {
    label: 'Voice Call', category: 'action', status: 'ready', inputs: 1, outputs: ['out'],
    description: 'AI agent calls every lead and waits for the result.',
    config: z.object({
      firstMessage: text(1000),
      script: text(4000),
      language: z.enum(['Hindi', 'English', 'Hinglish']).default('Hindi'),
      scenario: z.enum(['auto', ...SCENARIO_NAMES]).default('auto'), // simulated provider only
    }),
  },
  send_sms: {
    label: 'Send SMS', category: 'action', status: 'ready', inputs: 1, outputs: ['out'],
    description: 'Texts each lead. By default this also stops further calls to them.',
    config: z.object({ template: text(320), stopCalling: z.boolean().default(true) }),
  },
  schedule_follow_up: {
    label: 'Schedule Follow-up', category: 'action', status: 'ready', inputs: 1, outputs: ['out'], requires: ['voice_call'],
    description: "Books the next call: the customer's requested time, else +2 days (score 80+) or +3 days. Retries no-answers tomorrow, then gives up after 3 attempts.",
    config: z.object({}),
  },
  not_interested: {
    label: 'Move to Not Interested', category: 'action', status: 'ready', inputs: 1, outputs: [],
    description: 'Adds the lead to the do-not-call list. They are never called again.',
    config: z.object({}),
  },
  // ---- AI ----
  score_lead: {
    label: 'Score Lead', category: 'ai', status: 'ready', inputs: 1, outputs: ['out', 'unscored'], requires: ['voice_call'],
    description: 'Passes leads whose call produced a valid 0-100 score. Leads with no usable score go to "unscored".',
    config: z.object({}),
  },
  // ---- Filters ----
  score_filter: {
    label: 'Score Filter', category: 'filter', status: 'ready', inputs: 1, outputs: ['high', 'mid', 'low'], requires: ['score_lead'],
    description: 'Splits leads by score. Anyone who asked not to be called goes to "low" whatever their score.',
    config: z.object({ highMin: z.number().int().min(2).max(100).default(60), midMin: z.number().int().min(1).max(99).default(31) })
      .refine((c) => c.highMin > c.midMin, { message: 'High threshold must be above the mid threshold' }),
  },
  interested_filter: {
    label: 'Interested', category: 'filter', status: 'ready', inputs: 1, outputs: ['interested', 'not_interested'], requires: ['score_lead'],
    description: 'Passes leads who sounded interested (score at least the minimum). Everyone else, including anyone who asked not to be called, goes to "not interested".',
    config: z.object({ minScore: z.number().int().min(1).max(100).default(60) }),
  },
  if_else: {
    label: 'If / Else', category: 'filter', status: 'ready', inputs: 1, outputs: ['yes', 'no'], requires: ['voice_call'],
    description: 'Routes leads on a call result: did the call connect, or did the score reach a minimum.',
    config: z.object({ condition: z.enum(['connected', 'score']).default('connected'), minScore: z.number().int().min(0).max(100).default(60) }),
  },
};

// Shown in the palette so the roadmap is visible, but not runnable yet
const SOON = {
  schedule_trigger: ['Schedule', 'trigger'], webhook_trigger: ['Webhook', 'trigger'],
  enrich_lead: ['Enrich Lead', 'ai'], classify_lead: ['Classify Lead', 'ai'], personalize_message: ['Personalize Message', 'ai'],
  tag_filter: ['Tag Filter', 'filter'], split_segment: ['Split Segment', 'filter'],
  push_crm: ['Push to CRM', 'action'], slack_alert: ['Slack Alert', 'action'], webhook_action: ['Webhook', 'action'],
};
for (const [type, [label, category]] of Object.entries(SOON)) {
  NODE_TYPES[type] = {
    label, category, status: 'soon', inputs: category === 'trigger' ? 0 : 1, outputs: category === 'action' ? [] : ['out'],
    description: 'Coming soon.', config: z.object({}),
  };
}

// Plain-JSON view for the API (zod schemas are not serialisable)
function publicCatalog() {
  return Object.entries(NODE_TYPES).map(([type, d]) => ({
    type, label: d.label, category: d.category, status: d.status, inputs: d.inputs, outputs: d.outputs,
    description: d.description, requires: d.requires || [],
    defaultConfig: d.status === 'ready' && d.config.safeParse({}).success ? d.config.parse({}) : {},
  }));
}

module.exports = { NODE_TYPES, publicCatalog };
