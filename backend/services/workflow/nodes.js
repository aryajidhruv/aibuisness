const Lead = require('../../Models/lead');
const Call = require('../../Models/call');
const Campaign = require('../../Models/campaign');
const { checkCallable, isTestNumber } = require('../callEligibility');
const { callConfigFromScript } = require('../script');
const { followUpDecision, retryDecision, baseDecision } = require('../rulesEngine');
const { smsTemplates } = require('../smsTemplates');
const { applyDecision } = require('../callPipeline');
const { getLatestBatch } = require('../leadService');
const { RunCancelled } = require('./cancel');

const OPT_OUT = 'Reply STOP to opt out.';
const MAX_REPORTED_ERRORS = 50;

// Run `fn` over items with bounded parallelism, collecting per-item failures instead of aborting the node
async function mapLimit(items, limit, fn) {
  const errors = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try { await fn(item); } catch (err) { errors.push({ leadId: String(item._id ?? item), message: err.message }); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return errors;
}

// The latest call result for each lead (leads point at their latest call)
async function loadResults(leadIds) {
  const leads = await Lead.find({ _id: { $in: leadIds } }).select('lastCallId lastCalledAt lastCallRunId').lean();
  const calls = await Call.find({ callId: { $in: leads.map((l) => l.lastCallId).filter(Boolean) } }).lean();
  const byCallId = new Map(calls.map((c) => [c.callId, c]));

  const results = new Map();
  for (const l of leads) {
    const c = byCallId.get(l.lastCallId);
    if (c) results.set(String(l._id), { callId: c.callId, outcome: c.outcome, score: c.score, doNotCall: !!c.doNotCall, reason: c.reason, callbackTime: c.callbackTime, analysisStatus: c.analysisStatus, duration: c.duration });
  }
  return results;
}

const ids = (leads) => leads.map((l) => String(l._id));
// Decisions are keyed by the call they act on, so re-running a node never repeats its effect
const decisionKey = (ctx, node, lead, result) => (result ? `${result.callId}:${node.id}` : `${ctx.runId}:${node.id}:${lead._id}`);

async function applyForLeads({ node, leadIds, ctx, build }) {
  const leads = await Lead.find({ _id: { $in: leadIds }, userId: ctx.userId });
  const results = await loadResults(leadIds);
  const summary = { applied: 0, duplicates: 0 };
  const done = [];

  const errors = await mapLimit(leads, 10, async (lead) => {
    const result = results.get(String(lead._id)) || null;
    const decision = build({ lead, result });
    const r = await applyDecision({
      userId: ctx.userId, lead, key: decisionKey(ctx, node, lead, result), callRef: result?.callId ?? null,
      runId: ctx.runId, nodeId: node.id, decision, smsProvider: ctx.deps.smsProvider, logger: ctx.deps.logger, now: ctx.now(),
    });
    r.duplicate ? (summary.duplicates += 1) : (summary.applied += 1);
    done.push(String(lead._id));
  });

  return { done, summary, errors };
}

const nodeRunners = {
  // ------------------------------------------------------------------ trigger
  async upload_list({ config, ctx }) {
    let leads = config.uploadId ? await Lead.find({ userId: ctx.userId, uploadId: config.uploadId }) : [];
    // A lead belongs to one upload at a time: uploading the same number again moves it to the new upload.
    // So when the pinned upload is empty (or none is pinned), use the user's latest upload instead of failing.
    if (leads.length === 0) leads = await getLatestBatch(ctx.userId);
    if (leads.length === 0) throw new Error('No leads yet. Upload a CSV first.');

    // Numbers in TEST_PHONE_NUMBERS (developer testing) are never held back by the suppression list
    const active = leads.filter((l) => l.status !== 'not_interested' || isTestNumber(l.phone));
    return {
      outputs: { out: ids(active) },
      summary: { leads: active.length, suppressed: leads.length - active.length },
    };
  },

  // ------------------------------------------------------------------ voice call
  async voice_call({ config, leadIds, ctx, step }) {
    const { deps, runId, userId } = ctx;
    const startedAt = new Date(step.startedAt);
    const leads = await Lead.find({ _id: { $in: leadIds }, userId });

    const placedInThisStep = (l) => String(l.lastCallRunId) === String(runId) && l.lastCalledAt && l.lastCalledAt >= startedAt;
    const skipped = {};
    const toDial = [];
    const pending = new Set();

    for (const lead of leads) {
      if (placedInThisStep(lead)) { pending.add(String(lead._id)); continue; } // resuming after a restart: already dialed
      const check = checkCallable(lead, { now: ctx.now(), rules: deps.rules, enforceHours: deps.enforceHours });
      if (!check.ok) { skipped[check.reason] = (skipped[check.reason] || 0) + 1; continue; }
      toDial.push(lead);
    }

    if (toDial.length > 0) {
      // The workflow's script is the only source of what the AI says (the engine refuses to start without a ready one)
      const call = callConfigFromScript(ctx.script);
      const campaign = await Campaign.create({
        userId, scriptTemplate: call.firstMessage, systemPrompt: call.systemPrompt, language: call.language, maxDurationSeconds: call.maxDurationSeconds,
        scenario: config.scenario === 'auto' ? undefined : config.scenario, workflowRunId: runId,
      });
      await Lead.updateMany({ _id: { $in: toDial.map((l) => l._id) } }, { $set: { campaignId: campaign._id } });
      await deps.dialLeads(ids(toDial), { runId: String(runId), nodeId: step.nodeId, userId: String(userId) });
      toDial.forEach((l) => pending.add(String(l._id)));
    }

    // Wait for every call to report back (or time out)
    const completed = [];
    const deadline = Date.now() + deps.callTimeoutMs;
    while (pending.size > 0) {
      const fresh = await Lead.find({ _id: { $in: [...pending] } }).select('lastCallId lastCalledAt lastCallRunId').lean();
      const calls = await Call.find({ callId: { $in: fresh.map((l) => l.lastCallId).filter(Boolean) } }).select('callId').lean();
      const have = new Set(calls.map((c) => c.callId));
      for (const l of fresh) {
        if (placedInThisStep(l) && have.has(l.lastCallId)) { completed.push(String(l._id)); pending.delete(String(l._id)); }
      }
      if (pending.size === 0 || Date.now() >= deadline) break;
      if (await ctx.isCancelled?.()) throw new RunCancelled(); // Stop pressed while waiting for calls
      await deps.sleep(deps.pollMs);
    }

    const results = await loadResults(completed);
    const connected = [...results.values()].filter((r) => r.outcome === 'connected').length;
    const errors = [...pending].map((leadId) => ({ leadId, message: `No call result within ${Math.round(deps.callTimeoutMs / 1000)}s` }));

    return {
      outputs: { out: completed },
      summary: { leads: leadIds.length, dialed: toDial.length, completed: completed.length, connected, notConnected: completed.length - connected, timedOut: pending.size, skipped },
      errors,
    };
  },

  // ------------------------------------------------------------------ AI + filters
  async score_lead({ leadIds }) {
    const results = await loadResults(leadIds);
    const out = []; const unscored = [];
    for (const id of leadIds) {
      const r = results.get(id);
      (r && r.outcome === 'connected' && r.analysisStatus === 'ok' && typeof r.score === 'number' ? out : unscored).push(id);
    }
    return { outputs: { out, unscored }, summary: { scored: out.length, unscored: unscored.length } };
  },

  async score_filter({ config, leadIds }) {
    const results = await loadResults(leadIds);
    const out = { high: [], mid: [], low: [] };
    let dropped = 0; let doNotCall = 0;
    for (const id of leadIds) {
      const r = results.get(id);
      if (!r || typeof r.score !== 'number') { dropped += 1; continue; }
      if (r.doNotCall) { out.low.push(id); doNotCall += 1; continue; } // asking not to be called beats any score
      (r.score >= config.highMin ? out.high : r.score >= config.midMin ? out.mid : out.low).push(id);
    }
    return { outputs: out, summary: { high: out.high.length, mid: out.mid.length, low: out.low.length, doNotCall, dropped } };
  },

  async interested_filter({ config, leadIds }) {
    const results = await loadResults(leadIds);
    const out = { interested: [], not_interested: [] };
    let dropped = 0;
    for (const id of leadIds) {
      const r = results.get(id);
      if (!r || typeof r.score !== 'number') { dropped += 1; continue; } // no usable score: not a decision we can make
      (r.score >= config.minScore && !r.doNotCall ? out.interested : out.not_interested).push(id);
    }
    return { outputs: out, summary: { interested: out.interested.length, notInterested: out.not_interested.length, dropped } };
  },

  async if_else({ config, leadIds }) {
    const results = await loadResults(leadIds);
    const yes = []; const no = [];
    for (const id of leadIds) {
      const r = results.get(id);
      const pass = !r ? false : config.condition === 'connected' ? r.outcome === 'connected' : typeof r.score === 'number' && r.score >= config.minScore;
      (pass ? yes : no).push(id);
    }
    return { outputs: { yes, no }, summary: { yes: yes.length, no: no.length } };
  },

  // ------------------------------------------------------------------ actions
  async send_sms({ node, config, leadIds, ctx }) {
    const { done, summary, errors } = await applyForLeads({
      node, leadIds, ctx,
      build: ({ lead, result }) => {
        const rendered = config.template
          ? config.template.replace(/\{\{\s*firstName\s*\}\}/g, lead.name)
          : result && result.outcome !== 'connected' ? smsTemplates.willCallLater(lead.name) : smsTemplates.interestNudge(lead.name);
        // Every marketing text must say how to opt out
        const body = /\bSTOP\b/i.test(rendered) ? rendered : `${rendered} ${OPT_OUT}`;
        const stop = config.stopCalling;
        return baseDecision('send_sms', stop ? 'sms_sent' : lead.status, stop ? 'SMS sent; no further calls to this lead' : 'SMS sent; calls continue', result?.score ?? null,
          { smsText: body, keepSchedule: !stop });
      },
    });
    return { outputs: { out: done }, summary, errors };
  },

  async schedule_follow_up({ node, leadIds, ctx }) {
    const { done, summary, errors } = await applyForLeads({
      node, leadIds, ctx,
      build: ({ lead, result }) => {
        if (!result) throw new Error('No call result for this lead');
        const now = ctx.now();
        const rules = ctx.deps.rules;
        if (result.outcome !== 'connected') return retryDecision({ outcome: result.outcome, lead, now, rules, sms: false });
        if (result.analysisStatus !== 'ok') throw new Error('The call connected but could not be analysed; needs manual review');
        // Safety net: never schedule a call for someone who asked not to be called
        if (result.doNotCall) return baseDecision('mark_not_interested', 'not_interested', `Customer asked not to be called (score ${result.score}): ${result.reason}`, result.score, { doNotCall: true });
        return followUpDecision({ analysis: { score: result.score, callback_time: result.callbackTime ? new Date(result.callbackTime).toISOString() : null }, lead, now, rules });
      },
    });
    return { outputs: { out: done }, summary, errors };
  },

  async not_interested({ node, leadIds, ctx }) {
    const { done, summary, errors } = await applyForLeads({
      node, leadIds, ctx,
      build: ({ lead, result }) => baseDecision('mark_not_interested', 'not_interested',
        result?.doNotCall ? `Customer asked not to be called${result.reason ? `: ${result.reason}` : ''}`
          : `Moved to not interested by the workflow${result?.score != null ? ` (score ${result.score})` : ''}`,
        result?.score ?? null, { doNotCall: !!result?.doNotCall }),
    });
    return { outputs: { out: done }, summary, errors };
  },
};

module.exports = { nodeRunners, loadResults, MAX_REPORTED_ERRORS };
