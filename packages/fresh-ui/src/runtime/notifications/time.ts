/** Value representing an instant: epoch milliseconds or a `Temporal.Instant`-compatible object. */
export type InboxInstantLike = number | { readonly epochMilliseconds: number };

/** Clock function returning an epoch millisecond number or `Temporal.Instant`. */
export type InboxClockFn = () => InboxInstantLike;

/** Overridable UI labels for multilingual notification inbox surfaces. */
export interface NotificationLabels {
  readonly today?: string;
  readonly yesterday?: string;
  readonly justNow?: string;
  readonly minutesAgo?: (minutes: number) => string;
  readonly hoursAgo?: (hours: number) => string;
  readonly daysAgo?: (days: number) => string;
  readonly offline?: string;
  readonly reconnecting?: string;
  readonly rollbackError?: string;
  readonly loadError?: string;
  readonly loadMoreError?: string;
  readonly retry?: string;
  readonly loadMore?: string;
  readonly loading?: string;
  readonly emptyAll?: string;
  readonly emptyTab?: (tab: string) => string;
  readonly unread?: string;
  readonly expired?: string;
  readonly unknownTitle?: string;
  readonly unknownBody?: string;
  readonly snoozedUntil?: string;
  readonly markRead?: string;
  readonly markUnread?: string;
  readonly archive?: string;
  readonly unarchive?: string;
  readonly unsnooze?: string;
  readonly inAppChannel?: string;
  readonly pushChannel?: string;
  readonly snoozeTitle?: string;
  readonly snoozeOneHour?: string;
  readonly snoozeLaterToday?: string;
  readonly snoozeTomorrowMorning?: string;
  readonly snoozeNextWeek?: string;
  readonly snoozeCancel?: string;
  readonly snoozeSubmit?: string;
  readonly snoozeTimeLabel?: string;
  readonly snoozeTimeZoneLabel?: string;
  readonly snoozeChooseDate?: (date: string) => string;
  readonly snoozePastNotice?: string;
  readonly snoozeInvalidNotice?: string;
  readonly snoozeDstGapNotice?: (localTime: string) => string;
  readonly snoozeDstOverlapNotice?: string;
  readonly preferencesTab?: string;
  readonly devicesTab?: string;
}

/** Resolution of a local minute. Ambiguous minutes choose the first occurrence. */
export interface SnoozeTime {
  readonly state: 'future' | 'past' | 'invalid' | 'dst-gap' | 'dst-overlap';
  readonly iso?: string;
  readonly localTime?: string;
}

interface TemporalInstantApi {
  readonly epochMilliseconds: number;
  toString(options?: { readonly fractionalSecondDigits?: number }): string;
  toZonedDateTimeISO(timeZone: string): {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
    readonly epochMilliseconds: number;
    toPlainDate(): { toString(): string };
    toPlainDateTime(): { toString(): string };
    toInstant(): TemporalInstantApi;
  };
}

interface TemporalRuntimeApi {
  readonly Now: { readonly instant: () => TemporalInstantApi };
  readonly Instant: {
    readonly from: (iso: string) => TemporalInstantApi;
    readonly fromEpochMilliseconds: (ms: number) => TemporalInstantApi;
  };
  readonly PlainDate: {
    readonly from: (iso: string) => {
      add(duration: { readonly days: number }): { toString(): string };
      toString(): string;
    };
  };
  readonly PlainDateTime: {
    readonly from: (iso: string) => {
      toZonedDateTime(
        timeZone: string,
        options?: { readonly disambiguation?: 'compatible' | 'earlier' | 'later' | 'reject' },
      ): {
        readonly epochMilliseconds: number;
        toPlainDateTime(): { toString(): string };
        toInstant(): TemporalInstantApi;
      };
      toString(): string;
    };
  };
}

function isTemporalRuntimeApi(value: unknown): value is TemporalRuntimeApi {
  if (typeof value !== 'object' || value === null) return false;
  const instant = Reflect.get(value, 'Instant');
  return typeof instant === 'object' && instant !== null &&
    typeof Reflect.get(instant, 'from') === 'function';
}

function getTemporal(): TemporalRuntimeApi | undefined {
  const candidate: unknown = Reflect.get(globalThis, 'Temporal');
  return isTemporalRuntimeApi(candidate) ? candidate : undefined;
}

const minutePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const plainDatePattern = /^\d{4}-\d{2}-\d{2}$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

/** Convert an epoch ms number, `Temporal.Instant`, or ISO instant string to epoch milliseconds. */
export function inboxEpochMs(value: InboxInstantLike | string): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const temporal = getTemporal();
    if (temporal) {
      try {
        return temporal.Instant.from(value).epochMilliseconds;
      } catch {
        // Fall through to Date.parse for non-strict ISO strings if any
      }
    }
    return Date.parse(value);
  }
  return value.epochMilliseconds;
}

