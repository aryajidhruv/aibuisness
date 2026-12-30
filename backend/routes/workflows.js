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
const { rateLimit } = require('express-rate-limit');
const config = require('../config/env');
const { scriptSchema, normalizeScript, validateScript, simulateConversation, PERSONAS } = require('../services/script');
const { generateScript } = require('../services/scriptGenerator');

const router = express.Router();
router.use(requireAuth);

// Saving only checks that the document is sane. Whether the graph can *run* is checked when you press Run,
// so work-in-progress drafts can always be saved.
const graphBody = z.object({
  name: z.string().trim().min(1, 'Give the workflow a name').max(120),
  nodes: z.array(z.record(z.string(), z.unknown())).max(MAX_NODES),
  edges: z.array(z.record(z.string(), z.unknown())).max(MAX_EDGES),
  script: z.unknown().optional(),
});
// A save without a script field leaves the stored script alone; one that has it must be well-formed
const parseGraphBody = (raw) => {
  const { script, ...rest } = graphBody.parse(raw);
  return script === undefined ? rest : { ...rest, script: scriptSchema.parse(script) };
};
const scriptOf = (w) => normalizeScript(w.script);

const objectId = (id) => {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Not found');
  return id;
};
const own = async (Model, id, userId) => {
  const doc = await Model.findOne({ _id: objectId(id), userId });
  if (!doc) throw new AppError(404, 'Not found');
  return doc;
};
const summary = (w) => ({ id: w._id, name: w.name, status: w.status, nodeCount: w.nodes.length, updatedAt: w.updatedAt, scriptReady: validateScript(w.script).ready });

// ---- script helpers (declared before "/:id") ----
const scriptLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many AI drafts. Try again later.' } });

router.post('/script/validate', (req, res) => {
  const result = validateScript(req.body?.script);
  res.json({ success: true, ...result });
});

router.post('/script/generate', scriptLimiter, async (req, res) => {
  try {
    const script = await generateScript(req.body?.business, {
      anthropic: config.ANTHROPIC_API_KEY ? { apiKey: config.ANTHROPIC_API_KEY, model: config.ANTHROPIC_MODEL } : undefined,
      llm: (config.LLM_API_KEY || config.OPENAI_API_KEY) ? { apiKey: config.LLM_API_KEY || config.OPENAI_API_KEY, baseUrl: config.LLM_BASE_URL, model: config.LLM_MODEL } : undefined,
    });
    res.json({ success: true, script, validation: validateScript(script) });
  } catch (err) {
    req.log.warn({ err: err.message }, 'Script generation failed');
    throw new AppError(err.status || 502, err.message || 'Could not draft the script');
  }
});

// Offline walk-through of the script (no AI, no cost, no call)
router.post('/script/test', (req, res) => {
  const persona = PERSONAS.includes(req.body?.persona) ? req.body.persona : 'interested';
  const name = String(req.body?.name || 'Asha').slice(0, 60);
  res.json({ success: true, persona, transcript: simulateConversation(req.body?.script, { name, persona }) });
});

router.get('/catalog', (req, res) => res.json({ success: true, nodes: publicCatalog() }));

router.get('/', async (req, res) => {
  const items = await Workflow.find({ userId: req.user.id }).sort({ updatedAt: -1 }).limit(100);
  res.json({ success: true, workflows: items.map(summary) });
});

router.post('/', async (req, res) => {
  const body = parseGraphBody(req.body);
  const wf = await Workflow.create({ ...body, userId: req.user.id });
  res.status(201).json({ success: true, workflow: { ...summary(wf), nodes: wf.nodes, edges: wf.edges, script: scriptOf(wf) } });
});

// ---- runs (declared before "/:id" so "runs" is not read as an id) ----
router.get('/runs/:runId', async (req, res) => {
  const run = await own(WorkflowRun, req.params.runId, req.user.id);
  res.json({ success: true, run: { id: run._id, workflowId: run.workflowId, workflowName: run.workflowName, status: run.status, error: run.error, steps: run.steps, startedAt: run.startedAt, finishedAt: run.finishedAt, createdAt: run.createdAt } });
});

// Stop button. Marks the run; the worker notices within a second, hangs up live calls and closes the run as cancelled.
router.post('/runs/:runId/cancel', async (req, res) => {
  const run = await own(WorkflowRun, req.params.runId, req.user.id);
  if (!['queued', 'running'].includes(run.status)) throw new AppError(409, 'This run has already finished');
  await WorkflowRun.updateOne({ _id: run._id }, { $set: { cancelRequested: true } });
  // Not picked up by a worker yet: nothing is in flight, so close it now (a worker that starts meanwhile sees the flag too)
  await WorkflowRun.updateOne({ _id: run._id, status: 'queued' }, { $set: { status: 'cancelled', finishedAt: new Date() } });
  res.json({ success: true });
});

router.get('/:id', async (req, res) => {
  const wf = await own(Workflow, req.params.id, req.user.id);
  res.json({ success: true, workflow: { ...summary(wf), nodes: wf.nodes, edges: wf.edges, script: scriptOf(wf) } });
});

router.put('/:id', async (req, res) => {
  const body = parseGraphBody(req.body);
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

  const scriptCheck = validateScript(wf.script);
  if (!scriptCheck.ready) {
    return res.status(400).json({ success: false, code: 'SCRIPT_REQUIRED', message: `Add a valid call script before running: ${scriptCheck.errors[0].message}`, errors: scriptCheck.errors });
  }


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
