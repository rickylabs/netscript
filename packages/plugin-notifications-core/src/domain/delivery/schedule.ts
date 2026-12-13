/**
 * Pure `Temporal` delivery window evaluation, multi-day recurring search, DST boundary
 * resolution, immutable deadline freezing, and clamped push TTL calculation.
 *
 * Zero ambient `Date` calls; deterministic across host time zones.
 *
 * @module
 */

import type {
  ClosedInstantInterval,
  DeliveryOptions,
  DeliveryWindowEvaluation,
  DeliveryWindowSchedule,
} from './types.ts';

/** Default push TTL ceiling when caller omits both `ttl` and `expiresAt` (24 hours). */
export const DEFAULT_PUSH_TTL_SECONDS: number = 86_400;

/** RFC 8030 / FCM maximum TTL cap (28 days / 4 weeks). */
export const MAX_PROVIDER_TTL_SECONDS: number = 2_419_200;

/** Default forward schedule search horizon (14 days, covering weekends and holidays). */
export const DEFAULT_SCHEDULE_HORIZON_DAYS: number = 14;

interface InstantRange {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

const HH_MM_PATTERN = /^(?:([01]\d|2[0-3]):([0-5]\d)|(24):(00))$/;

function parseWallTime(value: string): { readonly hour: number; readonly minute: number } | null {
  const match = HH_MM_PATTERN.exec(value);
  if (!match) return null;
  if (match[3] === '24') return { hour: 24, minute: 0 };
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** Return the earliest `Temporal.Instant` from a list, ignoring `undefined` entries. */
export function earliestInstant(
  candidates: readonly (Temporal.Instant | undefined)[],
): Temporal.Instant | undefined {
  let best: Temporal.Instant | undefined;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!best || Temporal.Instant.compare(candidate, best) < 0) {
      best = candidate;
    }
  }
  return best;
}

/**
 * Validate a relative `Temporal.Duration` for use with `Temporal.Instant.add` (must be strictly
 * positive and contain zero calendar units `years | months | weeks | days`).
 */
export function validateRelativeTtlDuration(duration: Temporal.Duration): void {
  if (
    duration.years !== 0 ||
    duration.months !== 0 ||
    duration.weeks !== 0 ||
    duration.days !== 0
  ) {
    throw new RangeError(
      'Relative notification TTL must use time-only units (hours, minutes, seconds, milliseconds); calendar units are not allowed on Temporal.Instant.',
    );
  }
  const totalMs = duration.total({ unit: 'milliseconds' });
  if (!Number.isFinite(totalMs) || totalMs <= 0) {
    throw new RangeError('Relative notification TTL must be strictly positive.');
  }
}

/**
 * Compute the immutable `expiresAt` deadline once at operation acceptance so retries and
 * deferrals never renew message lifetime.
 */
export function resolveImmutableDeadline(
  acceptedAt: Temporal.Instant,
  options?: Pick<DeliveryOptions, 'ttl' | 'expiresAt'>,
  defaultTtlSeconds: number = DEFAULT_PUSH_TTL_SECONDS,
): Temporal.Instant {
  let fromTtl: Temporal.Instant | undefined;
  if (options?.ttl !== undefined) {
    validateRelativeTtlDuration(options.ttl);
    fromTtl = acceptedAt.add(options.ttl);
  }
  const explicit = options?.expiresAt;
  if (explicit && Temporal.Instant.compare(explicit, acceptedAt) <= 0) {
    throw new RangeError('Explicit notification expiresAt must be strictly in the future.');
  }
  const resolved = earliestInstant([fromTtl, explicit]);
  if (resolved) return resolved;
  return acceptedAt.add({ seconds: defaultTtlSeconds });
}

function resolveZonedWallInstant(
  date: Temporal.PlainDate,
  hour: number,
  minute: number,
  timeZone: string,
  boundary: 'start' | 'end',
  strictDstReject: boolean,
): Temporal.Instant {
  const targetDate = hour === 24 ? date.add({ days: 1 }) : date;
  const targetHour = hour === 24 ? 0 : hour;
  const plain = targetDate.toPlainDateTime({ hour: targetHour, minute, second: 0, millisecond: 0 });
  if (strictDstReject) {
    return plain.toZonedDateTime(timeZone, { disambiguation: 'reject' }).toInstant();
  }
  if (boundary === 'end') {
    // End of window resolves to earlier instant on both spring gap and fall overlap so strict
    // cutoffs never overrun closing time.
    return plain.toZonedDateTime(timeZone, { disambiguation: 'earlier' }).toInstant();
  }
  // Start of window: detect gap vs overlap so spring-forward gap resolves 'later' (never opens
  // early) and fall-back overlap resolves 'earlier' (first occurrence).
  const earlier = plain.toZonedDateTime(timeZone, { disambiguation: 'earlier' }).toInstant();
  const later = plain.toZonedDateTime(timeZone, { disambiguation: 'later' }).toInstant();
  if (Temporal.Instant.compare(earlier, later) === 0) {
    return earlier;
  }
  // In a spring-forward gap, `earlier` maps to a wall time before the requested wall time;
  // in a fall-back overlap, both `earlier` and `later` map to the exact requested wall time.
  const earlierPlain = earlier.toZonedDateTimeISO(timeZone).toPlainDateTime();
  const isGap = earlierPlain.hour !== targetHour || earlierPlain.minute !== minute;
  return isGap ? later : earlier;
}

