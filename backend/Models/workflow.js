const mongoose = require('mongoose');

const workflowSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // React Flow graph, stored as-is. Validated structurally by the workflow engine.
    nodes: { type: [mongoose.Schema.Types.Mixed], default: [] },
    edges: { type: [mongoose.Schema.Types.Mixed], default: [] },
    // What the AI says on the calls: an opening line and the pitch/script it reads and talks from
    script: {
      opening: { type: String, default: '', maxlength: 1000 },
      pitch: { type: String, default: '', maxlength: 6000 },
    },
    status: { type: String, enum: ['draft', 'active', 'archived'], default: 'draft' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Workflow', workflowSchema);
