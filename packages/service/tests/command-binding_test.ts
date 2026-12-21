import { createORPCErrorConstructorMap } from '@orpc/contract';
import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { call, implement, ORPCError, os } from '@orpc/server';
import { commandBaseContract } from '@netscript/contracts/commands';
import type { ServiceHandlerContext } from '@netscript/service';
import { z } from 'zod';
import {
  bindCommand,
  CommandError,
  type CommandFailure,
  createCommandExecutor,
} from '@netscript/service/commands';
import { createMemoryCommandStore } from '@netscript/service/commands/testing';
import { command, envelope, tracked } from './_fixtures/command-executor-fixture.ts';
import { context, errors, invocation, policy, principal } from './_fixtures/binding.ts';
import { recording } from '../../telemetry/tests/commands/native-fixture.ts';

Deno.test('binding checks genuine definitions and the effective store budget, including legacy defaults', async () => {
  const memory = createMemoryCommandStore();
  const budgets: number[] = [];
  const store = {
    capabilities: {
      ...memory.capabilities,
      receiptClaimWait: { minimumMs: 1, maximumMs: 6000, granularityMs: 1 },
    },
    transaction:
      tracked(memory, [], { request: (r) => budgets.push(r.options!.timeout!) }).transaction,
  };
  for (const transactionTimeoutMs of [-1, 0, 500, 501, 1.5, NaN, Infinity, 60001]) {
    assertThrows(() => createCommandExecutor({ store, transactionTimeoutMs }), TypeError);
  }
  const definition = command();
  for (const receiptClaimWaitMs of [0, 6001, 3.4, NaN]) {
    assertThrows(() => createCommandExecutor({ store, receiptClaimWaitMs }), TypeError);
  }
  const legacy = createCommandExecutor({ store, receiptClaimWaitMs: 4500 });
  assertThrows(() => bindCommand(legacy, definition, policy), TypeError);
  // The memory delegate rejects a nonzero wait, but the legacy call still reaches it with 5000.
  await assertRejects(() => legacy.execute(definition, envelope), CommandError);
  assertEquals(budgets, [5000]);
  const valid = createCommandExecutor({ store, receiptClaimWaitMs: 4499 });
  bindCommand(valid, definition, policy);
  assertThrows(() => bindCommand({ ...valid }, definition, policy), TypeError);
  assertThrows(() => bindCommand(valid, { ...definition }, policy), TypeError);
  const custom = createCommandExecutor({
    store: tracked(memory, [], { request: (r) => budgets.push(r.options!.timeout!) }),
    transactionTimeoutMs: 60_000,
  });
  await bindCommand(custom, definition, policy)(invocation);
  assertEquals(budgets, [5000, 60000]);
});

Deno.test('local principal precedes projections, active trace and normalized input reach one handler on replay', async () => {
  const store = createMemoryCommandStore();
  const executor = createCommandExecutor({ store });
  const controller = new AbortController();
  const events: string[] = [];
  const definition = command((ctx) => {
    events.push('handle');
    assertStrictEquals(ctx.signal, controller.signal);
    assertEquals(ctx.envelope.actor, { kind: 'principal', subject: 'alpha:subject' });
    assertEquals(ctx.envelope.expectedVersion, '5');
    assertEquals(ctx.envelope.correlationId, 'local-id');
    assertEquals(ctx.envelope.input, { value: '5' });
    assert(ctx.envelope.trace?.traceparent.match(/^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/));
    return Promise.resolve(ctx.envelope.input.value);
  });
  const bound = bindCommand(executor, definition, {
    ...policy,
    actor: (p) => {
      events.push('actor');
      return { kind: 'principal', subject: p.claims.tenant + ':' + p.subject };
    },
    input: (id: number, p) => {
      events.push('input');
      assertStrictEquals(p, principal);
      return { value: String(id) };
    },
    expectedVersion: (change) => change.value,
    output: (text, p) => {
      events.push('output');
      return text + p.subject;
    },
  });
  for (const unverified of [undefined, { ...principal, claims: { exp: 1 } }]) {
    const failure = await assertRejects(
      () => bound({ input: 5, context: { principal: unverified }, errors }),
      ORPCError,
    );
    assertEquals(failure.code, 'UNAUTHORIZED');
  }
  assertEquals(events, []);
  await recording(async (tracer) => {
    await tracer.startActiveSpan('test', async (span) => {
      try {
        for (let i = 0; i < 2; i++) {
          assertEquals(
            await bound({ input: 5, context, errors, signal: controller.signal }),
            '5subject',
          );
        }
      } finally {
        span.end();
      }
    });
  });
  assertEquals(events, ['actor', 'input', 'handle', 'output', 'actor', 'input', 'output']);
  assertEquals(store.snapshot().receipts.length, 1);
  async function negativeProbes() {
    // @ts-expect-error A mismatched input requires a projection.
    bindCommand(executor, definition, { ...policy, input: (n: number) => ({ other: n }) });
    // @ts-expect-error Expected versions must be normalized strings.
    bindCommand(executor, definition, { ...policy, expectedVersion: () => 5 });
    // @ts-expect-error The procedure input cannot replace the projected type.
    await bound({ ...invocation, input: '5' });
  }
  void negativeProbes;
});

