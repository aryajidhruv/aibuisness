const express = require('express');
const { z } = require('zod');
const mongoose = require('mongoose');
const Workflow = require('../Models/workflow');
const WorkflowRun = require('../Models/workflowRun');
const { requireAuth } = require('../middleware/auth');
const { campaignLimiter } = require('../middleware/rateLimit');
const { AppError } = require('../middleware/errorHandler');
const { compileGraph, MAX_NODES, MAX_EDGES } = require('../services/workflow/compile');
const { publicCatalog } = require('../services/workflow/catalog');
const { enqueueWorkflowRun } = require('../queue');

const router = express.Router();
router.use(requireAuth);

// Saving only checks that the document is sane. Whether the graph can *run* is checked when you press Run,
// so work-in-progress drafts can always be saved.
const graphBody = z.object({
  name: z.string().trim().min(1, 'Give the workflow a name').max(120),
  nodes: z.array(z.record(z.string(), z.unknown())).max(MAX_NODES),
  edges: z.array(z.record(z.string(), z.unknown())).max(MAX_EDGES),
  script: z.object({ opening: z.string().max(1000).default(''), pitch: z.string().max(6000).default('') }).optional(),
});
const scriptOf = (w) => ({ opening: w.script?.opening || '', pitch: w.script?.pitch || '' });

const objectId = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Not found');
  return id;
};
const own = async (Model, id, userId) => {
  const doc = await Model.findOne({ _id: objectId(id), userId });
  if (!doc) throw new AppError(404, 'Not found');
  return doc;
};
const summary = (w) => ({ id: w._id, name: w.name, status: w.status, nodeCount: w.nodes.length, updatedAt: w.updatedAt });

router.get('/catalog', (req, res) => res.json({ success: true, nodes: publicCatalog() }));

router.get('/', async (req, res) => {
  const items = await Workflow.find({ userId: req.user.id }).sort({ updatedAt: -1 }).limit(100);
  res.json({ success: true, workflows: items.map(summary) });
});

router.post('/', async (req, res) => {
  const body = graphBody.parse(req.body);
  const wf = await Workflow.create({ ...body, userId: req.user.id });
  res.status(201).json({ success: true, workflow: { ...summary(wf), nodes: wf.nodes, edges: wf.edges, script: scriptOf(wf) } });
});

// ---- runs (declared before "/:id" so "runs" is not read as an id) ----
router.get('/runs/:runId', async (req, res) => {
  const run = await own(WorkflowRun, req.params.runId, req.user.id);
  res.json({ success: true, run: { id: run._id, workflowId: run.workflowId, workflowName: run.workflowName, status: run.status, error: run.error, steps: run.steps, startedAt: run.startedAt, finishedAt: run.finishedAt, createdAt: run.createdAt } });
});

router.get('/:id', async (req, res) => {
  const wf = await own(Workflow, req.params.id, req.user.id);
  res.json({ success: true, workflow: { ...summary(wf), nodes: wf.nodes, edges: wf.edges, script: scriptOf(wf) } });
});

router.put('/:id', async (req, res) => {
  const body = graphBody.parse(req.body);
  const wf = await own(Workflow, req.params.id, req.user.id);
  Object.assign(wf, body);
  await wf.save();
  res.json({ success: true, workflow: { ...summary(wf), nodes: wf.nodes, edges: wf.edges, script: scriptOf(wf) } });
});

router.delete('/:id', async (req, res) => {
  const wf = await own(Workflow, req.params.id, req.user.id);
  await wf.deleteOne();
  res.json({ success: true });
});

router.post('/:id/validate', async (req, res) => {
  const wf = await own(Workflow, req.params.id, req.user.id);
  const plan = compileGraph({ nodes: wf.nodes, edges: wf.edges });
  res.json({ success: true, valid: plan.ok, errors: plan.ok ? [] : plan.errors });
});

router.post('/:id/run', campaignLimiter, async (req, res) => {
  const wf = await own(Workflow, req.params.id, req.user.id);

  const plan = compileGraph({ nodes: wf.nodes, edges: wf.edges });
  if (!plan.ok) return res.status(400).json({ success: false, message: 'The workflow has problems that need fixing before it can run', errors: plan.errors });

  // One run at a time per workflow, otherwise a double click would call every lead twice
  const active = await WorkflowRun.findOne({ workflowId: wf._id, status: { $in: ['queued', 'running'] } });
  if (active) throw new AppError(409, 'This workflow is already running', { runId: active._id });

  const run = await WorkflowRun.create({
    userId: req.user.id,
    workflowId: wf._id,
    workflowName: wf.name,
    graph: { nodes: wf.nodes, edges: wf.edges, script: scriptOf(wf) },
    steps: plan.order.map((id) => ({ nodeId: id, type: plan.nodes.get(id).type, label: plan.nodes.get(id).label, status: 'pending' })),
  });

  try {
    await enqueueWorkflowRun(run._id);
  } catch (err) {
    req.log.error({ err }, 'Could not enqueue workflow run');
    await run.updateOne({ status: 'failed', error: 'The job queue is unavailable', finishedAt: new Date() });
    throw new AppError(503, 'Call queue is unavailable. Try again shortly.');
  }

  res.status(202).json({ success: true, runId: run._id });
});

router.get('/:id/runs', async (req, res) => {
  const wf = await own(Workflow, req.params.id, req.user.id);
  const runs = await WorkflowRun.find({ workflowId: wf._id }).sort({ createdAt: -1 }).limit(20).select('status error startedAt finishedAt createdAt');
  res.json({ success: true, runs });
});

module.exports = router;
