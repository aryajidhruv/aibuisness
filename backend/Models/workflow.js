const mongoose = require('mongoose');

const workflowSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    // React Flow graph, stored as-is. Validated structurally by the workflow engine.
    nodes: { type: [mongoose.Schema.Types.Mixed], default: [] },
    edges: { type: [mongoose.Schema.Types.Mixed], default: [] },
    // What the AI says on the calls: an opening line and the pitch/script it reads and talks from
    // Structured call script (see services/script.js); validated by zod on save, checked for readiness before every run
    script: { type: mongoose.Schema.Types.Mixed, default: null },
    status: { type: String, enum: ['draft', 'active', 'archived'], default: 'draft' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Workflow', workflowSchema);