Deno.test('key policies reject invalid optional keys before transactions and digest every length', async () => {
  const events: string[] = [];
  const store = createMemoryCommandStore();
  const executor = createCommandExecutor({ store: tracked(store, events) });
  const seen: (string | undefined)[] = [];
  const definition = command(({ envelope }) => {
    seen.push(envelope.idempotencyKey);
    return Promise.resolve('ok');
  }, 'optional');
  const hashed = bindCommand(executor, definition, { ...policy, keyMode: 'sha256-hex' });
  const literal = bindCommand(executor, definition, policy);
  for (const key of ['', ' '.repeat(16), 'a,b', 'x'.repeat(257), 'é'.repeat(129), '\ud800']) {
    for (const handler of [hashed, literal]) {
      assertEquals(
        (await assertRejects(
          () => handler({ ...invocation, context: { principal, idempotencyKey: key } }),
          ORPCError,
        ))
          .code,
        'BAD_REQUEST',
      );
    }
  }
  await assertRejects(
    () => literal({ ...invocation, context: { principal, idempotencyKey: 'a' } }),
    ORPCError,
  );
  await assertRejects(
    () => bindCommand(executor, command(), policy)({ ...invocation, context: { principal } }),
    ORPCError,
  );
  assertEquals(events, []);
  await literal({ ...invocation, context: { principal } });
  await literal(invocation);
  const keys = ['a', context.idempotencyKey, 'é'.repeat(128)];
  for (const key of keys) {
    await hashed({ ...invocation, context: { principal, idempotencyKey: key } });
  }
  const digests = await Promise.all(
    keys.map(async (key) =>
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))).toHex()
    ),
  );
  assertEquals(seen, [undefined, context.idempotencyKey, ...digests]);
});

Deno.test('bound commands expose only contract-declared auth and store errors', async () => {
  const executor = createCommandExecutor({ store: createMemoryCommandStore() });
  const bound = bindCommand(
    executor,
    command(() => {
      throw new CommandError({ kind: 'store_failure', phase: 'begin', retryable: true });
    }, 'optional'),
    policy,
  );
  const schema = z.object({ value: z.string() });
  const api = implement(commandBaseContract.input(schema).output(z.string()))
    .$context<ServiceHandlerContext>();
  const write = api.handler(bound);
  const missing = await assertRejects(
    () => call(write, invocation.input, { context: {} }),
    ORPCError,
  );
  const unavailable = await assertRejects(
    () => call(write, invocation.input, { context }),
    ORPCError,
  );
  assertEquals([missing.code, missing.defined, missing.data], ['UNAUTHORIZED', true, {}]);
  assertEquals([unavailable.code, unavailable.defined, unavailable.data], [
    'SERVICE_UNAVAILABLE',
    true,
    {},
  ]);
  const raw = os.$context<ServiceHandlerContext>().input(schema).handler((args) =>
    bound({ ...args, errors })
  );
  const other = await assertRejects(() => call(raw, invocation.input, { context }), ORPCError);
  assertEquals([other.code, other.defined, other.data], ['SERVICE_UNAVAILABLE', false, undefined]);
});