function intersectRanges(
  a: readonly InstantRange[],
  b: readonly InstantRange[],
): InstantRange[] {
  const out: InstantRange[] = [];
  for (const ra of a) {
    for (const rb of b) {
      const start = Temporal.Instant.compare(ra.start, rb.start) >= 0 ? ra.start : rb.start;
      const end = Temporal.Instant.compare(ra.end, rb.end) <= 0 ? ra.end : rb.end;
      if (Temporal.Instant.compare(start, end) < 0) {
        out.push({ start, end });
      }
    }
  }
  return mergeRanges(out);
}

function subtractClosures(
  open: readonly InstantRange[],
  closures: readonly ClosedInstantInterval[],
): InstantRange[] {
  let current = [...open];
  for (const closure of closures) {
    if (Temporal.Instant.compare(closure.start, closure.end) >= 0) continue;
    const next: InstantRange[] = [];
    for (const range of current) {
      if (
        Temporal.Instant.compare(closure.end, range.start) <= 0 ||
        Temporal.Instant.compare(closure.start, range.end) >= 0
      ) {
        next.push(range);
        continue;
      }
      if (Temporal.Instant.compare(range.start, closure.start) < 0) {
        next.push({ start: range.start, end: closure.start });
      }
      if (Temporal.Instant.compare(closure.end, range.end) < 0) {
        next.push({ start: closure.end, end: range.end });
      }
    }
    current = next;
  }
  return mergeRanges(current);
}

