import { assert, assertEquals, assertRejects } from '@std/assert';
import { ORPCError } from '@orpc/server';
import { MemoryKvAdapter } from '@netscript/kv';
import {
  type CacheKey,
  createReadCache,
  type FillStore,
  type ReadCacheEvent,
} from '@netscript/kv/singleflight';
import { bindCommand, createCommandExecutor, defineCommand } from '@netscript/service/commands';
import {
  createCommandFaultController,
  createMemoryCommandStore,
  createTestingCommandExecutor,
  type MemoryCommandBusiness,
} from '@netscript/service/commands/testing';
import { codec, command, intents } from './_fixtures/command-executor-fixture.ts';
import { context, invocation, policy, principal } from './_fixtures/binding.ts';

function cache(evict: FillStore['evict'], onEvent?: (event: ReadCacheEvent) => void) {
  const fills: FillStore = {
    openFill: () => Promise.resolve({ hit: false, generation: 'unused' }),
    fill: () => Promise.resolve(false),
    evict,
  };
  return createReadCache<string>(Object.assign(new MemoryKvAdapter(), fills), {
    namespace: 'notes-v1',
    ttlMs: 30000,
    onEvent,
  });
}

Deno.test('invalidation awaits confirmed commit and replay before projecting DELETE, never a refused claim or rollback', async () => {
  const store = createMemoryCommandStore();
  const faults = createCommandFaultController();
  const executor = createTestingCommandExecutor({ store }, faults);
  const events: string[] = [];
  const a = cache(() => {
    events.push('a');
    return Promise.resolve();
  });
  const b = cache(() => {
    events.push('b');
    return Promise.resolve();
  });
  let writes = 0;
  const definition = command((ctx) => {
    writes++;
    ctx.tx.set('id', ctx.envelope.input.value);
    intents(ctx);
    return Promise.resolve(ctx.envelope.input.value);
  });
  const handler = bindCommand(executor, definition, {
    ...policy,
    input: (id: number) => ({ value: String(id) }),
    invalidate: ({ input, value, principal: p }) => {
      events.push('map', String(store.snapshot().business.id), input.value, value, p.subject);
      return [a.key('alpha', value), a.key('alpha', input.value), b.key('alpha', 'all')];
    },
    output: () => {
      events.push('output');
      return undefined;
    },
  });
  const request = { ...invocation, input: 5 };
  const barrier = store.holdBeforeCommit();
  try {
    const applying = handler(request);
    await barrier.reached;
    assertEquals(events, []);
    const busy = await assertRejects(() => handler(request), ORPCError);
    assertEquals([busy.status, busy.code], [409, 'COMMAND_IN_PROGRESS']);
    assertEquals(busy.data, { kind: 'in_progress', retryable: true, retryAfterMs: 0 });
    assertEquals([events, writes], [[], 1]);
    barrier.release();
    assertEquals(await applying, undefined);
    const expected = ['map', '5', '5', '5', 'subject', 'a', 'b', 'output'];
    assertEquals(events, expected);
    assertEquals(await handler(request), undefined);
    assertEquals(events, [...expected, ...expected]);
    assertEquals(writes, 1);
    events.length = 0;
    const conflict = await assertRejects(() => handler({ ...request, input: 6 }), ORPCError);
    assertEquals(conflict.code, 'IDEMPOTENCY_KEY_REUSE');
    faults.failNext('after_outbox');
    await assertRejects(
      () =>
        handler({
          ...request,
          input: 6,
          context: { ...context, idempotencyKey: 'rollback-key-0001' },
        }),
      ORPCError,
    );
    assertEquals(events, []);
    assertEquals(store.snapshot().business, { id: '5' });
    assertEquals(store.snapshot().outbox.length, 1);
  } finally {
    barrier.release();
    await Promise.all([a.close(), b.close()]);
  }
});

