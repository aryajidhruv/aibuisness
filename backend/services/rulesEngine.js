const { nextWindowStart, addDaysLocal } = require('../lib/time');
const { smsTemplates } = require('./smsTemplates');

const DEFAULT_RULES = Object.freeze({
  maxFollowUps: 3, // follow-up calls per lead before we stop
  maxAttempts: 3, // dial attempts (incl. the one being processed) before "unreachable"
  callingStartHour: 10,
  callingEndHour: 19,
  maxCallbackDays: 60, // ignore absurd callback requests
});

const NOT_CONNECTED = new Set(['no_answer', 'busy', 'voicemail', 'failed']);
const DAY_MS = 24 * 60 * 60 * 1000;

const fmt = (d, tz) => d.toLocaleString('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' });

/**
 * Decide what happens to a lead after a call. Pure: same input, same output.
 *
 * @param {object} input
 * @param {'connected'|'no_answer'|'busy'|'voicemail'|'failed'} input.outcome
 * @param {object|null} input.analysis  validated analysis (see callAnalysis.js) or null if unavailable
 * @param {object} input.lead           { name, timezone, status, attempts, followUpCount }
 *                                      `attempts` already includes the call being processed
 * @returns {{ action, leadStatus, reason, score, nextCallAt, smsText, doNotCall, incrementFollowUp }}
 */
function decideNextStep({ outcome, analysis, lead, now = new Date(), rules = DEFAULT_RULES }) {
  const r = { ...DEFAULT_RULES, ...rules };
  const tz = lead.timezone;
  const window = [r.callingStartHour, r.callingEndHour];

  const decision = (action, leadStatus, reason, extra = {}) => ({
    action, leadStatus, reason,
    score: analysis?.score ?? null,
    nextCallAt: null, smsText: null, doNotCall: false, incrementFollowUp: false, keepSchedule: false,
    ...extra,
  });

  // Never act on someone already on the suppression list
  if (lead.status === 'not_interested') {
    return decision('ignore_already_not_interested', 'not_interested', 'Lead is already marked not interested; no action taken');
  }

  // ---- Call did not connect ----
  if (NOT_CONNECTED.has(outcome)) return retryDecision({ outcome, lead, now, rules: r });

  // ---- Call connected: need a valid analysis to decide anything ----
  if (!analysis) {
    return decision('analysis_failed', 'contacted', 'Call connected but no valid analysis was available; needs manual review');
  }

  const { score } = analysis;

  // Do-not-call beats every score
  if (analysis.do_not_call) {
    return decision('mark_not_interested', 'not_interested', `Customer asked not to be called (score ${score}): ${analysis.reason}`, { doNotCall: true });
  }

  if (score <= 30) {
    return decision('mark_not_interested', 'not_interested', `Score ${score} <= 30: ${analysis.reason}`);
  }

  if (score <= 59) {
    return decision('send_sms', 'sms_sent', `Score ${score} (31-59): sending SMS then stopping calls. ${analysis.reason}`, {
      smsText: smsTemplates.interestNudge(lead.name),
    });
  }

  // score >= 60: follow up, unless we've already followed up enough
  return followUpDecision({ analysis, lead, now, rules: r });
}

const baseDecision = (action, leadStatus, reason, score, extra = {}) => ({
  action, leadStatus, reason, score,
  nextCallAt: null, smsText: null, doNotCall: false, incrementFollowUp: false, keepSchedule: false,
  ...extra,
});

/** Schedule the next call after a connected call (callback_time, else +2/+3 days), honouring the follow-up cap. */
function followUpDecision({ analysis, lead, now = new Date(), rules = DEFAULT_RULES }) {
  const r = { ...DEFAULT_RULES, ...rules };
  const tz = lead.timezone;
  const { score } = analysis;

  if (lead.followUpCount >= r.maxFollowUps) {
    return baseDecision('stop_follow_up_cap', 'contacted', `Score ${score} but follow-up cap reached (${lead.followUpCount}/${r.maxFollowUps}); not scheduling another call`, score);
  }

  const defaultDays = score >= 80 ? 2 : 3;
  let target = null;
  let source = `default +${defaultDays} days (score ${score} ${score >= 80 ? '>= 80' : 'in 60-79'})`;

  if (analysis.callback_time) {
    const requested = new Date(analysis.callback_time);
    const ahead = requested.getTime() - now.getTime();
    if (ahead > 0 && ahead <= r.maxCallbackDays * DAY_MS) {
      target = requested;
      source = 'customer-requested time';
    } else {
      source += '; ignored callback_time (in the past or too far ahead)';
    }
  }
  if (!target) target = addDaysLocal(now, defaultDays, tz);

  const nextCallAt = nextWindowStart(target, tz, r.callingStartHour, r.callingEndHour);
  const moved = nextCallAt.getTime() !== target.getTime();

  return baseDecision('schedule_follow_up', 'follow_up',
    `Score ${score} >= 60: follow-up ${fmt(nextCallAt, tz)} (${source}${moved ? `; moved into ${r.callingStartHour}:00-${r.callingEndHour}:00 calling hours` : ''})`,
    score, { nextCallAt, incrementFollowUp: true });
}

/** After a call that did not connect: retry tomorrow, or give up after maxAttempts. `sms` controls the "we'll call later" text. */
function retryDecision({ outcome, lead, now = new Date(), rules = DEFAULT_RULES, sms = true }) {
  const r = { ...DEFAULT_RULES, ...rules };
  const tz = lead.timezone;

  if (lead.attempts >= r.maxAttempts) {
    return baseDecision('mark_unreachable', 'unreachable', `No contact after ${lead.attempts} attempts (last: ${outcome}); giving up`, null);
  }
  const retryAt = nextWindowStart(addDaysLocal(now, 1, tz), tz, r.callingStartHour, r.callingEndHour);
  return baseDecision('retry_later', 'contacted', `${outcome.replace('_', ' ')} on attempt ${lead.attempts}/${r.maxAttempts}; retry ${fmt(retryAt, tz)}`, null, {
    nextCallAt: retryAt,
    // A technical failure is not the customer's fault: retry quietly without texting them
    smsText: sms && outcome !== 'failed' ? smsTemplates.willCallLater(lead.name) : null,
  });
}

module.exports = { decideNextStep, followUpDecision, retryDecision, baseDecision, DEFAULT_RULES };
