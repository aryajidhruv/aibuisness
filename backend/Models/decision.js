const mongoose = require('mongoose');

// Audit log: one row per processed call, recording what we decided and why.
// The unique callId is what makes webhook retries and duplicates harmless.
const decisionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
    callId: { type: String, required: true, unique: true },
    action: { type: String, required: true },
    leadStatus: { type: String, required: true },
    reason: { type: String, required: true },
    score: { type: Number, default: null },
    nextCallAt: { type: Date, default: null },
    doNotCall: { type: Boolean, default: false },
    incrementFollowUp: { type: Boolean, default: false },

    smsText: { type: String, default: null },
    smsStatus: { type: String, enum: [null, 'sending', 'sent', 'failed'], default: null },
    smsId: String,
    smsError: String,

    applied: { type: Boolean, default: false }, // lead + suppression list updated
  },
  { timestamps: true }
);

decisionSchema.index({ userId: 1, leadId: 1, createdAt: -1 });

module.exports = mongoose.model('Decision', decisionSchema);
