import { assertEquals, assertThrows } from '@std/assert';
import {
  computeClampedPushTtl,
  type DeliveryWindowSchedule,
  evaluateDeliveryWindow,
  parseRetryAfter,
  resolveImmutableDeadline,
} from '../src/domain/delivery/mod.ts';

const ZURICH_STAFFED_SCHEDULE: DeliveryWindowSchedule = {
  timeZone: 'Europe/Zurich',
  openIntervals: [
    // Mon-Fri 08:00-18:00
    { dayOfWeek: 1, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 2, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 3, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 4, startTime: '08:00', endTime: '18:00' },
    { dayOfWeek: 5, startTime: '08:00', endTime: '18:00' },
  ],
};

Deno.test('resolveImmutableDeadline: rejects calendar Duration units (days/weeks/months/years)', () => {
  const now = Temporal.Instant.from('2026-06-15T10:00:00Z');

  for (
    const dur of [
      Temporal.Duration.from({ days: 1 }),
      Temporal.Duration.from({ weeks: 1 }),
      Temporal.Duration.from({ months: 1 }),
      Temporal.Duration.from({ years: 1 }),
    ]
  ) {
    assertThrows(
      () => resolveImmutableDeadline(now, { ttl: dur }),
      RangeError,
      'calendar units',
    );
  }

  // Exact clock-time units succeed
  const deadline = resolveImmutableDeadline(now, { ttl: Temporal.Duration.from({ hours: 2 }) });
  assertEquals(deadline.toString(), '2026-06-15T12:00:00Z');

  // Minimum of ttl and expiresAt is selected
  const earlier = resolveImmutableDeadline(now, {
    ttl: Temporal.Duration.from({ hours: 5 }),
    expiresAt: Temporal.Instant.from('2026-06-15T11:00:00Z'),
  });
  assertEquals(earlier.toString(), '2026-06-15T11:00:00Z');
});

Deno.test('computeClampedPushTtl: recomputes remaining seconds and returns ttl_expired once expired', () => {
  const created = Temporal.Instant.from('2026-06-15T10:00:00Z');
  const expiresAt = created.add({ seconds: 120 });

  const t1 = computeClampedPushTtl({
    now: created.add({ seconds: 30 }),
    expiresAt,
  });
  assertEquals(t1.ok, true);
  if (t1.ok) assertEquals(t1.ttlSeconds, 90);

  // Transit skew allowance reduces TTL further
  const t2 = computeClampedPushTtl({
    now: created.add({ seconds: 30 }),
    expiresAt,
    transitSkewAllowanceSeconds: 15,
  });
  assertEquals(t2.ok, true);
  if (t2.ok) assertEquals(t2.ttlSeconds, 75);

  // Clamps to earliest of expiresAt, windowEnd, authorityExpiresAt
  const t3 = computeClampedPushTtl({
    now: created.add({ seconds: 30 }),
    expiresAt,
    windowEnd: created.add({ seconds: 60 }),
  });
  assertEquals(t3.ok, true);
  if (t3.ok) assertEquals(t3.ttlSeconds, 30);

  // Expired returns { ok: false, reason: 'ttl_expired' }
  const exp1 = computeClampedPushTtl({ now: created.add({ seconds: 120 }), expiresAt });
  assertEquals(exp1.ok, false);
  const exp2 = computeClampedPushTtl({
    now: created.add({ seconds: 110 }),
    expiresAt,
    transitSkewAllowanceSeconds: 15,
  });
  assertEquals(exp2.ok, false);
});

