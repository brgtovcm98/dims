/**
 * Day boundary helpers (C 3절, I 3절).
 *
 * "Today" starts at `settings.timezone` local `day_start_hour` and ends at the
 * same wall-clock time on the next local calendar day. All returned values are
 * UTC milliseconds. DST days are handled by converting local dates, never by
 * adding 24 hours.
 */

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timezone);
  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    hourCycle: 'h23'
  });
  formatterCache.set(timezone, formatter);
  return formatter;
}

export function zonedParts(now: number, timezone: string): ZonedParts {
  const parts = formatterFor(timezone).formatToParts(new Date(now));
  const values: Record<string, number> = {};

  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour === 24 ? 0 : values.hour,
    minute: values.minute,
    second: values.second
  };
}

function utcFromParts(parts: ZonedParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/**
 * Converts a local wall-clock time to UTC milliseconds. Two iterations are
 * enough for fixed offsets and for the usual one-hour DST shift at 04:00.
 */
export function zonedTimeToUtc(
  parts: Pick<ZonedParts, 'year' | 'month' | 'day' | 'hour'> &
    Partial<Pick<ZonedParts, 'minute' | 'second'>>,
  timezone: string
): number {
  const desired = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute ?? 0,
    parts.second ?? 0
  );

  let guess = desired;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actual = utcFromParts(zonedParts(guess, timezone));
    const difference = desired - actual;
    if (difference === 0) {
      break;
    }
    guess += difference;
  }

  return guess;
}

function addCalendarDays(
  parts: ZonedParts,
  days: number
): Pick<ZonedParts, 'year' | 'month' | 'day'> {
  const cursor = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return {
    year: cursor.getUTCFullYear(),
    month: cursor.getUTCMonth() + 1,
    day: cursor.getUTCDate()
  };
}

/** UTC ms of the start of the day containing `now`. */
export function dayStart(now: number, timezone: string, dayStartHour: number): number {
  const local = zonedParts(now, timezone);
  const todayStart = zonedTimeToUtc(
    {
      year: local.year,
      month: local.month,
      day: local.day,
      hour: dayStartHour
    },
    timezone
  );

  if (now >= todayStart) {
    return todayStart;
  }

  const previous = addCalendarDays(local, -1);
  return zonedTimeToUtc({ ...previous, hour: dayStartHour }, timezone);
}

/** UTC ms of the start of the next day after the one containing `now`. */
export function nextDayStart(now: number, timezone: string, dayStartHour: number): number {
  const start = dayStart(now, timezone, dayStartHour);
  const local = zonedParts(start, timezone);
  const next = addCalendarDays(local, 1);
  return zonedTimeToUtc({ ...next, hour: dayStartHour }, timezone);
}

export function dayEnd(now: number, timezone: string, dayStartHour: number): number {
  return nextDayStart(now, timezone, dayStartHour);
}

/**
 * Next UTC ms strictly after `now` at local wall-clock `hour:minute` in
 * `timezone` (I 3절, scheduler). Uses the local calendar date, never +24h.
 */
export function nextLocalTime(now: number, timezone: string, hour: number, minute = 0): number {
  const local = zonedParts(now, timezone);
  let candidate = zonedTimeToUtc(
    { year: local.year, month: local.month, day: local.day, hour, minute },
    timezone
  );
  if (candidate <= now) {
    const next = addCalendarDays(local, 1);
    candidate = zonedTimeToUtc({ ...next, hour, minute }, timezone);
  }
  return candidate;
}

/** Stable local date key `YYYY-MM-DD` for the day containing `now`. */
export function dayKey(now: number, timezone: string, dayStartHour: number): string {
  const local = zonedParts(dayStart(now, timezone, dayStartHour), timezone);
  return `${local.year.toString().padStart(4, '0')}-${local.month
    .toString()
    .padStart(2, '0')}-${local.day.toString().padStart(2, '0')}`;
}

export function isSameDay(a: number, b: number, timezone: string, dayStartHour: number): boolean {
  return dayKey(a, timezone, dayStartHour) === dayKey(b, timezone, dayStartHour);
}
