import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { z } from 'zod';
import {
  assertJsonRoundTrippable,
  defineNotificationContract,
  defineNotificationKind,
  findNotificationKind,
  NotificationContractError,
  validateJsonSchema,
} from '../src/contract/mod.ts';
import {
  defineNotificationActionHandlers,
  defineNotificationProjections,
} from '../src/server/projections.ts';

Deno.test('defineNotificationKind & defineNotificationContract: valid typed contract', () => {
  const bookingConfirmed = defineNotificationKind({
    kind: 'booking.confirmed',
    category: 'bookings',
    severity: 'success',
    payload: z.object({
      bookingId: z.string().min(1),
      customerName: z.string().min(1),
    }),
    actions: {
      accept: {
        label: 'Accept',
        style: 'primary',
        input: z.object({ note: z.string().optional() }),
      },
      decline: {
        label: 'Decline',
        style: 'destructive',
        confirm: true,
      },
    },
  });

  const contract = defineNotificationContract({
    version: 1,
    categories: {
      bookings: {
        label: 'Bookings',
        description: 'Appointment updates',
        defaultChannels: ['in_app', 'push'],
      },
    },
    kinds: [bookingConfirmed],
  });

  assertEquals(contract.version, 1);
  assertEquals(contract.kinds.length, 1);
  const found = findNotificationKind(contract, 'booking.confirmed');
  assert(found !== undefined);
  assertEquals(found.kind, 'booking.confirmed');
  assertEquals(found.category, 'bookings');
  assertEquals(findNotificationKind(contract, 'unknown.kind'), undefined);

  // Verify typed projections & action handlers compile cleanly against the contract
  const projections = defineNotificationProjections(contract, {
    'booking.confirmed': {
      inApp: (payload, ctx) => ({
        title: `Confirmed: ${payload.bookingId}`,
        body: payload.customerName,
        href: `/bookings/${payload.bookingId}?n=${ctx.notificationId}`,
      }),
      push: (payload) => ({
        mode: 'declarative',
        title: `Booking ${payload.bookingId}`,
        navigate: `/bookings/${payload.bookingId}`,
      }),
    },
  });
  assert(typeof projections['booking.confirmed'].inApp === 'function');

  const handlers = defineNotificationActionHandlers(contract, {
    'booking.confirmed': {
      accept: ({ payload, input }) =>
        Promise.resolve({
          summary: `${payload.bookingId}:${input.note ?? 'ok'}`,
        }),
      decline: ({ payload }) => Promise.resolve({ summary: `declined:${payload.bookingId}` }),
    },
  });
  assert(typeof handlers['booking.confirmed']?.accept === 'function');
});

Deno.test('defineNotificationKind: rejects reserved __unknown__ kind at runtime', () => {
  assertThrows(
    () =>
      defineNotificationKind({
        // deno-lint-ignore no-explicit-any
        kind: '__unknown__' as any,
        category: 'c',
        severity: 'info',
        payload: z.object({}),
      }),
    NotificationContractError,
    'reserved',
  );
});

Deno.test('defineNotificationContract: rejects invalid version, duplicate kind, and unknown category', () => {
  const k1 = defineNotificationKind({
    kind: 'a.one',
    category: 'catA',
    severity: 'info',
    payload: z.object({ x: z.number() }),
  });

  assertThrows(
    () =>
      defineNotificationContract({
        version: 0,
        categories: { catA: { label: 'A', defaultChannels: ['in_app'] } },
        kinds: [k1],
      }),
    NotificationContractError,
    'positive integer',
  );

  assertThrows(
    () =>
      defineNotificationContract({
        version: 1.5,
        categories: { catA: { label: 'A', defaultChannels: ['in_app'] } },
        kinds: [k1],
      }),
    NotificationContractError,
    'positive integer',
  );

  assertThrows(
    () =>
      defineNotificationContract({
        version: 1,
        categories: { catA: { label: 'A', defaultChannels: ['in_app'] } },
        kinds: [k1, k1],
      }),
    NotificationContractError,
    'Duplicate',
  );

  assertThrows(
    () =>
      defineNotificationContract({
        version: 1,
        categories: { other: { label: 'Other', defaultChannels: ['in_app'] } },
        // deno-lint-ignore no-explicit-any
        kinds: [k1 as any],
      }),
    NotificationContractError,
    'unknown category',
  );
});

Deno.test('assertJsonRoundTrippable & validateJsonSchema: reject non-JSON values', async () => {
  assertJsonRoundTrippable({ a: 1, b: 'ok', c: [true, null, { nested: 'yes' }] });

  assertThrows(() => assertJsonRoundTrippable(new Date()), NotificationContractError);
  assertThrows(
    () => assertJsonRoundTrippable(Temporal.Instant.from('2026-06-15T10:00:00Z')),
    NotificationContractError,
  );
  assertThrows(() => assertJsonRoundTrippable(Number.NaN), NotificationContractError);
  assertThrows(() => assertJsonRoundTrippable(Number.POSITIVE_INFINITY), NotificationContractError);
  assertThrows(() => assertJsonRoundTrippable(10n), NotificationContractError);
  assertThrows(() => assertJsonRoundTrippable(() => {}), NotificationContractError);

  const valid = await validateJsonSchema(z.object({ id: z.string() }), { id: 'abc' });
  assertEquals(valid, { id: 'abc' });

  await assertRejects(
    () => validateJsonSchema(z.object({ id: z.string() }), { id: 123 }),
    NotificationContractError,
  );
});

Deno.test('browser-safe subpath isolation: ./contract and ./sdk contain zero server/kv/Deno runtime imports', async () => {
  const browserFiles = [
    new URL('../src/contract/mod.ts', import.meta.url),
    new URL('../src/contract/types.ts', import.meta.url),
    new URL('../src/sdk/mod.ts', import.meta.url),
  ];

  for (const fileUrl of browserFiles) {
    const src = await Deno.readTextFile(fileUrl);
    const importLines = src.split('\n').filter((line) => /^\s*(import|export)\s/.test(line));
    const joinedImports = importLines.join('\n');
    assert(!joinedImports.includes('@netscript/kv'), `${fileUrl} must not import @netscript/kv`);
    assert(
      !joinedImports.includes('@netscript/telemetry'),
      `${fileUrl} must not import @netscript/telemetry`,
    );
    assert(!joinedImports.includes('../server/'), `${fileUrl} must not import ../server/`);
    assert(!joinedImports.includes('../adapters/'), `${fileUrl} must not import ../adapters/`);
    const codeWithoutBlockComments = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert(
      !codeWithoutBlockComments.includes('Deno.'),
      `${fileUrl} must not call Deno.* APIs`,
    );
  }
});
