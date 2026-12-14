/**
 * Pure `Temporal` parser for HTTP `Retry-After` headers (delta-seconds and IMF-fixdate).
 *
 * Zero ambient `Date` or `Date.parse()` calls.
 *
 * @module
 */

const MONTHS: Readonly<Record<string, number>> = {
  Jan: 1,
  Feb: 2,
  Mar: 3,
  Apr: 4,
  May: 5,
  Jun: 6,
  Jul: 7,
  Aug: 8,
  Sep: 9,
  Oct: 10,
  Nov: 11,
  Dec: 12,
};

// IMF-fixdate: "Sun, 06 Nov 1994 08:49:37 GMT"
const IMF_FIXDATE_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

/** Maximum honored `Retry-After` duration in seconds (24 hours). */
export const MAX_RETRY_AFTER_SECONDS: number = 86_400;

/**
 * Parse an HTTP `Retry-After` header value into a bounded non-negative `Temporal.Duration`
 * (clamped to {@linkcode MAX_RETRY_AFTER_SECONDS}), returning `undefined` if missing or malformed.
 */
export function parseRetryAfter(
  headerValue: string | null | undefined,
  now: Temporal.Instant,
): Temporal.Duration | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isSafeInteger(seconds) || seconds < 0) return undefined;
    return Temporal.Duration.from({ seconds: Math.min(seconds, MAX_RETRY_AFTER_SECONDS) });
  }

  const match = IMF_FIXDATE_RE.exec(trimmed);
  if (!match) return undefined;

  const day = Number(match[1]);
  const month = MONTHS[match[2]];
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  try {
    const plain = Temporal.PlainDateTime.from(
      { year, month, day, hour, minute, second },
      { overflow: 'reject' },
    );
    const target = plain.toZonedDateTime('UTC').toInstant();
    const diffMs = Math.min(
      MAX_RETRY_AFTER_SECONDS * 1000,
      Math.max(0, Math.ceil(now.until(target).total({ unit: 'milliseconds' }))),
    );
    return Temporal.Duration.from({ milliseconds: diffMs });
  } catch {
    return undefined;
  }
}