/** Resolve the current instant in epoch ms via `Temporal.Now.instant()` or an injected clock. */
export function inboxNowMs(now?: InboxInstantLike | InboxClockFn): number {
  if (typeof now === 'function') return inboxEpochMs(now());
  if (now !== undefined) return inboxEpochMs(now);
  const temporal = getTemporal();
  return temporal ? temporal.Now.instant().epochMilliseconds : Date.now();
}

/** Format an instant as a canonical UTC ISO-8601 string using `Temporal.Instant` when available. */
export function inboxInstantIso(value: InboxInstantLike): string {
  const ms = inboxEpochMs(value);
  const temporal = getTemporal();
  if (temporal) {
    return temporal.Instant.fromEpochMilliseconds(Math.trunc(ms)).toString({
      fractionalSecondDigits: 3,
    });
  }
  return new Date(ms).toISOString();
}

/** Only named zones are portable between the picker and server. */
export function isInboxTimeZone(zone: string): boolean {
  if (!zone || /^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** ISO wall date and minute (`YYYY-MM-DDTHH:MM`), independent of the machine's default zone. */
export function inboxLocalMinute(value: InboxInstantLike, timeZone: string): string {
  const ms = inboxEpochMs(value);
  const temporal = getTemporal();
  if (temporal) {
    try {
      const zdt = temporal.Instant.fromEpochMilliseconds(Math.trunc(ms)).toZonedDateTimeISO(
        timeZone,
      );
      return `${pad4(zdt.year)}-${pad2(zdt.month)}-${pad2(zdt.day)}T${pad2(zdt.hour)}:${
        pad2(zdt.minute)
      }`;
    } catch {
      // Fall through to Intl fallback for any exotic zone handling
    }
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** ISO calendar date (`YYYY-MM-DD`) in an explicit IANA time zone (defaults to host zone). */
export function inboxLocalDate(value: InboxInstantLike, timeZone?: string): string {
  const zone = timeZone && isInboxTimeZone(timeZone)
    ? timeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
  return inboxLocalMinute(value, zone).slice(0, 10);
}

/** Add signed calendar days to a `YYYY-MM-DD` plain date using `Temporal.PlainDate` when available. */
export function inboxAddDays(plainDate: string, days: number): string {
  const temporal = getTemporal();
  if (temporal) {
    return temporal.PlainDate.from(plainDate).add({ days }).toString();
  }
  const ms = Date.parse(`${plainDate}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Resolve a local wall date + minute in an explicit IANA time zone.
 * Uses `Temporal.PlainDateTime.toZonedDateTime` when available:
 * - Spring-forward DST gaps resolve to `'later'` (`state: 'dst-gap'`).
 * - Fall-back DST overlaps resolve to `'earlier'` (`state: 'dst-overlap'`).
 */
export function resolveSnoozeTime(
  date: string,
  time: string,
  zone: string,
  now?: InboxInstantLike,
): SnoozeTime {
  const nowMs = inboxNowMs(now);
  if (!plainDatePattern.test(date) || !minutePattern.test(time) || !isInboxTimeZone(zone)) {
    return { state: 'invalid' };
  }
  const wall = `${date}T${time}`;
  const temporal = getTemporal();
  if (temporal) {
    try {
      const pdt = temporal.PlainDateTime.from(wall);
      if (pdt.toString().slice(0, 16) !== wall) return { state: 'invalid' };
      const earlier = pdt.toZonedDateTime(zone, { disambiguation: 'earlier' });
      const later = pdt.toZonedDateTime(zone, { disambiguation: 'later' });
      const earlierWall = earlier.toPlainDateTime().toString().slice(0, 16);
      const laterWall = later.toPlainDateTime().toString().slice(0, 16);
      const isGap = earlierWall !== wall && laterWall !== wall;
      const isOverlap = !isGap && earlier.epochMilliseconds !== later.epochMilliseconds;
      const chosen = isGap ? later : earlier;
      const chosenMs = chosen.epochMilliseconds;
      return {
        iso: chosen.toInstant().toString({ fractionalSecondDigits: 3 }),
        localTime: chosen.toPlainDateTime().toString().slice(0, 16),
        state: chosenMs <= nowMs
          ? 'past'
          : isGap
          ? 'dst-gap'
          : isOverlap
          ? 'dst-overlap'
          : 'future',
      };
    } catch {
      return { state: 'invalid' };
    }
  }

  const nominal = Date.parse(wall + 'Z');
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 16) !== wall) {
    return { state: 'invalid' };
  }
  const offsets = new Set([-1, 0, 1].map((day) => {
    const probe = nominal + day * 86_400_000;
    return Date.parse(inboxLocalMinute(probe, zone) + 'Z') - probe;
  }));
  const candidates = Array.from(offsets, (offset) => nominal - offset).sort((a, b) => a - b);
  const matches = candidates.filter((ms) => inboxLocalMinute(ms, zone) === wall);
  const ms = matches[0] ?? candidates.find((candidate) => inboxLocalMinute(candidate, zone) > wall);
  if (ms === undefined) return { state: 'invalid' };
  return {
    iso: new Date(ms).toISOString(),
    localTime: inboxLocalMinute(ms, zone),
    state: ms <= nowMs
      ? 'past'
      : matches.length === 0
      ? 'dst-gap'
      : matches.length > 1
      ? 'dst-overlap'
      : 'future',
  };
}

/** Compact elapsed age shared by the feed and device list, with optional localized formatters. */
export function notificationAge(
  iso: string,
  now?: InboxInstantLike,
  labels?: Pick<NotificationLabels, 'justNow' | 'minutesAgo' | 'hoursAgo' | 'daysAgo'>,
): string {
  const mins = Math.floor((inboxNowMs(now) - inboxEpochMs(iso)) / 60_000);
  if (!Number.isFinite(mins) || mins < 1) return labels?.justNow ?? 'now';
  if (mins < 60) return labels?.minutesAgo ? labels.minutesAgo(mins) : `${mins}m`;
  if (mins < 1440) {
    const hours = Math.floor(mins / 60);
    return labels?.hoursAgo ? labels.hoursAgo(hours) : `${hours}h`;
  }
  const days = Math.floor(mins / 1440);
  return labels?.daysAgo ? labels.daysAgo(days) : `${days}d`;
}

/**
 * Group key (`YYYY-MM-DD`) and localized display heading (`Today` / `Yesterday` / medium date)
 * computed strictly in an explicit IANA `timeZone` rather than the browser's implicit local zone.
 */
export function inboxGroupDateLabel(
  iso: string,
  options: {
    readonly now?: InboxInstantLike;
    readonly timeZone?: string;
    readonly locale?: string;
    readonly labels?: Pick<NotificationLabels, 'today' | 'yesterday'>;
  } = {},
): { readonly key: string; readonly label: string } {
  const zone = options.timeZone && isInboxTimeZone(options.timeZone)
    ? options.timeZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const nowMs = inboxNowMs(options.now);
  const itemMs = inboxEpochMs(iso);
  const todayKey = inboxLocalDate(nowMs, zone);
  const yesterdayKey = inboxAddDays(todayKey, -1);
  const key = inboxLocalDate(itemMs, zone);
  if (key === todayKey) {
    return { key, label: options.labels?.today ?? 'Today' };
  }
  if (key === yesterdayKey) {
    return { key, label: options.labels?.yesterday ?? 'Yesterday' };
  }
  const formatted = new Intl.DateTimeFormat(options.locale, {
    dateStyle: 'medium',
    timeZone: zone,
  }).format(itemMs);
  return { key, label: formatted };
}

/** Format an ISO instant in an explicit IANA `timeZone` and `locale` (e.g. snooze chips). */
export function formatInboxDateTime(
  iso: string,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  const zone = options.timeZone && isInboxTimeZone(options.timeZone) ? options.timeZone : undefined;
  return new Intl.DateTimeFormat(options.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(zone ? { timeZone: zone } : {}),
  }).format(inboxEpochMs(iso));
}

/**
 * Defense-in-depth URL guard for browser notification links and avatars.
 * Accepts `https:` URLs and same-origin relative/absolute URLs without embedded credentials;
 * rejects `javascript:`, `data:`, `blob:`, `vbscript:`, and malformed URLs.
 */
export function safeNotificationUrl(
  raw: string | null | undefined,
  baseOrigin: string | undefined = typeof globalThis.location?.origin === 'string' &&
      globalThis.location.origin !== 'null'
    ? globalThis.location.origin
    : undefined,
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('//')) return undefined;
  try {
    const resolved = baseOrigin
      ? new URL(trimmed, baseOrigin)
      : trimmed.startsWith('/')
      ? new URL(trimmed, 'https://notifications.local')
      : new URL(trimmed);
    if (resolved.username || resolved.password) return undefined;
    if (resolved.protocol === 'https:') {
      return trimmed.startsWith('/') && !baseOrigin
        ? `${resolved.pathname}${resolved.search}${resolved.hash}`
        : resolved.href;
    }
    if (
      resolved.protocol === 'http:' &&
      baseOrigin &&
      resolved.origin === new URL(baseOrigin).origin
    ) {
      return resolved.href;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