function mergeRanges(ranges: readonly InstantRange[]): InstantRange[] {
  if (ranges.length <= 1) return [...ranges];
  const sorted = [...ranges].sort((a, b) => Temporal.Instant.compare(a.start, b.start));
  const merged: InstantRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (Temporal.Instant.compare(curr.start, prev.end) <= 0) {
      const end = Temporal.Instant.compare(curr.end, prev.end) >= 0 ? curr.end : prev.end;
      merged[merged.length - 1] = { start: prev.start, end };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function expandScheduleRanges(
  schedule: DeliveryWindowSchedule,
  now: Temporal.Instant,
  horizonEnd: Temporal.Instant,
): { readonly ok: true; readonly ranges: InstantRange[] } | {
  readonly ok: false;
  readonly reason: string;
} {
  let startZdt: Temporal.ZonedDateTime;
  let endZdt: Temporal.ZonedDateTime;
  try {
    startZdt = now.toZonedDateTimeISO(schedule.timeZone);
    endZdt = horizonEnd.toZonedDateTimeISO(schedule.timeZone);
  } catch (err) {
    return {
      ok: false,
      reason: `Invalid time zone "${schedule.timeZone}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }

  const strict = schedule.strictDstReject === true;
  const firstDay = startZdt.toPlainDate().subtract({ days: 1 });
  const lastDay = endZdt.toPlainDate().add({ days: 1 });
  const rawRanges: InstantRange[] = [];

  for (
    let day = firstDay;
    Temporal.PlainDate.compare(day, lastDay) <= 0;
    day = day.add({ days: 1 })
  ) {
    const dow = day.dayOfWeek as 1 | 2 | 3 | 4 | 5 | 6 | 7;
    for (const interval of schedule.openIntervals) {
      if (interval.dayOfWeek !== dow) continue;
      const startParts = parseWallTime(interval.startTime);
      const endParts = parseWallTime(interval.endTime);
      if (!startParts || !endParts) {
        return {
          ok: false,
          reason: `Malformed wall time in interval (${interval.startTime} - ${interval.endTime}).`,
        };
      }
      const isOvernight = endParts.hour < startParts.hour ||
        (endParts.hour === startParts.hour && endParts.minute < startParts.minute);
      if (endParts.hour === startParts.hour && endParts.minute === startParts.minute) {
        continue; // Zero-length interval skipped
      }
      const endDate = isOvernight ? day.add({ days: 1 }) : day;
      try {
        const start = resolveZonedWallInstant(
          day,
          startParts.hour,
          startParts.minute,
          schedule.timeZone,
          'start',
          strict,
        );
        const end = resolveZonedWallInstant(
          endDate,
          endParts.hour,
          endParts.minute,
          schedule.timeZone,
          'end',
          strict,
        );
        if (Temporal.Instant.compare(start, end) < 0) {
          rawRanges.push({ start, end });
        }
      } catch (err) {
        return {
          ok: false,
          reason: `DST disambiguation rejected: ${
            err instanceof Error ? err.message : String(err)
          }`,
        };
      }
    }
  }

  let ranges = mergeRanges(rawRanges);

  if (schedule.dailyBounds) {
    const bStart = parseWallTime(schedule.dailyBounds.startTime);
    const bEnd = parseWallTime(schedule.dailyBounds.endTime);
    if (!bStart || !bEnd) {
      return { ok: false, reason: 'Malformed dailyBounds wall time.' };
    }
    const boundRanges: InstantRange[] = [];
    for (
      let day = firstDay;
      Temporal.PlainDate.compare(day, lastDay) <= 0;
      day = day.add({ days: 1 })
    ) {
      try {
        const start = resolveZonedWallInstant(
          day,
          bStart.hour,
          bStart.minute,
          schedule.timeZone,
          'start',
          strict,
        );
        const end = resolveZonedWallInstant(
          day,
          bEnd.hour,
          bEnd.minute,
          schedule.timeZone,
          'end',
          strict,
        );
        if (Temporal.Instant.compare(start, end) < 0) {
          boundRanges.push({ start, end });
        }
      } catch (err) {
        return {
          ok: false,
          reason: `DST disambiguation rejected on dailyBounds: ${
            err instanceof Error ? err.message : String(err)
          }`,
        };
      }
    }
    ranges = intersectRanges(ranges, boundRanges);
  }

  if (schedule.closures && schedule.closures.length > 0) {
    ranges = subtractClosures(ranges, schedule.closures);
  }

  return { ok: true, ranges };
}

/**
 * Evaluate one or more intersected delivery schedules (e.g. tenant staffed hours intersected with
 * recipient quiet-hours open windows) at `now`, searching forward up to `horizonEnd` (default 14
 * days or immutable message deadline).
 */
export function evaluateDeliveryWindow(options: {
  readonly now: Temporal.Instant;
  readonly schedules: readonly DeliveryWindowSchedule[];
  readonly expiresAt?: Temporal.Instant;
  readonly maxHorizonDays?: number;
}): DeliveryWindowEvaluation {
  const { now, schedules, expiresAt, maxHorizonDays = DEFAULT_SCHEDULE_HORIZON_DAYS } = options;
  if (schedules.length === 0) {
    return {
      state: 'open',
      windowEnd: expiresAt ?? now.add({ seconds: MAX_PROVIDER_TTL_SECONDS }),
    };
  }

  const maxHorizonInstant = now.add({ hours: maxHorizonDays * 24 });
  const horizonEnd = earliestInstant([expiresAt, maxHorizonInstant]) ?? maxHorizonInstant;
  if (Temporal.Instant.compare(horizonEnd, now) <= 0) {
    return { state: 'closed' };
  }

  let combined: InstantRange[] | null = null;
  for (const schedule of schedules) {
    const expanded = expandScheduleRanges(schedule, now, horizonEnd);
    if (!expanded.ok) {
      return { state: 'invalid_schedule', reason: expanded.reason };
    }
    combined = combined === null ? expanded.ranges : intersectRanges(combined, expanded.ranges);
  }

  const activeRanges = combined ?? [];
  for (const range of activeRanges) {
    if (
      Temporal.Instant.compare(range.start, now) <= 0 &&
      Temporal.Instant.compare(now, range.end) < 0
    ) {
      return { state: 'open', windowEnd: range.end };
    }
  }

  for (const range of activeRanges) {
    if (
      Temporal.Instant.compare(range.start, now) > 0 &&
      Temporal.Instant.compare(range.start, horizonEnd) < 0
    ) {
      return { state: 'closed', nextOpenAt: range.start };
    }
  }

  return { state: 'closed' };
}

/**
 * Compute clamped RFC 8030 / provider push TTL in strictly positive safe integer seconds from the
 * earliest of all active deadlines, subtracting `transitSkewAllowanceSeconds`.
 *
 * Uses `now.until(deadline).total('seconds')` (never nonexistent `Instant#epochSeconds`).
 */
export function computeClampedPushTtl(options: {
  readonly now: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly windowEnd?: Temporal.Instant;
  readonly authorityExpiresAt?: Temporal.Instant;
  readonly transitSkewAllowanceSeconds?: number;
  readonly providerMaxTtlSeconds?: number;
}):
  | { readonly ok: true; readonly ttlSeconds: number; readonly effectiveDeadline: Temporal.Instant }
  | { readonly ok: false; readonly reason: 'ttl_expired' } {
  const {
    now,
    expiresAt,
    windowEnd,
    authorityExpiresAt,
    transitSkewAllowanceSeconds = 0,
    providerMaxTtlSeconds = MAX_PROVIDER_TTL_SECONDS,
  } = options;

  const deadline = earliestInstant([expiresAt, windowEnd, authorityExpiresAt]);
  if (!deadline) {
    return { ok: false, reason: 'ttl_expired' };
  }

  const remainingSeconds = now.until(deadline).total({ unit: 'seconds' });
  const rawTtl = Math.floor(remainingSeconds - transitSkewAllowanceSeconds);
  const clamped = Math.min(rawTtl, providerMaxTtlSeconds);

  if (!Number.isSafeInteger(clamped) || clamped <= 0) {
    return { ok: false, reason: 'ttl_expired' };
  }
  return { ok: true, ttlSeconds: clamped, effectiveDeadline: deadline };
}
