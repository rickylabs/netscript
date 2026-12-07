import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  A2uiFunctionCallError,
  assertNoUnredactedSecrets,
  BASIC_CATALOG_COMPONENTS,
  BASIC_CATALOG_FUNCTIONS,
  createBasicCatalogFunctionRuntime,
  createOriginCheckedLinkPolicy,
  createRendererFunctionCalls,
  createRendererToAgentProcessor,
  isRedactedSecretHandle,
} from '../src/a2ui/mod.ts';

Deno.test('Basic Catalog v1.0 exposes all 18 components and executes all 14 functions accurately', () => {
  assertEquals(Object.keys(BASIC_CATALOG_COMPONENTS).length, 18);
  assertEquals(Object.keys(BASIC_CATALOG_FUNCTIONS).length, 14);
  assertEquals(
    (BASIC_CATALOG_COMPONENTS.Text?.properties?.variant as { enum?: string[] })?.enum,
    ['caption', 'body'],
  );

  const opened: string[] = [];
  const policy = createOriginCheckedLinkPolicy({
    privilegedOrigins: ['https://workflows.acme.example'],
  });
  const rt = createBasicCatalogFunctionRuntime({
    linkPolicy: policy,
    onOpenUrl: (url) => opened.push(url),
    locale: 'en-US',
  });
  const ctx = { dataModel: { user: { name: 'Ada' }, count: 3 } };

  // Validation functions (5)
  assertEquals((rt.invoke('required', { value: 'ok' }, ctx) as { valid: boolean }).valid, true);
  assertEquals((rt.invoke('required', { value: '   ' }, ctx) as { valid: boolean }).valid, false);
  assertEquals(
    (rt.invoke('regex', { value: 'inc-401', pattern: '^inc-[0-9]+$' }, ctx) as { valid: boolean })
      .valid,
    true,
  );
  assertEquals(
    (rt.invoke('regex', { value: 'bad', pattern: '^inc-[0-9]+$' }, ctx) as { valid: boolean })
      .valid,
    false,
  );
  // Linear-time Thompson NFA: all exponential & polynomial ReDoS attacks run in milliseconds
  const t0 = performance.now();
  for (
    const [redos, input] of [
      ['^(a+)+$', 'a'.repeat(511) + '!'],
      ['((a+))+$', 'a'.repeat(511) + '!'],
      ['(?:(a+))+$', 'a'.repeat(511) + '!'],
      ['(a|a)+$', 'a'.repeat(511) + '!'],
      ['(\\w|a)+$', 'a'.repeat(511) + '!'],
      ['^(a?a?)+$', 'a'.repeat(511) + '!'],
      ['^(aa?)+$', 'a'.repeat(511) + '!'],
      ['^(?:\\w\\w?)+$', 'a'.repeat(511) + '!'],
      ['^a*a*a*a*a*a*a*a*!$', 'a'.repeat(512)],
      ['^(a{0,1}a)+$', 'a'.repeat(511) + '!'],
      ['^(?:\\s?\\s)+x$', ' '.repeat(512)],
      ['^(?:a?){1,100}a{100}$', 'a'.repeat(99)],
      ['\\w*a\\w*a\\w*!', 'a'.repeat(512)],
      ['[\\s\\S]*a[\\s\\S]*a[\\s\\S]*!', 'a'.repeat(512)],
      ['\\w*()\\w*()\\w*!', 'a'.repeat(512)],
      ['\\w*(?:a{0})\\w*(?:a{0})\\w*!', 'a'.repeat(512)],
      ['(?:\\w*a\\w*a\\w*!|b)', 'a'.repeat(512)],
      ['\\w*a?a\\w*a?a\\w*a?a?a!', 'a'.repeat(512)],
      ['😀*😀*😀*!', '😀'.repeat(256)],
      ['^' + 'a?'.repeat(30) + 'a{30}$', 'a'.repeat(29)],
    ] as const
  ) {
    assertEquals(
      (rt.invoke('regex', { value: input, pattern: redos }, ctx) as { valid: boolean }).valid,
      false,
    );
  }
  assert(
    performance.now() - t0 < 500,
    'Expected linear-time Thompson NFA across all ReDoS vectors',
  );
  // Practical patterns (email, IPv4, slug) work cleanly
  assertEquals(
    (rt.invoke('regex', {
      value: 'ada@acme.example',
      pattern: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
    }, ctx) as { valid: boolean }).valid,
    true,
  );
  assertEquals(
    (rt.invoke(
      'regex',
      { value: '192.168.1.42', pattern: '^(?:\\d{1,3}\\.){3}\\d{1,3}$' },
      ctx,
    ) as {
      valid: boolean;
    }).valid,
    true,
  );
  assertEquals(
    (rt.invoke('regex', { value: 'hello-world-1', pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' }, ctx) as {
      valid: boolean;
    }).valid,
    true,
  );
  assertEquals(
    (rt.invoke('regex', { value: '😀', pattern: '^\\uD83D\\uDE00$' }, ctx) as {
      valid: boolean;
    }).valid,
    true,
  );
  assertEquals(
    (rt.invoke('regex', { value: 'a'.repeat(513), pattern: '^[a-z]+$' }, ctx) as {
      valid: boolean;
      code?: string;
    }).code,
    'INPUT_TOO_LONG',
  );
  assertThrows(() => rt.invoke('regex', { value: 'aa', pattern: '(a)\\1' }, ctx));
  assertThrows(() => rt.invoke('regex', { value: 'ab', pattern: '(?<=a)b' }, ctx));
  assertThrows(() => rt.invoke('regex', { value: 'ab', pattern: '(?=a)b' }, ctx));
  assertThrows(() => rt.invoke('regex', { value: 'aaa', pattern: '(a{1,30}){1,30}$' }, ctx));
  assertThrows(() =>
    rt.invoke('regex', { value: '', pattern: '(((((?:a){0}){100}){100}){100}){100}' }, ctx)
  );
  // Prototype function name rejected (B4) and invalid Intl locale/decimals/currency handled safely
  assertThrows(() => rt.invoke('constructor', {}, ctx));
  assertEquals(rt.invoke('formatCurrency', { value: 10, currency: 'INVALID_ISO' }, ctx), '');
  assertEquals(
    rt.invoke('pluralize', { value: 2, other: 'items' }, { ...ctx, locale: 'not_a_valid_locale!' }),
    'items',
  );
  assertEquals(
    rt.invoke('formatNumber', { value: 10, decimals: 999 }, ctx),
    '10.00000000000000000000',
  );
  assertEquals(
    (rt.invoke('length', { value: 'abcd', min: 2, max: 5 }, ctx) as { valid: boolean }).valid,
    true,
  );
  assertEquals(
    (rt.invoke('length', { value: 'a', min: 2 }, ctx) as { valid: boolean }).valid,
    false,
  );
  assertEquals(
    (rt.invoke('numeric', { value: 10, min: 0, max: 20 }, ctx) as { valid: boolean }).valid,
    true,
  );
  assertEquals(
    (rt.invoke('numeric', { value: 25, max: 20 }, ctx) as { valid: boolean }).valid,
    false,
  );
  assertEquals(
    (rt.invoke('email', { value: 'ada@acme.example' }, ctx) as { valid: boolean }).valid,
    true,
  );
  assertEquals(
    (rt.invoke('email', { value: 'not-an-email' }, ctx) as { valid: boolean }).valid,
    false,
  );

  // Formatting functions (5)
  assertEquals(
    rt.invoke('formatString', { value: 'Hi ${/user/name} (${/count})' }, ctx),
    'Hi Ada (3)',
  );
  assertEquals(
    rt.invoke('formatNumber', { value: 1234.5, decimals: 2, grouping: true }, ctx),
    '1,234.50',
  );
  assertEquals(
    rt.invoke('formatCurrency', { value: 42.5, currency: 'USD', decimals: 2 }, ctx),
    '$42.50',
  );
  assertEquals(
    rt.invoke('formatDate', { value: '2026-12-02T15:04:05Z', format: 'yyyy-MM-dd HH:mm' }, ctx),
    '2026-12-02 15:04',
  );
  assertEquals(
    rt.invoke('pluralize', { value: 0, zero: 'none', one: 'one item', other: 'many' }, {
      ...ctx,
      locale: 'ar',
    }),
    'none',
  );
  assertEquals(
    rt.invoke('pluralize', { value: 0, zero: 'none', one: 'one item', other: 'many' }, ctx),
    'many',
  );
  assertEquals(
    rt.invoke('pluralize', { value: 0, zero: 'aucun', one: 'un élément', other: 'plusieurs' }, {
      ...ctx,
      locale: 'fr',
    }),
    'un élément',
  );
  assertEquals(
    rt.invoke('pluralize', { value: 1, one: 'one item', other: 'many' }, ctx),
    'one item',
  );
  assertEquals(rt.invoke('pluralize', { value: 5, one: 'one item', other: 'many' }, ctx), 'many');

  // Boolean functions (3)
  assertEquals(rt.invoke('and', { values: [true, 1, 'yes'] }, ctx), true);
  assertEquals(rt.invoke('and', { values: [true, false] }, ctx), false);
  assertEquals(rt.invoke('or', { values: [false, true] }, ctx), true);
  assertEquals(rt.invoke('not', { value: false }, ctx), true);

  // openUrl (1): enforces caller, requiresUserActivation, AND OriginCheckedLinkPolicy
  assertThrows(() =>
    rt.invoke('openUrl', { url: 'https://docs.acme.example' }, {
      ...ctx,
      caller: 'agent',
      userActivated: true,
    })
  );
  assertThrows(() =>
    rt.invoke('openUrl', { url: 'https://docs.acme.example' }, { ...ctx, userActivated: false })
  );
  assertThrows(() =>
    rt.invoke('openUrl', { url: 'https://workflows.acme.example/run/1' }, {
      ...ctx,
      userActivated: true,
      linkSource: 'model',
    })
  );
  rt.invoke('openUrl', { url: 'https://workflows.acme.example/run/1' }, {
    ...ctx,
    userActivated: true,
    linkSource: 'host-verified',
  });
  assertEquals(opened, ['https://workflows.acme.example/run/1']);
});

Deno.test('OriginCheckedLinkPolicy and assertNoUnredactedSecrets fail closed', () => {
  const policy = createOriginCheckedLinkPolicy({
    privilegedOrigins: ['https://workflows.acme.example'],
  });

  assertEquals(policy.evaluate({ url: 'javascript:alert(1)', source: 'host-verified' }), {
    allowed: false,
    reason: 'disallowed-scheme',
  });
  assertEquals(policy.evaluate({ url: 'data:text/html,hi', source: 'host-verified' }), {
    allowed: false,
    reason: 'disallowed-scheme',
  });
  assertEquals(policy.evaluate({ url: 'blob:https://acme.example/1', source: 'host-verified' }), {
    allowed: false,
    reason: 'disallowed-scheme',
  });
  assertEquals(
    policy.evaluate({ url: 'https://user:pass@docs.acme.example', source: 'host-verified' }),
    {
      allowed: false,
      reason: 'credentials-in-url',
    },
  );
  assertEquals(policy.evaluate({ url: 'https://workflows.acme.example/admin', source: 'model' }), {
    allowed: false,
    reason: 'privileged-origin-from-untrusted-source',
  });
  // http:// downgrade and trailing-dot FQDN targeting privileged host must also be rejected
  assertEquals(policy.evaluate({ url: 'http://workflows.acme.example/admin', source: 'model' }), {
    allowed: false,
    reason: 'privileged-origin-from-untrusted-source',
  });
  assertEquals(policy.evaluate({ url: 'https://workflows.acme.example./admin', source: 'model' }), {
    allowed: false,
    reason: 'privileged-origin-from-untrusted-source',
  });
  assertEquals(
    policy.evaluate({
      url: 'https://workflows.acme.example/admin',
      source: 'host-verified',
      requireUserActivation: true,
      userActivated: false,
    }),
    { allowed: false, reason: 'missing-user-activation' },
  );
  assertEquals(
    policy.evaluate({
      url: 'https://workflows.acme.example/admin',
      source: 'host-verified',
      requireUserActivation: true,
      userActivated: true,
    }).allowed,
    true,
  );

  // Structural secret guard: strict exact-key handle check prevents wrapper smuggling (B3)
  const redacted = { kind: 'redacted-secret', present: true } as const;
  assert(isRedactedSecretHandle(redacted));
  assertNoUnredactedSecrets({ apiKey: redacted, label: 'ok' });
  assertEquals(
    isRedactedSecretHandle({ kind: 'redacted-secret', present: true, apiKey: 'sk-smuggled' }),
    false,
  );
  assertThrows(() =>
    assertNoUnredactedSecrets({
      kind: 'redacted-secret',
      present: true,
      apiKey: 'sk-smuggledsecret123456',
    })
  );
  assertThrows(() =>
    assertNoUnredactedSecrets({
      kind: 'redacted-secret',
      present: true,
      raw: { password: 'hunter2' },
    })
  );
  // Malformed redacted handle with non-sensitive extra keys & non-string sensitive values must fail closed
  assertThrows(() =>
    assertNoUnredactedSecrets({
      apiKey: { kind: 'redacted-secret', present: true, value: 'hunter2' },
    })
  );
  assertThrows(() =>
    assertNoUnredactedSecrets({ kind: 'redacted-secret', present: true, value: 'hunter2' })
  );
  assertThrows(() => assertNoUnredactedSecrets({ password: ['hunter2'] }));
  assertThrows(() => assertNoUnredactedSecrets({ password: { value: 'hunter2' } }));
  assertThrows(() => assertNoUnredactedSecrets({ password: 12345678 }));
  assertThrows(() => assertNoUnredactedSecrets({ dbPassword: 'pg-secret-value' }));
  assertThrows(() => assertNoUnredactedSecrets({ token: 'opaque-token-value' }));
  // Prototype-inherited handle or symbol-keyed handle must fail closed
  const protoHandle = Object.assign(
    Object.create({ kind: 'redacted-secret', present: true }),
    { a: 'x', b: 'y' },
  );
  assertEquals(isRedactedSecretHandle(protoHandle), false);
  const symHandle = { kind: 'redacted-secret', present: true, [Symbol('leak')]: 'hunter2' };
  assertEquals(isRedactedSecretHandle(symHandle), false);
  assertThrows(() => assertNoUnredactedSecrets(symHandle));
  assertThrows(() => assertNoUnredactedSecrets({ header: 'Bearer abcdefghijklmnopqrstuv' }));
  assertThrows(() => assertNoUnredactedSecrets({ header: 'bearer abcdefghijklmnopqrstuv' }));
  assertThrows(() => assertNoUnredactedSecrets({ note: 'key=sk-testsecretvalue987654321' }));
  assertThrows(() => assertNoUnredactedSecrets({ note: ' sk-testsecretvalue987654321' }));

  // Cyclic safe
  const cyclic: Record<string, unknown> = { label: 'safe' };
  cyclic.self = cyclic;
  assertNoUnredactedSecrets(cyclic);

  // Rejects raw secret fields, secret-shaped strings, and unredacted wrappers without leaking value
  const secretToken = 'sk-testsecretvalue987654321';
  const err = assertThrows(() => assertNoUnredactedSecrets({ token: secretToken }), Error);
  assert(!err.message.includes(secretToken));
  assertThrows(() => assertNoUnredactedSecrets({ password: 'hunter2' }));
  assertThrows(() => assertNoUnredactedSecrets({ __secret: true, raw: 'abc' }));

  // Bridge to RFC 0010 concrete RedactedSecretHandle ({ __nsSecretHandle, sentinel, isSet })
  const concreteSet = Object.freeze({
    __nsSecretHandle: true,
    sentinel: '__NS_REDACTED_SECRET__',
    isSet: true,
  });
  const concreteUnset = Object.assign(Object.create(null), {
    __nsSecretHandle: true,
    sentinel: '__NS_REDACTED_SECRET__',
    isSet: false,
  });
  assert(isRedactedSecretHandle(concreteSet));
  assert(isRedactedSecretHandle(concreteUnset));
  assertNoUnredactedSecrets({ apiKey: concreteSet, password: concreteUnset, ok: true });

  // Smuggled extra properties (enumerable, hidden, symbol, class, accessor) on RFC 0010 handle fail closed
  assertEquals(isRedactedSecretHandle({ ...concreteSet, digest: 'sha256:00' }), false);
  assertThrows(() => assertNoUnredactedSecrets({ ...concreteSet, digest: 'sha256:00' }));
  assertThrows(() => assertNoUnredactedSecrets({ apiKey: { ...concreteSet, value: secretToken } }));
  const hiddenConcrete = { ...concreteSet };
  Object.defineProperty(hiddenConcrete, 'fingerprint', { value: 'ab12', enumerable: false });
  assertEquals(isRedactedSecretHandle(hiddenConcrete), false);
  assertThrows(() => assertNoUnredactedSecrets(hiddenConcrete));
  const symConcrete = { ...concreteSet, [Symbol('leak')]: secretToken };
  assertEquals(isRedactedSecretHandle(symConcrete), false);
  assertThrows(() => assertNoUnredactedSecrets(symConcrete));
  class ConcreteClass {
    readonly __nsSecretHandle = true;
    readonly sentinel = '__NS_REDACTED_SECRET__';
    readonly isSet = true;
  }
  assertEquals(isRedactedSecretHandle(new ConcreteClass()), false);
  assertThrows(() => assertNoUnredactedSecrets(new ConcreteClass()));
  let getterCalls = 0;
  const getterConcrete = { __nsSecretHandle: true, sentinel: '__NS_REDACTED_SECRET__' };
  Object.defineProperty(getterConcrete, 'isSet', {
    enumerable: true,
    get() {
      getterCalls += 1;
      return true;
    },
  });
  assertEquals(isRedactedSecretHandle(getterConcrete), false);
  assertThrows(() => assertNoUnredactedSecrets(getterConcrete));
  assertEquals(getterCalls, 0);
});

Deno.test('RendererFunctionCalls & RendererToAgentProcessor correlate functionCallId without surfaceId and enforce caller policy', async () => {
  const calls = createRendererFunctionCalls({ defaultTimeoutMs: 5_000, maxPending: 2 });
  const processor = createRendererToAgentProcessor({
    rendererFunctionCalls: calls,
    agentFunctionTimeoutMs: 30,
    agentFunctions: {
      [`${A2UI_BASIC_CATALOG_ID}#add`]: {
        allowedCallers: 'both',
        execute: (args) => Number(args.a) + Number(args.b),
      },
      agentOnly: {
        allowedCallers: 'agent',
        execute: () => 'secret',
      },
      gestureRequired: {
        allowedCallers: 'renderer',
        requiresUserActivation: true,
        execute: () => 'clicked',
      },
      slowFn: {
        allowedCallers: 'both',
        execute: () => new Promise((resolve) => setTimeout(resolve, 200)),
      },
    },
    onAction: (action) => ({ handled: action.name === 'ping', replies: [] }),
  });

  // 1. Correlate rendererFunctionResponse (no surfaceId) + reject wrong principal
  const pendingOk = calls.register('fc-1', { principalId: 'user-a', sessionId: 'sess-1' });
  const wrongUser = await processor.process(
    { version: '1.0', rendererFunctionResponse: { functionCallId: 'fc-1', value: 'forged' } },
    { caller: { principalId: 'user-b', sessionId: 'sess-1' } },
  );
  assertEquals(wrongUser.handled, false);
  assertEquals(calls.pendingCount(), 1);

  const rightUser = await processor.process(
    { version: '1.0', rendererFunctionResponse: { functionCallId: 'fc-1', value: 'verified' } },
    { caller: { principalId: 'user-a', sessionId: 'sess-1' } },
  );
  assertEquals(rightUser.handled, true);
  assertEquals(await pendingOk, 'verified');

  // 2. Correlate functionCallId-scoped error (no surfaceId)
  const pendingErr = calls.register('fc-2', { principalId: 'user-a' });
  await processor.process(
    { version: '1.0', error: { code: 'RENDERER_FAIL', functionCallId: 'fc-2', message: 'Oops' } },
    { caller: { principalId: 'user-a' } },
  );
  const caught = await assertRejects(() => pendingErr, A2uiFunctionCallError);
  assertEquals(caught.code, 'RENDERER_FAIL');

  // 3. callAgentFunction honors allowedCallers & requiresUserActivation
  const sumRes = await processor.process({
    version: '1.0',
    callAgentFunction: {
      surfaceId: 's1',
      functionCallId: 'fc-3',
      callFunction: { '@call': 'add', catalogId: A2UI_BASIC_CATALOG_ID, args: { a: 4, b: 6 } },
    },
  });
  assertEquals(sumRes.replies[0], {
    version: '1.0',
    agentFunctionResponse: { functionCallId: 'fc-3', value: 10 },
  });

  const deniedCaller = await processor.process({
    version: '1.0',
    callAgentFunction: {
      surfaceId: 's1',
      functionCallId: 'fc-4',
      callFunction: { '@call': 'agentOnly' },
    },
  });
  assertEquals(
    'agentFunctionResponse' in deniedCaller.replies[0]! &&
      deniedCaller.replies[0]!.agentFunctionResponse.error?.code,
    'CALLER_NOT_ALLOWED',
  );

  const deniedGesture = await processor.process(
    {
      version: '1.0',
      callAgentFunction: {
        surfaceId: 's1',
        functionCallId: 'fc-5',
        callFunction: { '@call': 'gestureRequired' },
      },
    },
    { userActivated: false },
  );
  assertEquals(
    'agentFunctionResponse' in deniedGesture.replies[0]! &&
      deniedGesture.replies[0]!.agentFunctionResponse.error?.code,
    'USER_ACTIVATION_REQUIRED',
  );

  // Prototype name in callAgentFunction returns UNKNOWN_FUNCTION (not EXECUTION_ERROR) (B4)
  const protoAgentCall = await processor.process({
    version: '1.0',
    callAgentFunction: {
      surfaceId: 's1',
      functionCallId: 'fc-proto',
      callFunction: { '@call': 'constructor' },
    },
  });
  assertEquals(
    'agentFunctionResponse' in protoAgentCall.replies[0]! &&
      protoAgentCall.replies[0]!.agentFunctionResponse.error?.code,
    'UNKNOWN_FUNCTION',
  );

  // Agent function timeout returns TIMEOUT error
  const timedOut = await processor.process({
    version: '1.0',
    callAgentFunction: {
      surfaceId: 's1',
      functionCallId: 'fc-slow',
      callFunction: { '@call': 'slowFn' },
    },
  });
  assertEquals(
    'agentFunctionResponse' in timedOut.replies[0]! &&
      timedOut.replies[0]!.agentFunctionResponse.error?.code,
    'TIMEOUT',
  );

  // 4. Duplicate register, maxPending, and dispose() cancellation
  const c1 = calls.register('fc-6', { timeoutMs: 3_000_000_000 }); // clamped safely (no 32-bit overflow)
  const dup = calls.register('fc-6');
  assertEquals(
    (await assertRejects(() => dup, A2uiFunctionCallError)).code,
    'INVALID_FUNCTION_CALL',
  );
  const c2 = calls.register('fc-7');
  const overflow = calls.register('fc-8');
  assertEquals(
    (await assertRejects(() => overflow, A2uiFunctionCallError)).code,
    'MAX_PENDING_EXCEEDED',
  );
  calls.dispose();
  assertEquals((await assertRejects(() => c1, A2uiFunctionCallError)).code, 'CANCELLED');
  assertEquals((await assertRejects(() => c2, A2uiFunctionCallError)).code, 'CANCELLED');
});