Deno.test('only three recognized conflicts reach the contract mapper, other errors are redacted', async () => {
  const mapped: string[] = [];
  const cases: [CommandFailure, number, string][] = [
    [
      { kind: 'invalid_envelope', reason: 'trace_context', retryable: false },
      500,
      'INTERNAL_SERVER_ERROR',
    ],
    [
      { kind: 'unsupported_capability', capability: 'isolation', retryable: false },
      500,
      'INTERNAL_SERVER_ERROR',
    ],
    [
      { kind: 'codec_failure', phase: 'response_decode', retryable: false },
      500,
      'INTERNAL_SERVER_ERROR',
    ],
    [{ kind: 'receipt_corrupt', retryable: false }, 500, 'INTERNAL_SERVER_ERROR'],
    [{ kind: 'store_failure', phase: 'commit', retryable: true }, 503, 'SERVICE_UNAVAILABLE'],
    [{ kind: 'store_failure', phase: 'begin', retryable: false }, 500, 'INTERNAL_SERVER_ERROR'],
    [{ kind: 'aborted', retryable: true }, 504, 'GATEWAY_TIMEOUT'],
    [{ kind: 'idempotency_key_reuse', retryable: false }, 409, 'IDEMPOTENCY_KEY_REUSE'],
    [{ kind: 'in_progress', retryable: true, retryAfterMs: 17 }, 409, 'COMMAND_IN_PROGRESS'],
    [{ kind: 'optimistic_conflict', retryable: false }, 409, 'COMMAND_CONFLICT'],
  ];
  const executor = createCommandExecutor({ store: createMemoryCommandStore() });
  for (const [failure, status, code] of cases) {
    const bound = bindCommand(
      executor,
      command(() => {
        throw new CommandError(failure, { cause: new Error('private') });
      }),
      {
        mapConflict(error, constructors: typeof errors) {
          mapped.push(code);
          return policy.mapConflict(error, constructors);
        },
      },
    );
    const outcome = await assertRejects(() => bound(invocation), ORPCError);
    assertEquals(outcome.code, code);
    if (status === 409) assertEquals(outcome.data, failure);
    assertEquals(outcome.cause, undefined);
    assert(!JSON.stringify(outcome).includes('private'));
  }
  assertEquals(mapped, ['IDEMPOTENCY_KEY_REUSE', 'COMMAND_IN_PROGRESS', 'COMMAND_CONFLICT']);
  const business = createORPCErrorConstructorMap({ UNKNOWN_AUTHOR: {} }).UNKNOWN_AUTHOR();
  const failure = bindCommand(
    executor,
    command(() => {
      throw business;
    }),
    policy,
  );
  assertStrictEquals(await assertRejects(() => failure(invocation)), business);
  for (
    const bound of [
      bindCommand(
        executor,
        command(() => {
          throw Object.assign(new Error('private'), { status: 400, code: 'P2003' });
        }),
        policy,
      ),
      bindCommand(executor, command(), {
        ...policy,
        actor: () => ({ kind: 'principal', subject: '' }),
      }),
    ]
  ) {
    const error = await assertRejects(() => bound(invocation), ORPCError);
    assertEquals(error.code, 'INTERNAL_SERVER_ERROR');
    assert(!JSON.stringify(error).includes('private'));
  }
});

Deno.test('cancellation preserves identity, server deadline is 504 and neither commits', async () => {
  for (
    const reason of [
      new DOMException('disconnected', 'AbortError'),
      new DOMException('private', 'TimeoutError'),
    ]
  ) {
    const controller = new AbortController();
    const store = createMemoryCommandStore();
    const handler = bindCommand(
      createCommandExecutor({ store }),
      command(({ signal }) => {
        controller.abort(reason);
        signal.throwIfAborted();
        return Promise.resolve('unexpected');
      }),
      policy,
    );
    const error = await assertRejects(() => handler({ ...invocation, signal: controller.signal }));
    if (reason.name === 'AbortError') assertStrictEquals(error, reason);
    else assert(error instanceof ORPCError && error.code === 'GATEWAY_TIMEOUT');
    assertEquals(store.snapshot().receipts, []);
  }
});
