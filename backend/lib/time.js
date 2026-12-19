// Timezone helpers built on Intl only (no date library). All functions are pure.

const partsFormatter = new Map();
function formatter(tz) {
  if (!partsFormatter.has(tz)) {
    partsFormatter.set(
      tz,
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      })
    );
  }
  return partsFormatter.get(tz);
}

// Wall-clock parts of an instant in a timezone
function getParts(date, tz) {
  const p = {};
  for (const { type, value } of formatter(tz).formatToParts(date)) p[type] = Number(value);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

// Offset (ms) of tz from UTC at a given instant
function tzOffsetMs(date, tz) {
  const p = getParts(date, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

// Convert a wall-clock time in tz to the UTC instant (handles DST, day/month overflow)
function zonedToUtc({ year, month, day, hour = 0, minute = 0 }, tz) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - tzOffsetMs(new Date(guess), tz);
  const second = guess - tzOffsetMs(new Date(first), tz);
  return new Date(second);
}

function isWithinCallingHours(date, tz, startHour = 10, endHour = 19) {
  const { hour } = getParts(date, tz);
  return hour >= startHour && hour < endHour; // 19:00 itself is already outside
}

// Same instant if it is inside the window, else the next window opening in that timezone
function nextWindowStart(date, tz, startHour = 10, endHour = 19) {
  if (isWithinCallingHours(date, tz, startHour, endHour)) return date;
  const p = getParts(date, tz);
  const dayOffset = p.hour < startHour ? 0 : 1;
  return zonedToUtc({ year: p.year, month: p.month, day: p.day + dayOffset, hour: startHour, minute: 0 }, tz);
}

// Same local wall-clock time, N calendar days later (stays correct across DST changes)
function addDaysLocal(date, days, tz) {
  const p = getParts(date, tz);
  return zonedToUtc({ ...p, day: p.day + days }, tz);
}

module.exports = { getParts, zonedToUtc, isWithinCallingHours, nextWindowStart, addDaysLocal };
