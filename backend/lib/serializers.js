// Shape used by the new /api/leads endpoints
const leadToApi = (l) => ({
  id: l._id,
  name: l.name,
  phone: l.phone,
  timezone: l.timezone,
  status: l.status,
  score: l.score,
  attempts: l.attempts,
  followUpCount: l.followUpCount,
  nextCallAt: l.nextCallAt,
  callStatus: l.lastCallStatus,
});

// The existing campaign pages show pending / queued / called / failed
function legacyStatus(l) {
  if (l.lastCallStatus === 'failed') return 'failed';
  if (l.lastCallStatus === 'ended') return 'called';
  if (l.lastCallStatus) return 'queued';
  return 'pending';
}

const leadToLegacy = (l) => ({ id: l._id, name: l.name, phone: l.phone, status: legacyStatus(l), leadStatus: l.status });

module.exports = { leadToApi, leadToLegacy };