Deno.test('lost reply, failed eviction, repair and keyed replay leave one durable event', async () => {
  const faults = createCommandFaultController();
  const store = createMemoryCommandStore();
  const executor = createTestingCommandExecutor({ store }, faults);
  const events: ReadCacheEvent[] = [];
  let calls = 0, writes = 0;
  const repaired = Promise.withResolvers<void>();
  const read = cache(() => {
    if (++calls === 1) throw new Error('private storage outage');
    return Promise.resolve();
  }, (event) => {
    events.push(event);
    if (event === 'repaired') repaired.resolve();
  });
  const handler = bindCommand(
    executor,
    command((ctx) => {
      writes++;
      intents(ctx);
      return Promise.resolve('stored');
    }),
    { ...policy, invalidate: ({ value }) => [read.key('alpha', value)] },
  );
  try {
    faults.failNext('after_commit_before_return');
    await assertRejects(() => handler(invocation), ORPCError);
    assertEquals([calls, store.snapshot().outbox.length], [0, 1]);
    assertEquals(await handler(invocation), 'stored');
    assertEquals(events, ['evictionError', 'queued']);
    const timer = setTimeout(() => repaired.reject(new Error('repair timeout')), 2500);
    try {
      await repaired.promise;
    } finally {
      clearTimeout(timer);
    }
    assertEquals(events, ['evictionError', 'queued', 'repaired']);
    assertEquals(await handler(invocation), 'stored');
    assertEquals([calls, writes, store.snapshot().outbox.length], [3, 1, 1]);
  } finally {
    await read.close();
  }
});

Deno.test('bad key mappings preserve success, output failure follows eviction and cannot repeat business work', async () => {
  const store = createMemoryCommandStore();
  const executor = createCommandExecutor({ store });
  let writes = 0, evictions = 0;
  const read = cache(() => {
    evictions++;
    return Promise.resolve();
  });
  const good = read.key('alpha', '1');
  const definition = command(() => {
    writes++;
    return Promise.resolve('committed');
  });
  try {
    for (
      const invalidate of [
        () => {
          throw new Error('private mapper failure');
        },
        () => Array<CacheKey>(17).fill(good),
        () => [good, { ...good }],
      ]
    ) {
      const bound = bindCommand(executor, definition, {
        ...policy,
        invalidate,
        output: (v) => v + '!',
      });
      assertEquals(await bound(invocation), 'committed!');
    }
    assertEquals(evictions, 0);
    const project = bindCommand(executor, definition, {
      ...policy,
      invalidate: () => Array<CacheKey>(16).fill(good),
      output: () => {
        throw new ORPCError('BAD_REQUEST', { message: 'private' });
      },
    });
    const error = await assertRejects(() => project(invocation), ORPCError);
    assertEquals([error.status, writes, evictions], [500, 1, 1]);
    assert(!JSON.stringify(error).includes('private'));
    const typeProbes = () => {
      // @ts-expect-error A raw string is not a cache key.
      bindCommand(executor, definition, { ...policy, invalidate: () => ['alpha:1'] });
      // @ts-expect-error Key derivation must be synchronous.
      bindCommand(executor, definition, { ...policy, invalidate: () => Promise.resolve([good]) });
    };
    void typeProbes;
  } finally {
    await read.close();
  }
});

Deno.test('same subject and key in two tenant scopes stay distinct even when the caller mutates input', async () => {
  const store = createMemoryCommandStore();
  const executor = createCommandExecutor({ store });
  const mapped: string[] = [];
  const change = defineCommand<'notes.change', { value: string }, string, MemoryCommandBusiness>({
    name: 'notes.change',
    definitionVersion: 1,
    records: { audit: 'forbidden', outbox: 'forbidden' },
    idempotency: { scope: ({ actor }) => actor.subject, fingerprint: (v) => v, response: codec },
    handle: ({ envelope }) => Promise.resolve(envelope.input.value),
  });
  const handler = bindCommand(executor, change, {
    ...policy,
    actor: (p) => ({ kind: 'principal', subject: p.claims.tenant + ':' + p.subject }),
    invalidate: ({ input, principal }) => {
      mapped.push(principal.claims.tenant + ':' + input.value);
      return [];
    },
  });
  const input = { value: 'original' };
  const held = store.holdBeforeCommit();
  const promise = handler({ ...invocation, input });
  await held.reached;
  input.value = 'replacement';
  held.release();
  await promise;
  const other = { ...context, principal: { ...principal, claims: { tenant: 'beta' } } };
  await handler({ ...invocation, context: other, input: { value: 'original' } });
  assertEquals(mapped, ['alpha:original', 'beta:original']);
  assertEquals(store.snapshot().receipts.map((r) => r.scope), ['alpha:subject', 'beta:subject']);
});
