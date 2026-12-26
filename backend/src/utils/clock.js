/**
 * Wall-clock times in a school's own timezone.
 *
 * Two fields in this product are written as "HH:mm" and mean nothing without a
 * place: `Route.morningStartTime` and `RouteStop.plannedArrival`. They are the
 * timetable as it is printed and handed to parents — 07:30 means half past
 * seven where the school is, not half past seven UTC.
 *
 * Everything else here stores instants, so the moment anyone compares a
 * timetable entry to a real event — "did the bus leave on time?" — the "HH:mm"
 * has to become an instant first, and that conversion is where punctuality
 * reporting silently goes wrong. Reading "07:30" as UTC makes every Indian
 * school's morning run appear five and a half hours late, forever and
 * consistently, which is exactly the kind of error a chart makes look like a
 * finding.
 *
 * `Intl` already carries the zone database; there is no need for a dependency.
 */

const MINUTE_MS = 60_000;

/**
 * How far ahead of UTC `timeZone` is at a given instant, in minutes.
 *
 * Formatting the instant in the zone and then reading the result back *as if*
 * it were UTC gives the offset by subtraction. The alternative — parsing the
 * `timeZoneName: 'longOffset'` string — is locale-dependent and has no useful
 * error when a zone name is wrong.
 */
function offsetMinutesAt(instant, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );

  const asIfUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    // `hour12: false` renders midnight as 24 in some ICU versions.
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );

  return (asIfUtc - instant.getTime()) / MINUTE_MS;
}

/**
 * The instant at which "HH:mm" falls on `day`, in `timeZone`.
 *
 * @param {Date} day a calendar day — only its UTC year/month/date are read,
 *   which is exactly how `Trip.serviceDate` is stored
 * @param {string} hhmm "07:30"
 * @param {string} [timeZone] IANA name; the school's, defaulting to the
 *   product's home zone rather than to the server's, because a server moved to
 *   another region must not change what a school's timetable means
 * @returns {Date|null} null when there is no time to convert, so a caller can
 *   tell "no timetable" from "midnight"
 */
export function wallClockToUtc(day, hhmm, timeZone = 'Asia/Kolkata') {
  if (!day || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm ?? '')) return null;

  const [hour, minute] = hhmm.split(':').map(Number);
  const naive = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute);

  /*
   * Two passes, not one.
   *
   * The offset is itself a function of the instant, and the first pass can
   * only ask for it at the wrong instant — the naive one. For a zone with no
   * DST the second pass changes nothing; for one that shifts clocks, the first
   * pass lands within an hour of the answer, which is close enough for the
   * second to read the correct side of the boundary. An hour of error once or
   * twice a year is not acceptable in a punctuality report whose whole unit is
   * minutes.
   */
  let instant = new Date(naive - offsetMinutesAt(new Date(naive), timeZone) * MINUTE_MS);
  instant = new Date(naive - offsetMinutesAt(instant, timeZone) * MINUTE_MS);

  return instant;
}

/**
 * The calendar day it is *at the school*, as a `serviceDate`.
 *
 * `Trip.serviceDate` is UTC midnight of a calendar date, and the obvious way
 * to derive today's — zero the clock on `new Date()` — is wrong for exactly
 * the hours that matter. A morning run leaves around 06:30 in Asia/Kolkata,
 * which is 01:00 UTC; but a driver opening the app at 05:00 local is still on
 * the *previous* UTC date, and would be shown yesterday's trips, or none.
 *
 * @param {Date} [instant] defaults to now
 * @param {string} [timeZone] the school's
 * @returns {Date} UTC midnight of the local calendar date
 */
export function localCalendarDate(instant = new Date(), timeZone = 'Asia/Kolkata') {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );

  return new Date(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 0, 0, 0, 0),
  );
}

/**
 * Day of the week at the school. 0 is Sunday, matching `Date#getUTCDay`.
 *
 * Read off the calendar date rather than the instant, so it agrees with
 * `localCalendarDate` by construction.
 */
export function localWeekday(instant = new Date(), timeZone = 'Asia/Kolkata') {
  return localCalendarDate(instant, timeZone).getUTCDay();
}

export default { wallClockToUtc, localCalendarDate, localWeekday };
