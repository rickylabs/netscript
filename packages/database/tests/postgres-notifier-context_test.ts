import { assert, assertEquals, assertStrictEquals } from '@std/assert';
import { type Context, context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  AlwaysOffSampler,
  AlwaysOnSampler,
  BasicTracerProvider,
  ParentBasedSampler,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { createPostgresOutboxNotifier } from '../commands-postgres.ts';

function parent(traceId: string, spanId: string, traceFlags: number) {
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: traceId.repeat(32),
    spanId: spanId.repeat(16),
    traceFlags,
  });
}

const sampled = parent('a', '1', 1);
const unsampled = parent('b', '2', 0);
const sibling = parent('a', '2', 1);

async function checkQueue(
  first: Context,
  pending: Context[],
  expected: Context,
  options: {
    rootsOff?: boolean;
    disabled?: boolean;
    failure?: 'throw' | 'reject' | 'timeout';
  } = {},
) {
  const manager = new AsyncLocalStorageContextManager();
  if (!options.disabled) assert(context.setGlobalContextManager(manager.enable()));
  const provider = new BasicTracerProvider({
    sampler: new ParentBasedSampler({
      root: options.rootsOff ? new AlwaysOffSampler() : new AlwaysOnSampler(),
    }),
  });
  const tracer = provider.getTracer('driver');
  const release = Promise.withResolvers<void>();
  const dispatches: Context[] = [];
  const calls: { sql: string; args: unknown[]; owner: Context; sampled: boolean }[] = [];
  const notify = createPostgresOutboxNotifier({
    $transaction() {
      throw new Error('unexpected transaction');
    },
    $queryRawUnsafe<T>(sql: string, ...args: unknown[]): Promise<T> {
      const owner = context.active();
      const span = tracer.startSpan('query');
      calls.push({ sql, args, owner, sampled: span.isRecording() });
      span.end();
      if (calls.length === 1 && options.failure === 'throw') throw new Error('unavailable');
      // A PrismaPromise starts the query when awaited. Capturing only
      // construction would miss a dispatch outside the restored context.
      return {
        then(resolve, reject) {
          dispatches.push(context.active());
          return release.promise.then(() => {
            if (calls.length === 1 && options.failure === 'reject') throw new Error('disconnected');
            return [] as T;
          }).then(resolve, reject);
        },
      } as Promise<T>;
    },
  }, 'events');
  const signal = new AbortController().signal;
  const send = (owner: Context) => context.with(owner, () => notify(signal));
  try {
    const a = send(first);
    if (options.failure === 'timeout') await a;
    const b = send(pending[0]);
    for (const next of pending.slice(1)) assertStrictEquals(send(next), b);
    await Promise.resolve();
    assertEquals(calls.length, 1);
    release.resolve();
    await Promise.all([a, b]);
    await notify.close();
    assertEquals(calls.length, 2);
    assertEquals(notify.dropped, options.failure ? 1 : 0);
    for (const [index, call] of calls.entries()) {
      const owner = options.disabled ? ROOT_CONTEXT : index === 0 ? first : expected;
      assertEquals(call.sql, "SELECT pg_notify($1::text, '')::text");
      assertEquals(call.args, ['events']);
      assertEquals(trace.getSpanContext(call.owner), trace.getSpanContext(owner));
      assertStrictEquals(call.owner, owner);
      const parent = trace.getSpanContext(owner);
      assertEquals(call.sampled, parent ? parent.traceFlags === 1 : !options.rootsOff);
    }
    const issued = options.failure === 'throw' ? calls.slice(1) : calls;
    assertEquals(dispatches.length, issued.length);
    dispatches.forEach((owner, i) => assertStrictEquals(owner, issued[i].owner));
    assertStrictEquals(context.active(), ROOT_CONTEXT);
  } finally {
    release.resolve();
    await notify.close();
    context.disable();
    manager.disable();
    await provider.shutdown();
  }
}

Deno.test('queued hints restore a single owner in both sampling orders and across siblings', async () => {
  await checkQueue(sampled, [unsampled], unsampled);
  await checkQueue(unsampled, [sampled], sampled, { rootsOff: true });
  await checkQueue(sampled, [sibling], sibling);
  await checkQueue(sampled, [ROOT_CONTEXT], ROOT_CONTEXT);
  await checkQueue(ROOT_CONTEXT, [unsampled], unsampled);
});

Deno.test('coalescing a single parent preserves it, including equivalent parent contexts', async () => {
  await checkQueue(unsampled, [sampled, sampled, parent('a', '1', 1)], sampled);
  await checkQueue(sampled, [unsampled, unsampled], unsampled);
});

Deno.test('shared hints use the root sampler, including mixed flags and sibling parents', async () => {
  for (const rootsOff of [true, false]) {
    for (
      const owners of [
        [sampled, sibling],
        [unsampled, sampled],
        [sampled, unsampled, sampled],
        [sampled, ROOT_CONTEXT],
        [ROOT_CONTEXT, sampled],
        [sampled, parent('a', '1', 0)],
      ]
    ) {
      await checkQueue(sibling, owners, ROOT_CONTEXT, { rootsOff });
    }
  }
});

Deno.test('rejection, synchronous throw and timeout cannot transfer ownership or free a busy slot', async () => {
  for (const failure of ['reject', 'throw', 'timeout'] as const) {
    await checkQueue(unsampled, [sampled], sampled, { failure });
  }
});

Deno.test('notifier still coalesces without a registered context manager', async () => {
  await checkQueue(sampled, [sibling, unsampled], ROOT_CONTEXT, { disabled: true });
});
