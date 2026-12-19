const mongoose = require('mongoose');

const OUTCOMES = ['connected', 'no_answer', 'busy', 'voicemail', 'failed'];

const callSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
    callId: { type: String, required: true, unique: true }, // provider's call id (Vapi call id, or mock_...)
    provider: { type: String, enum: ['vapi', 'mock'], required: true },
    customerName: String,
    phone: String,

    outcome: { type: String, enum: OUTCOMES, required: true },
    status: { type: String, enum: ['called', 'failed'] }, // coarse status used by the existing UI
    endedReason: String,
    duration: Number,
    transcript: String,
    recordingUrl: String,
    summary: String,

    // Analysis (null when the call did not connect or analysis failed)
    score: { type: Number, min: 0, max: 100, default: null },
    reason: String,
    callbackTime: { type: Date, default: null },
    doNotCall: { type: Boolean, default: false },
    language: String,
    analysisStatus: { type: String, enum: ['ok', 'failed', 'not_applicable'], default: 'not_applicable' },
    analysisError: String,
  },
  { timestamps: true }
);

callSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('Call', callSchema);
module.exports.OUTCOMES = OUTCOMES;