Deno.test('evaluateDeliveryWindow: Friday evening defers to Monday 08:00 across Zurich DST (2026 & 2027)', () => {
  // 2026-03-27 (Fri) 19:00 CET (+01:00) = 18:00Z
  // DST spring-forward happens Sunday 2026-03-29 02:00 -> 03:00 (+02:00)
  // Monday 2026-03-30 08:00 CEST (+02:00) = 06:00Z!
  const res2026Spring = evaluateDeliveryWindow({
    now: Temporal.Instant.from('2026-03-27T18:00:00Z'),
    schedules: [ZURICH_STAFFED_SCHEDULE],
  });
  assertEquals(res2026Spring.state, 'closed');
  if (res2026Spring.state === 'closed') {
    assertEquals(res2026Spring.nextOpenAt?.toString(), '2026-03-30T06:00:00Z');
  }

  // 2026-10-23 (Fri) 19:00 CEST (+02:00) = 17:00Z
  // DST fall-back happens Sunday 2026-10-25 03:00 -> 02:00 (+01:00)
  // Monday 2026-10-26 08:00 CET (+01:00) = 07:00Z!
  const res2026Fall = evaluateDeliveryWindow({
    now: Temporal.Instant.from('2026-10-23T17:00:00Z'),
    schedules: [ZURICH_STAFFED_SCHEDULE],
  });
  assertEquals(res2026Fall.state, 'closed');
  if (res2026Fall.state === 'closed') {
    assertEquals(res2026Fall.nextOpenAt?.toString(), '2026-10-26T07:00:00Z');
  }

  // 2027-03-26 (Fri) -> 2027-03-29 (Mon 08:00 CEST = 06:00Z)
  const res2027Spring = evaluateDeliveryWindow({
    now: Temporal.Instant.from('2027-03-26T18:30:00Z'),
    schedules: [ZURICH_STAFFED_SCHEDULE],
  });
  assertEquals(res2027Spring.state, 'closed');
  if (res2027Spring.state === 'closed') {
    assertEquals(res2027Spring.nextOpenAt?.toString(), '2027-03-29T06:00:00Z');
  }

  // 2027-10-29 (Fri) -> 2027-11-01 (Mon 08:00 CET = 07:00Z)
  const res2027Fall = evaluateDeliveryWindow({
    now: Temporal.Instant.from('2027-10-29T17:30:00Z'),
    schedules: [ZURICH_STAFFED_SCHEDULE],
  });
  assertEquals(res2027Fall.state, 'closed');
  if (res2027Fall.state === 'closed') {
    assertEquals(res2027Fall.nextOpenAt?.toString(), '2027-11-01T07:00:00Z');
  }
});

Deno.test('evaluateDeliveryWindow: skips holiday closures and respects dailyBounds across 14-day horizon', () => {
  const scheduleWithClosure: DeliveryWindowSchedule = {
    ...ZURICH_STAFFED_SCHEDULE,
    closures: [
      {
        start: Temporal.Instant.from('2026-06-14T22:00:00Z'), // Mon 00:00 CEST
        end: Temporal.Instant.from('2026-06-18T22:00:00Z'), // Fri 00:00 CEST
      },
    ],
    dailyBounds: { startTime: '09:00', endTime: '17:00' },
  };

  // Monday 2026-06-15 10:00 CEST (08:00Z) -> must defer to Friday 2026-06-19 09:00 CEST (07:00Z)
  const res = evaluateDeliveryWindow({
    now: Temporal.Instant.from('2026-06-15T08:00:00Z'),
    schedules: [scheduleWithClosure],
  });
  assertEquals(res.state, 'closed');
  if (res.state === 'closed') {
    assertEquals(res.nextOpenAt?.toString(), '2026-06-19T07:00:00Z');
  }

  // Intersecting staffed schedule with user daytime open window (07:00-22:00)
  const userOpenSchedule: DeliveryWindowSchedule = {
    timeZone: 'Europe/Zurich',
    openIntervals: [
      { dayOfWeek: 1, startTime: '07:00', endTime: '22:00' },
      { dayOfWeek: 2, startTime: '07:00', endTime: '22:00' },
      { dayOfWeek: 3, startTime: '07:00', endTime: '22:00' },
      { dayOfWeek: 4, startTime: '07:00', endTime: '22:00' },
      { dayOfWeek: 5, startTime: '07:00', endTime: '22:00' },
    ],
  };

  // 2026-06-15 14:00 CEST (12:00Z) inside both schedules -> open until 18:00 CEST (16:00Z)
  const openRes = evaluateDeliveryWindow({
    now: Temporal.Instant.from('2026-06-15T12:00:00Z'),
    schedules: [ZURICH_STAFFED_SCHEDULE, userOpenSchedule],
  });
  assertEquals(openRes.state, 'open');
  if (openRes.state === 'open') {
    assertEquals(openRes.windowEnd.toString(), '2026-06-15T16:00:00Z');
  }
});

Deno.test('parseRetryAfter: parses numeric seconds and IMF-fixdate HTTP dates safely', () => {
  const now = Temporal.Instant.from('2026-06-15T10:00:00Z');

  assertEquals(parseRetryAfter('120', now)?.total({ unit: 'seconds' }), 120);
  assertEquals(parseRetryAfter('0', now)?.total({ unit: 'seconds' }), 0);
  assertEquals(parseRetryAfter('-5', now), undefined);
  assertEquals(
    parseRetryAfter('Mon, 15 Jun 2026 10:05:30 GMT', now)?.total({ unit: 'seconds' }),
    330,
  );
  // Past HTTP-date clamps to 0s
  assertEquals(
    parseRetryAfter('Mon, 15 Jun 2026 09:00:00 GMT', now)?.total({ unit: 'seconds' }),
    0,
  );
  assertEquals(parseRetryAfter('not-a-date', now), undefined);
  assertEquals(parseRetryAfter(null, now), undefined);
});
