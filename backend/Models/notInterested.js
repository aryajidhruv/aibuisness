const mongoose = require('mongoose');

// Suppression list: anyone here must never be called again.
const notInterestedSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    leadId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
    phone: { type: String, required: true },
    score: { type: Number, min: 0, max: 100, default: null },
    reason: { type: String, default: '' },
    doNotCall: { type: Boolean, default: false },
    date: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

notInterestedSchema.index({ userId: 1, leadId: 1 }, { unique: true });
notInterestedSchema.index({ userId: 1, phone: 1 });

module.exports = mongoose.model('NotInterested', notInterestedSchema);
