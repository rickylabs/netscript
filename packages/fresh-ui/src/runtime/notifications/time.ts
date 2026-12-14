/** Resolution of a local minute. Ambiguous minutes choose the first occurrence. */
export interface SnoozeTime {
  readonly state: 'future' | 'past' | 'invalid' | 'dst-gap' | 'dst-overlap';
  readonly iso?: string;
  readonly localTime?: string;
}

const minute = /^([01]\d|2[0-3]):[0-5]\d$/;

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

/** ISO wall date and minute, independent of the machine's default zone. */
export function inboxLocalMinute(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Probe both offsets around a transition, including half-hour changes, then round-trip each candidate. */
export function resolveSnoozeTime(
  date: string,
  time: string,
  zone: string,
  now: number = Date.now(),
): SnoozeTime {
  const wall = date + 'T' + time;
  const nominal = Date.parse(wall + 'Z');
  if (
    !minute.test(time) || !Number.isFinite(nominal) ||
    new Date(nominal).toISOString().slice(0, 16) !== wall || !isInboxTimeZone(zone)
  ) return { state: 'invalid' };
  const offsets = new Set([-1, 0, 1].map((day) => {
    const probe = nominal + day * 86400000;
    return Date.parse(inboxLocalMinute(probe, zone) + 'Z') - probe;
  }));
  const candidates = Array.from(offsets, (offset) => nominal - offset).sort((a, b) => a - b);
  const matches = candidates.filter((ms) => inboxLocalMinute(ms, zone) === wall);
  const ms = matches[0] ?? candidates.find((ms) => inboxLocalMinute(ms, zone) > wall);
  if (ms === undefined) return { state: 'invalid' };
  return {
    iso: new Date(ms).toISOString(),
    localTime: inboxLocalMinute(ms, zone),
    state: ms <= now
      ? 'past'
      : matches.length === 0
      ? 'dst-gap'
      : matches.length > 1
      ? 'dst-overlap'
      : 'future',
  };
}

/** Compact elapsed age shared by the feed and device list. */
export function notificationAge(iso: string, now: number = Date.now()): string {
  const mins = Math.floor((now - Date.parse(iso)) / 60000);
  return !Number.isFinite(mins) || mins < 1
    ? 'now'
    : mins < 60
    ? mins + 'm'
    : mins < 1440
    ? Math.floor(mins / 60) + 'h'
    : Math.floor(mins / 1440) + 'd';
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
