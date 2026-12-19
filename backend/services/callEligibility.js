const { isWithinCallingHours, nextWindowStart } = require('../lib/time');
const { DEFAULT_RULES } = require('./rulesEngine');

const IN_FLIGHT_WINDOW_MS = 10 * 60 * 1000;
const STOPPED_STATUSES = ['not_interested', 'unreachable', 'sms_sent'];

// Developer testing: numbers listed in TEST_PHONE_NUMBERS (comma separated, E.164) can be called again and
// again, at any hour, whatever their status. Never list real customers here.
function isTestNumber(phone, list = process.env.TEST_PHONE_NUMBERS) {
  return Boolean(phone && list && list.split(',').map((s) => s.trim()).filter(Boolean).includes(phone));
}

/**
 * May we dial this lead right now? Pure.
 * @returns {{ ok: true } | { ok: false, reason: string, retryAt?: Date }}
 */
function checkCallable(lead, { now = new Date(), rules = DEFAULT_RULES, enforceHours = true, checkInFlight = true } = {}) {
  const inFlight =
    checkInFlight && ['queued', 'in-progress'].includes(lead.lastCallStatus) &&
    lead.lastCalledAt && now.getTime() - lead.lastCalledAt.getTime() < IN_FLIGHT_WINDOW_MS;
  if (isTestNumber(lead.phone)) return inFlight ? { ok: false, reason: 'call_in_progress' } : { ok: true, testNumber: true };

  if (STOPPED_STATUSES.includes(lead.status)) return { ok: false, reason: lead.status };

  if (lead.nextCallAt && lead.nextCallAt.getTime() > now.getTime()) {
    return { ok: false, reason: 'scheduled_for_later', retryAt: lead.nextCallAt };
  }

  if (inFlight) return { ok: false, reason: 'call_in_progress' };

  if (enforceHours && !isWithinCallingHours(now, lead.timezone, rules.callingStartHour, rules.callingEndHour)) {
    return { ok: false, reason: 'outside_calling_hours', retryAt: nextWindowStart(now, lead.timezone, rules.callingStartHour, rules.callingEndHour) };
  }

  return { ok: true };
}

module.exports = { checkCallable, isTestNumber, STOPPED_STATUSES };
