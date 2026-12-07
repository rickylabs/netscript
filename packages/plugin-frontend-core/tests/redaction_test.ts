import { assertEquals, assertThrows } from '@std/assert';
import {
  assertNoUnredactedMetadataSecrets,
  ContributionContractError,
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

Deno.test('assertNoUnredactedMetadataSecrets: accepts exact handles and safe metadata without false positives', () => {
  const nullProtoHandle = Object.assign(Object.create(null), {
    __nsSecretHandle: true,
    sentinel: REDACTED_SECRET_SENTINEL,
    isSet: true,
  });
  assertNoUnredactedMetadataSecrets({
    title: 'Workflow Cards',
    tokenRoles: ['surface', 'accent'],
    apiKey: createRedactedSecretHandle(true),
    apiToken: createRedactedSecretHandle(false),
    nested: { clientSecret: nullProtoHandle, authorization: undefined, cookie: '' },
  }, 'cards');

  const cyclic: Record<string, unknown> = {
    label: 'safe',
    apiKey: createRedactedSecretHandle(true),
  };
  cyclic.self = cyclic;
  assertNoUnredactedMetadataSecrets(cyclic, 'cyclic');
});

Deno.test('assertNoUnredactedMetadataSecrets: rejects raw secrets, sensitive keys, and smuggled handles without echoing values', () => {
  const secretToken = 'sk-testsecretvalue9876543210abcdef';
  const bearerToken = 'Bearer abcdefghijklmnopqrstuvwx012345';
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMzQ1In0.signature1234567890';
  const baseHandle = {
    __nsSecretHandle: true,
    sentinel: REDACTED_SECRET_SENTINEL,
    isSet: true,
  };
  const hiddenExtra = { ...baseHandle };
  Object.defineProperty(hiddenExtra, 'digest', { value: secretToken, enumerable: false });
  const symbolExtra = { ...baseHandle, [Symbol('leak')]: secretToken };
  let getterCalls = 0;
  const accessorHandle = { __nsSecretHandle: true, sentinel: REDACTED_SECRET_SENTINEL };
  Object.defineProperty(accessorHandle, 'isSet', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return true;
    },
  });
  const accessorField = {};
  Object.defineProperty(accessorField, 'note', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return secretToken;
    },
  });

  const hostilePayloads: readonly unknown[] = [
    { apiKey: secretToken },
    { apiToken: 'plain-api-token-value' },
    { password: 'hunter2' },
    { token: 'opaque-token' },
    { authorization: bearerToken },
    { 'x-api-key': 'raw-header-key' },
    { 'set-cookie': 'session=abc123' },
    { apiKey: REDACTED_SECRET_SENTINEL },
    { note: `prefix ${secretToken}` },
    { header: bearerToken },
    { jwt },
    { pem: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----' },
    { __secret: true, raw: secretToken },
    { redacted: false, value: secretToken },
    { apiKey: { ...baseHandle, digest: secretToken } },
    { config: { ...baseHandle, extra: secretToken } },
    { config: hiddenExtra },
    { config: symbolExtra },
    { config: accessorHandle },
    { apiKey: { kind: 'redacted-secret', present: true, raw: secretToken } },
    { config: { kind: 'redacted-secret', present: true } },
    accessorField,
  ];

  for (const [index, payload] of hostilePayloads.entries()) {
    const error = assertThrows(
      () => assertNoUnredactedMetadataSecrets(payload, 'acme/catalog/v1'),
      ContributionContractError,
      undefined,
      `hostile case ${index}`,
    );
    assertEquals(error.code, 'invalid-contribution', `hostile case ${index}`);
    assertEquals(error.message.includes(secretToken), false, `secret echoed in case ${index}`);
    assertEquals(error.message.includes(bearerToken), false, `bearer echoed in case ${index}`);
    assertEquals(error.message.includes(jwt), false, `jwt echoed in case ${index}`);
    assertEquals(error.message.includes('hunter2'), false, `password echoed in case ${index}`);
  }
  assertEquals(getterCalls, 0);
});

Deno.test('assertNoUnredactedMetadataSecrets: rejects secret-shaped property keys and never echoes secret keys in errors', () => {
  const ghpToken = 'ghp_1234567890abcdef1234567890abcdef1234';
  const skToken = 'sk-1234567890abcdef1234567890abcdef';
  const opaqueParentKey = 'my secret token with spaces';
  const hexParentKey = '0123456789abcdef0123456789abcdef';

  const keyCases: readonly { readonly label: string; readonly payload: unknown }[] = [
    { label: 'nested secret-shaped key', payload: { keys: { [ghpToken]: 'prod' } } },
    { label: 'secret-shaped key wrapping password', payload: { [ghpToken]: { password: 'x' } } },
    { label: 'secret-shaped key inside array item', payload: { items: [{ [skToken]: 'env' }] } },
    { label: 'top-level secret-shaped key with null', payload: { [ghpToken]: null } },
    {
      label: 'opaque parent key wrapping password',
      payload: { [opaqueParentKey]: { password: 'x' } },
    },
    { label: 'hex parent key wrapping password', payload: { [hexParentKey]: { password: 'x' } } },
  ];

  for (const { label, payload } of keyCases) {
    const error = assertThrows(
      () => assertNoUnredactedMetadataSecrets(payload, 'acme/catalog/v1'),
      ContributionContractError,
      undefined,
      label,
    );
    assertEquals(error.code, 'invalid-contribution', label);
    assertEquals(error.message.includes(ghpToken), false, `${label}: leaked ghpToken`);
    assertEquals(error.message.includes(skToken), false, `${label}: leaked skToken`);
    assertEquals(error.message.includes(opaqueParentKey), false, `${label}: leaked opaque key`);
    assertEquals(error.message.includes(hexParentKey), false, `${label}: leaked hex key`);
    assertEquals(error.message.includes('ghp_1234'), false, `${label}: leaked token prefix`);
    assertEquals(error.message.includes('"x"'), false, `${label}: leaked password value`);
    assertEquals(error.message.includes('<redacted>'), true, `${label}: expected <redacted> path`);
  }
});
