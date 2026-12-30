const mongoose = require('mongoose');

// One execution of a workflow. Each step records what went in, what came out and any errors,
// and `state` holds every node's output so a run interrupted by a restart can resume where it stopped.
const stepSchema = new mongoose.Schema(
  {
    nodeId: { type: String, required: true },
    type: String,
    label: String,
    status: { type: String, enum: ['pending', 'running', 'completed', 'skipped', 'failed', 'cancelled'], default: 'pending' },
    startedAt: Date,
    finishedAt: Date,
    input: { type: mongoose.Schema.Types.Mixed, default: null },
    output: { type: mongoose.Schema.Types.Mixed, default: null },
    errors: { type: [mongoose.Schema.Types.Mixed], default: [] },
    error: String,
  },
  { _id: false }
);

const workflowRunSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    workflowId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workflow', required: true },
    workflowName: String,
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'cancelled'], default: 'queued' },
    cancelRequested: { type: Boolean, default: false }, // set by the Stop button; the engine notices and winds the run down
    // Snapshot of the graph that was run, so later edits don't change history
    graph: { type: mongoose.Schema.Types.Mixed, required: true },
    steps: { type: [stepSchema], default: [] },
    state: { type: mongoose.Schema.Types.Mixed, default: () => ({ outputs: {} }) },
    error: String,
    startedAt: Date,
    finishedAt: Date,
  },
  { timestamps: true, minimize: false }
);

workflowRunSchema.index({ userId: 1, workflowId: 1, createdAt: -1 });

module.exports = mongoose.model('WorkflowRun', workflowRunSchema);
