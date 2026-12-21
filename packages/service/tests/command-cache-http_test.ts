import { routeMeta } from '@netscript/contracts';
import { assert, assertEquals } from '@std/assert';
import { ORPCError, os } from '@orpc/server';
import { MemoryKvAdapter } from '@netscript/kv';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createReadCache, type FillStore, ReadCacheUnavailable } from '@netscript/kv/singleflight';
import { createService } from '@netscript/service';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
import { bindCommand, createCommandExecutor } from '@netscript/service/commands';
import { createMemoryCommandStore } from '@netscript/service/commands/testing';
import { command } from './_fixtures/command-executor-fixture.ts';
import { context, invocation, policy } from './_fixtures/binding.ts';

const options = { namespace: 'notes-v1', ttlMs: 30000 };
Deno.test('response headers emit once with or without quotas and preserve caller-owned fields', async () => {
  for (const quota of [false, true]) {
    const route = os.$context<{ resHeaders?: Headers }>().meta(
      routeMeta({ method: 'GET', path: '/read' }),
    )
      .handler(({ context }) => {
        context.resHeaders!.append('X-Cache', 'HIT');
        return 'ok';
      });
    const builder = createService({ route }, { name: 'cache' });
    if (quota) {
      builder.withProcedureRateLimit({
        limit: 10,
        windowMs: 10000,
        store: createMemoryRateLimitStore(),
        key: () => 'client',
      });
    }
    const app = builder.withRPC({ responseHeaders: true }).build();
    const response = await app.request('/api/read');
    assertEquals([response.status, response.headers.get('x-cache')], [200, 'HIT']);
    const custom = os.$context<{ resHeaders: string }>().meta(
      routeMeta({ method: 'GET', path: '/custom' }),
    )
      .handler(({ context }) => context.resHeaders);
    const other = createService({ custom }, { name: 'custom' }).withContext(() => ({
      resHeaders: 'preserved',
    })).withRPC({ responseHeaders: true }).build();
    assertEquals(await (await other.request('/api/custom')).json(), 'preserved');
  }
});

Deno.test('read cache errors are redacted 503s only for known reasons, null and origin errors stay with the procedure', async () => {
  const fills: FillStore = {
    openFill: () => Promise.resolve({ hit: false, generation: 'generation' }),
    fill: () => Promise.reject(new Error('unexpected fill')),
    evict: () => Promise.resolve(),
  };
  const cache = createReadCache<string>(Object.assign(new MemoryKvAdapter(), fills), options);
  const key = cache.key('tenant', '1');
  let loads = 0;
  const read = os.$context<{ resHeaders?: Headers }>().meta(
    routeMeta({ method: 'GET', path: '/read' }),
  )
    .handler(async ({ context, signal }) => {
      const { value, hit } = await cache.read(key, () => {
        loads++;
        if (loads === 2) throw new ORPCError('CONFLICT', { message: 'origin' });
        return Promise.resolve(null);
      }, { signal });
      if (value === null) throw new ORPCError('NOT_FOUND');
      context.resHeaders!.set('X-Cache', hit ? 'HIT' : 'MISS');
      return value;
    });
  const fail = (reason: string) =>
    os.meta(routeMeta({ method: 'GET', path: `/fail-${reason}` })).handler(() => {
      if (reason === 'storage') throw new ReadCacheUnavailable(reason);
      throw Object.assign(new Error('internal detail'), { code: 'READ_CACHE_UNAVAILABLE', reason });
    });
  const app = createService({
    read,
    storage: fail('storage'),
    capacity: fail('capacity'),
    deadline: fail('deadline'),
    unknown: fail('unknown'),
  }, { name: 'cache' }).withRPC({ responseHeaders: true }).build();
  try {
    for (const reason of ['capacity', 'storage', 'deadline', 'unknown']) {
      const response = await app.request('/api/fail-' + reason);
      const body = await response.text();
      if (reason === 'unknown') assertEquals(response.status, 500);
      else {
        assertEquals([response.status, JSON.parse(body).code], [503, 'SERVICE_UNAVAILABLE']);
        assert(!body.includes('internal detail') && !body.includes(reason));
      }
    }
    for (const code of [404, 409, 404]) {
      const response = await app.request('/api/read');
      assertEquals([response.status, response.headers.get('x-cache')], [code, null]);
      if (code === 409) assertEquals((await response.json()).message, 'origin');
    }
    assertEquals(loads, 3);
    const rpc = await app.request('/api/rpc/storage', {
      method: 'POST',
      headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
      body: '{"json":{}}',
    });
    assertEquals([rpc.status, (await rpc.json()).json.code], [503, 'SERVICE_UNAVAILABLE']);
  } finally {
    await cache.close();
  }
});

const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
Deno.test({
  name:
    'two Redis clients fence a stale fill across two bound writes and isolate normalized IDs by tenant',
  ignore: !url,
  async fn() {
    const namespace = crypto.randomUUID();
    await using a = new RedisKvAdapter({ namespace, url });
    await using b = new RedisKvAdapter({ namespace, url });
    const reader = createReadCache<string>(a, options);
    const writer = createReadCache<string>(b, options);
    const store = createMemoryCommandStore();
    const handler = bindCommand(createCommandExecutor({ store }), command(), {
      ...policy,
      invalidate: (
        { principal },
      ) => [writer.key(String(principal.claims.tenant), String(Number('05')))],
    });
    const key = reader.key('alpha', '5');
    const other = reader.key('beta', '5');
    const entered = Promise.withResolvers<void>();
    const paused = Promise.withResolvers<string>();
    const pending = reader.read(key, () => {
      entered.resolve();
      return paused.promise;
    });
    const read = os.$context<{ resHeaders?: Headers }>().meta(
      routeMeta({ method: 'GET', path: '/read' }),
    )
      .handler(async ({ context, signal }) => {
        const { value, hit } = await reader.read(
          key,
          () => Promise.resolve(store.snapshot().business.value ?? null),
          { signal },
        );
        if (!value) throw new ORPCError('NOT_FOUND');
        context.resHeaders!.set('X-Cache', hit ? 'HIT' : 'MISS');
        return value;
      });
    const app = createService({ read }, { name: 'notes' }).withRPC({ responseHeaders: true })
      .build();
    const get = async () => {
      const response = await app.request('/api/read');
      return [response.headers.get('x-cache'), await response.json()];
    };
    try {
      await Promise.race([entered.promise, pending]);
      await reader.read(other, () => Promise.resolve('private'));
      await handler(invocation);
      assertEquals(await get(), ['MISS', 'test']);
      assertEquals(await get(), ['HIT', 'test']);
      await handler({
        ...invocation,
        context: { ...context, idempotencyKey: 'second-request-01' },
        input: { value: 'second' },
      });
      paused.resolve('old');
      assertEquals(await pending, { hit: false, value: 'old' });
      assertEquals(await get(), ['MISS', 'second']);
      assertEquals(await get(), ['HIT', 'second']);
      assertEquals(await reader.read(other, () => Promise.resolve('unexpected')), {
        hit: true,
        value: 'private',
      });
    } finally {
      paused.resolve('old');
      await Promise.all([reader.close(), writer.close()]);
    }
  },
});
