import { assertEquals, assertThrows } from '@std/assert';
import {
  createRedactedSecretHandle,
  isRedactedSecretHandle,
  REDACTED_SECRET_SENTINEL,
  type RedactedSecretHandle,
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
