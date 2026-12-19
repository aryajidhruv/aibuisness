const mongoose = require('mongoose');

// What to say on a campaign's calls. Leads point here so scheduled follow-ups
// use the same script as the original call.
const campaignSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    scriptTemplate: String,
    systemPrompt: String,
    language: String,
    maxDurationSeconds: Number,
    scenario: String, // mock provider only
    workflowRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkflowRun' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Campaign', campaignSchema);
