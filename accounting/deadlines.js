// Tax deadlines as they really fall. Saga stores the nominal date (the 25th
// of the following month) even when it is a Sunday or Christmas Day; ANAF's
// calendar moves it. Every due date the app shows goes through legalDueDate().
//
// Two rules:
//   1. December: obligations due on 25 December are due on 21 December
//      (25 and 26 are holidays). As ANAF's calendar shows it for 2026. If the
//      21st itself is not a working day we move EARLIER, never later: filing
//      early is always safe, filing late is not. To confirm with the accountant.
//   2. Any other deadline on a weekend or public holiday moves to the next
//      working day (the general rule for terms in the fiscal procedure code).

const DAY = 86_400_000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const time = (date) => Date.parse(`${date}T00:00:00Z`);

// Romanian public holidays on fixed dates (Labour Code, art. 139).
const FIXED = ['01-01', '01-02', '01-06', '01-07', '01-24', '05-01', '06-01', '08-15', '11-30', '12-01', '12-25', '12-26'];

/** Orthodox Easter Sunday, as 'YYYY-MM-DD' (Meeus' Julian algorithm + 13 days, valid 1900-2099). */
export function orthodoxEaster(year) {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  // That is a date in the Julian calendar; the Gregorian one is 13 days later.
  return iso(Date.UTC(year, month - 1, day) + 13 * DAY);
}

const holidayCache = new Map();
function holidaysOf(year) {
  if (!holidayCache.has(year)) {
    const easter = time(orthodoxEaster(year));
    // Good Friday, Easter Sunday and Monday, Pentecost (Rusalii) Sunday and Monday.
    const moving = [-2, 0, 1, 49, 50].map((n) => iso(easter + n * DAY));
    holidayCache.set(year, new Set([...FIXED.map((md) => `${year}-${md}`), ...moving]));
  }
  return holidayCache.get(year);
}

export function isWorkingDay(date) {
  const weekday = new Date(time(date)).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !holidaysOf(Number(date.slice(0, 4))).has(date);
}

/** The day a deadline really falls on, from its nominal date ('YYYY-MM-DD'). */
export function legalDueDate(nominal) {
  if (!nominal) return nominal;
  if (nominal.slice(5) === '12-25') {
    let t = time(`${nominal.slice(0, 4)}-12-21`);
    while (!isWorkingDay(iso(t))) t -= DAY;
    return iso(t);
  }
  let t = time(nominal);
  while (!isWorkingDay(iso(t))) t += DAY;
  return iso(t);
}
