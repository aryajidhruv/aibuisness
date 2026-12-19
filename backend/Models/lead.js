const mongoose = require('mongoose');

const LEAD_STATUSES = ['new', 'contacted', 'follow_up', 'sms_sent', 'unreachable', 'not_interested'];
const CALL_STATES = ['queued', 'in-progress', 'ended', 'failed'];

const leadSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phone: { type: String, required: true, match: /^\+[1-9]\d{6,14}$/ }, // E.164
    timezone: { type: String, required: true },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    score: { type: Number, min: 0, max: 100, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    followUpCount: { type: Number, default: 0, min: 0 },
    nextCallAt: { type: Date, default: null },

    // Script/prompt used for this lead's calls (follow-ups reuse it)
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign' },

    // Which CSV import this lead last appeared in
    uploadId: { type: String },
    uploadedAt: { type: Date },

    // Provider-side state of the most recent call
    lastCallId: { type: String },
    lastCallStatus: { type: String, enum: [...CALL_STATES, null], default: null },
    lastCalledAt: { type: Date, default: null },
    // Set when a workflow run placed the call: its result is only recorded and the graph decides what happens.
    // Null for campaign and scheduled follow-up calls, where the rules engine decides automatically.
    lastCallRunId: { type: mongoose.Schema.Types.ObjectId, default: null },
    lastProcessedCallId: { type: String }, // idempotency guard for applying call decisions
  },
  { timestamps: true }
);

// One lead per phone number per user - this is what makes CSV re-uploads idempotent
leadSchema.index({ userId: 1, phone: 1 }, { unique: true });
leadSchema.index({ userId: 1, uploadedAt: -1 });
leadSchema.index({ lastCallId: 1 }, { sparse: true });
// Scheduler query: "who is due for a call?"
leadSchema.index({ status: 1, nextCallAt: 1 });

module.exports = mongoose.model('Lead', leadSchema);
module.exports.LEAD_STATUSES = LEAD_STATUSES;
