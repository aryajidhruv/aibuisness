const test = require('node:test');
const assert = require('node:assert/strict');
const { getParts, zonedToUtc, isWithinCallingHours, nextWindowStart, addDaysLocal } = require('../lib/time');

const IST = 'Asia/Kolkata';
const NY = 'America/New_York';

test('getParts reads wall-clock time in a timezone', () => {
  assert.deepEqual(getParts(new Date('2026-03-10T06:00:00Z'), IST), { year: 2026, month: 3, day: 10, hour: 11, minute: 30, second: 0 });
});

test('zonedToUtc converts local wall time to the right instant', () => {
  assert.equal(zonedToUtc({ year: 2026, month: 3, day: 10, hour: 10 }, IST).toISOString(), '2026-03-10T04:30:00.000Z');
});

test('zonedToUtc handles day overflow into the next month', () => {
  assert.equal(zonedToUtc({ year: 2026, month: 1, day: 32, hour: 10 }, IST).toISOString(), '2026-02-01T04:30:00.000Z');
});

test('calling window is 10:00 inclusive to 19:00 exclusive', () => {
  const at = (iso) => isWithinCallingHours(new Date(iso), IST);
  assert.equal(at('2026-03-10T04:29:00Z'), false); // 09:59 IST
  assert.equal(at('2026-03-10T04:30:00Z'), true); //  10:00 IST
  assert.equal(at('2026-03-10T13:29:00Z'), true); //  18:59 IST
  assert.equal(at('2026-03-10T13:30:00Z'), false); // 19:00 IST
});

test('nextWindowStart: same instant inside, today 10:00 if early, tomorrow 10:00 if late', () => {
  const inside = new Date('2026-03-10T06:00:00Z');
  assert.equal(nextWindowStart(inside, IST), inside);
  assert.equal(nextWindowStart(new Date('2026-03-10T01:00:00Z'), IST).toISOString(), '2026-03-10T04:30:00.000Z'); // 06:30 IST -> 10:00 IST
  assert.equal(nextWindowStart(new Date('2026-03-10T14:00:00Z'), IST).toISOString(), '2026-03-11T04:30:00.000Z'); // 19:30 IST -> next day
});

test('addDaysLocal keeps the local wall-clock hour across a DST change', () => {
  // New York springs forward on 2026-03-08: 15:00 EST on Mar 7 -> 15:00 EDT on Mar 9
  const before = zonedToUtc({ year: 2026, month: 3, day: 7, hour: 15 }, NY);
  const after = addDaysLocal(before, 2, NY);
  assert.equal(getParts(after, NY).hour, 15);
  assert.equal(after.getTime() - before.getTime(), 47 * 60 * 60 * 1000); // 47h, not 48h
});
