const mongoose = require('mongoose');

// Audit log: one row per processed call, recording what we decided and why.
// The unique callId is what makes webhook retries and duplicates harmless.
const decisionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
    // Unique idempotency key. For automatic decisions it is the provider call id; for workflow
    // actions it is `${callId}:${nodeId}` (or `${runId}:${nodeId}:${leadId}` when there was no call).
    callId: { type: String, required: true, unique: true },
    callRef: { type: String, index: true }, // the call this decision is about (for joining to Call)
    runId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkflowRun' },
    nodeId: String,
    action: { type: String, required: true },
    leadStatus: { type: String, required: true },
    reason: { type: String, required: true },
    score: { type: Number, default: null },
    nextCallAt: { type: Date, default: null },
    doNotCall: { type: Boolean, default: false },
    incrementFollowUp: { type: Boolean, default: false },
    keepSchedule: { type: Boolean, default: false }, // leave the lead's nextCallAt untouched

    smsText: { type: String, default: null },
    smsStatus: { type: String, enum: [null, 'sending', 'sent', 'failed'], default: null },
    smsId: String,
    smsError: String,
    smsErrorCode: Number, // provider error code (e.g. Twilio 21610 = recipient opted out)
    smsDeliveryStatus: String, // latest delivery status reported by the provider's callback

    applied: { type: Boolean, default: false }, // lead + suppression list updated
  },
  { timestamps: true }
);

decisionSchema.index({ userId: 1, leadId: 1, createdAt: -1 });

module.exports = mongoose.model('Decision', decisionSchema);
