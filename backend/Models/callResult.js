const mongoose = require('mongoose');

// Evolves into the `calls` collection in Phase 2 (scoring + decisions).
const callResultSchema = new mongoose.Schema({
  userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  callId:       { type: String, required: true, unique: true },
  leadId:       { type: String },
  customerName: { type: String },
  phone:        { type: String },
  status:       { type: String },
  endedReason:  { type: String },
  duration:     { type: Number },
  transcript:   { type: String },
  recordingUrl: { type: String },
  summary:      { type: String },
  createdAt:    { type: Date, default: Date.now },
});

module.exports = mongoose.model('CallResult', callResultSchema);
