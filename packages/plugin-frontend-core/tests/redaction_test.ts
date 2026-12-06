import { assertEquals, assertThrows } from '@std/assert';
import {
  createRedactedSecretHandle,
  isRedactedSecretHandle,
  REDACTED_SECRET_SENTINEL,
  type RedactedSecretHandle,
  snapshotRedactedSecretHandle,
} from '../mod.ts';
import type { Equals } from './fixtures.ts';

// The handle type has exactly three fields: no digest, fingerprint, hash, or value slot exists.
const handleKeysAreClosed: Equals<
  keyof RedactedSecretHandle,
  '__nsSecretHandle' | 'sentinel' | 'isSet'
> = true;
// The factory accepts presence, not the secret.
const factoryTakesOnlyPresence: Equals<
  Parameters<typeof createRedactedSecretHandle>,
  [isSet: boolean]
> = true;

const SAMPLE_VALUES = ['zq-9F#k2!w', 'correct-horse-battery-staple', 'x'.repeat(4096), 'üñíçødé'];

Deno.test('RedactedSecretHandle: the type and the factory admit no secret-derived field', () => {
  assertEquals([handleKeysAreClosed, factoryTakesOnlyPresence], [true, true]);
});

Deno.test('createRedactedSecretHandle: different stored values produce byte-identical handles', () => {
  const serialized = new Set(
    SAMPLE_VALUES.map((value) => JSON.stringify(createRedactedSecretHandle(value.length > 0))),
  );
  assertEquals([...serialized], [
    `{"__nsSecretHandle":true,"sentinel":"${REDACTED_SECRET_SENTINEL}","isSet":true}`,
  ]);
  for (const value of SAMPLE_VALUES) {
    assertEquals(JSON.stringify(createRedactedSecretHandle(true)).includes(value), false);
  }
});

Deno.test('createRedactedSecretHandle: only presence distinguishes handles', () => {
  const set = createRedactedSecretHandle(true);
  const unset = createRedactedSecretHandle(false);
  assertEquals(Reflect.ownKeys(set).sort(), ['__nsSecretHandle', 'isSet', 'sentinel']);
  assertEquals({ ...set, isSet: false }, unset);
});

Deno.test('createRedactedSecretHandle: the handle is frozen, so no digest can be attached later', () => {
  const handle = createRedactedSecretHandle(true);
  assertEquals(Object.isFrozen(handle), true);
  assertThrows(() => {
    (handle as unknown as Record<string, unknown>).digest = 'sha256:…';
  }, TypeError);
  assertEquals(isRedactedSecretHandle(handle), true);
});

Deno.test('isRedactedSecretHandle: accepts exact plain handles, including null-prototype ones', () => {
  assertEquals(
    isRedactedSecretHandle({
      __nsSecretHandle: true,
      sentinel: REDACTED_SECRET_SENTINEL,
      isSet: false,
    }),
    true,
  );
  const bare = Object.assign(Object.create(null), {
    __nsSecretHandle: true,
    sentinel: REDACTED_SECRET_SENTINEL,
    isSet: true,
  });
  assertEquals(isRedactedSecretHandle(bare), true);
});

Deno.test('negative control: handle-shaped objects that could leak or impersonate are rejected', () => {
  const base = { __nsSecretHandle: true, sentinel: REDACTED_SECRET_SENTINEL, isSet: true };
  const hidden = { ...base };
  Object.defineProperty(hidden, 'fingerprint', { value: 'ab12', enumerable: false });
  const symbolSmuggled = { ...base, [Symbol('value')]: 'leak' };
  class HandleLike {
    readonly __nsSecretHandle = true;
    readonly sentinel = REDACTED_SECRET_SENTINEL;
    readonly isSet = true;
  }
  const rejected: readonly unknown[] = [
    { ...base, digest: 'sha256:9f86d081' },
    { ...base, fingerprint: 'ab12' },
    { ...base, value: 'leak' },
    hidden,
    symbolSmuggled,
    new HandleLike(),
    { ...base, sentinel: 'other' },
    { ...base, isSet: 'yes' },
    { ...base, __nsSecretHandle: 'true' },
    { sentinel: REDACTED_SECRET_SENTINEL, isSet: true },
    [true, REDACTED_SECRET_SENTINEL, true],
    REDACTED_SECRET_SENTINEL,
    null,
    undefined,
  ];
  for (const [index, value] of rejected.entries()) {
    assertEquals(isRedactedSecretHandle(value), false, `case ${index}`);
  }
});

Deno.test('createRedactedSecretHandle: a non-boolean is rejected without echoing the value', () => {
  for (const value of [...SAMPLE_VALUES, 1, null, undefined, {}, new Boolean(true)]) {
    const error = assertThrows(
      () => createRedactedSecretHandle(value as unknown as boolean),
      TypeError,
    );
    if (typeof value === 'string') assertEquals(error.message.includes(value), false);
    assertEquals(error.message, 'isSet must be a boolean');
  }
});

Deno.test('isRedactedSecretHandle: accessors and non-enumerable fields are rejected without invoking getters', () => {
  let reads = 0;
  const getterHandle = { __nsSecretHandle: true, sentinel: REDACTED_SECRET_SENTINEL };
  Object.defineProperty(getterHandle, 'isSet', {
    enumerable: true,
    get(): boolean {
      reads += 1;
      return true;
    },
  });
  const hiddenIsSet = { __nsSecretHandle: true, sentinel: REDACTED_SECRET_SENTINEL };
  Object.defineProperty(hiddenIsSet, 'isSet', { value: true, enumerable: false });
  assertEquals(isRedactedSecretHandle(getterHandle), false);
  assertEquals(isRedactedSecretHandle(hiddenIsSet), false);
  assertEquals(reads, 0);
});

Deno.test('snapshotRedactedSecretHandle: serializes a fresh canonical handle, never the received object', () => {
  const received = { isSet: true, sentinel: REDACTED_SECRET_SENTINEL, __nsSecretHandle: true };
  const snapshot = snapshotRedactedSecretHandle(received);
  assertEquals(snapshot === (received as unknown), false);
  assertEquals(Object.isFrozen(snapshot), true);
  assertEquals(
    JSON.stringify(snapshot),
    `{"__nsSecretHandle":true,"sentinel":"${REDACTED_SECRET_SENTINEL}","isSet":true}`,
  );
  received.isSet = false;
  assertEquals(snapshot.isSet, true);

  const leaky = { ...received, digest: SAMPLE_VALUES[0] };
  const error = assertThrows(() => snapshotRedactedSecretHandle(leaky), TypeError);
  assertEquals(error.message.includes(SAMPLE_VALUES[0]), false);
});
