import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '../src/contracts/mod.ts';
import { type DbTransactionHandle, TX_BRAND } from '../ports/mod.ts';
import {
  createTransactionScope,
  currentDbExecutionContext,
  withDbExecutionContext,
} from '../src/runtime/mod.ts';

const refusal = 'db.tx.context_mismatch';
const unreachable = (): Promise<never> => {
  throw new Error('Unexpected callback');
};

function activeStores(): string[] {
  const registry = Reflect.get(
    globalThis,
    Symbol.for('@netscript/async-context/active-store-probes'),
  );
  return [...registry].filter((entry) =>
    entry.name.startsWith('@netscript/database.') && entry.isActive()
  ).map((entry) => entry.name).sort();
}

Deno.test('a verified identity survives awaits and detaches with both RFC 0011 probes', async () => {
  const clean = AsyncLocalStorage.snapshot();
  const scope = createTransactionScope('app');
  const source = { tenantId: 'red', actorId: 'alice' };
  let stale: ReturnType<typeof AsyncLocalStorage.snapshot> | undefined;
  await withDbExecutionContext(source, async () => {
    stale = AsyncLocalStorage.snapshot();
    source.tenantId = 'blue';
    await Promise.resolve();
    assertEquals(activeStores(), ['@netscript/database.execution']);
    assertEquals(currentDbExecutionContext(), { tenantId: 'red', actorId: 'alice' });
    assert(Object.isFrozen(currentDbExecutionContext()));
    await scope.run({}, ['orders'], async (tx) => {
      await Promise.resolve();
      assertStrictEquals(scope.current(), tx);
      assertEquals(activeStores(), [
        '@netscript/database.execution',
        '@netscript/database.transaction',
      ]);
      clean(() => {
        assertEquals(activeStores(), []);
        assertEquals(currentDbExecutionContext(), undefined);
        assertEquals(scope.current(), undefined);
      });
      await assertRejects(() => withDbExecutionContext(source, unreachable), DbError, refusal);
    });
    assertEquals(activeStores(), ['@netscript/database.execution']);
  });
  assert(stale);
  stale(() => assertThrows(currentDbExecutionContext, DbError, refusal));
  assertEquals(currentDbExecutionContext(), undefined);
  assertEquals(activeStores(), []);
  await assertRejects(
    () => withDbExecutionContext({ tenantId: ' ' }, unreachable),
    DbError,
    'db.rls.denied',
  );
});

Deno.test('the issuer rejects cloned handles, different checkouts and switched targets', async () => {
  const scope = createTransactionScope('app'), other = createTransactionScope('app');
  const lease = {}, spaces = ['orders'];
  const clean = AsyncLocalStorage.snapshot();
  await scope.run(lease, spaces, async (tx) => {
    assertEquals(tx[TX_BRAND], true);
    assertEquals(tx.depth, 0);
    assertEquals(tx.target, 'app');
    assert(Object.isFrozen(tx) && Object.isFrozen(tx.spaces));
    spaces.push('admin');
    scope.assertActive(tx, lease, 'orders');
    for (
      const action of [
        () => scope.assertActive({ ...tx }, lease, 'orders'),
        () => scope.assertActive(tx, {}, 'orders'),
        () => scope.assertActive(tx, lease, 'admin'),
        () => other.assertActive(tx, lease, 'orders'),
        () => clean(() => scope.assertActive(tx, lease, 'orders')),
        () => other.current(),
      ]
    ) assertThrows(action, DbError, refusal);
    for (
      const attempt of [
        () => scope.run({}, ['orders'], unreachable),
        () => scope.run(lease, ['admin'], unreachable),
        () => other.run(lease, ['orders'], unreachable),
        () => createTransactionScope('other').run(lease, ['orders'], unreachable),
        () => clean(() => other.run(lease, ['orders'], unreachable)),
        () => withDbExecutionContext({ tenantId: 'blue' }, unreachable),
      ]
    ) await assertRejects(attempt, DbError, refusal);
    scope.assertActive(tx, lease, 'orders');
  });
});

Deno.test('invalid space lists never activate a checkout', async () => {
  const scope = createTransactionScope('app'), lease = {};
  for (const spaces of [[], [' '], ['orders', 'orders'], 'ab', null]) {
    await assertRejects(
      () => scope.run(lease, spaces as readonly string[], unreachable),
      DbError,
      refusal,
    );
    assertEquals(scope.current(), undefined);
  }
  await scope.run(
    lease,
    ['orders'],
    (tx) => Promise.resolve(scope.assertActive(tx, lease, 'orders')),
  );
});

Deno.test('only the current nested frame runs and failed children restore their parent', async () => {
  const scope = createTransactionScope('app'), lease = {};
  const pause = Promise.withResolvers<void>();
  let child: DbTransactionHandle | undefined;
  await scope.run(lease, ['orders', 'outbox'], async (parent) => {
    const result = scope.run(lease, ['orders'], async (tx) => {
      child = tx;
      assertEquals(tx.depth, 1);
      scope.assertActive(tx, lease, 'orders');
      assertThrows(() => scope.assertActive(tx, lease, 'outbox'), DbError, refusal);
      assertThrows(() => scope.assertActive(parent, lease, 'orders'), DbError, refusal);
      await pause.promise;
      throw new Error('rollback');
    });
    try {
      assertThrows(() => scope.assertActive(parent, lease, 'orders'), DbError, refusal);
      await assertRejects(() => scope.run(lease, ['orders'], unreachable), DbError, refusal);
    } finally {
      pause.resolve();
    }
    await assertRejects(() => result, Error, 'rollback');
    assert(child?.signal.aborted);
    scope.assertActive(parent, lease, 'outbox');
    await scope.run(
      lease,
      ['outbox'],
      (tx) => Promise.resolve(scope.assertActive(tx, lease, 'outbox')),
    );
  });
});

Deno.test('a handle expires on success, rejection or abort and cannot follow a reused checkout', async () => {
  const scope = createTransactionScope('app'), lease = {};
  for (const outcome of ['success', 'reject', 'abort']) {
    const stop = new AbortController();
    let saved: DbTransactionHandle | undefined;
    let stale: ReturnType<typeof AsyncLocalStorage.snapshot> | undefined;
    let attempts = 0;
    const result = scope.run(lease, ['orders'], (tx) => {
      attempts++;
      saved = tx;
      stale = AsyncLocalStorage.snapshot();
      if (outcome === 'reject') return Promise.reject(new Error('callback'));
      if (outcome === 'abort') {
        stop.abort();
        assert(tx.signal.aborted);
        assertThrows(
          () => scope.assertActive(tx, lease, 'orders'),
          DbError,
          'db.connection.timeout',
        );
      }
      return Promise.resolve(42);
    }, stop.signal);
    if (outcome === 'success') assertEquals(await result, 42);
    else await assertRejects(() => result, Error, outcome === 'reject' ? 'callback' : refusal);
    assertEquals(attempts, 1);
    assert(saved?.signal.aborted);
    assert(stale);
    const expired = saved, detached = stale;
    await scope.run(lease, ['orders'], async (current) => {
      assertThrows(() => scope.assertActive(expired, lease, 'orders'), DbError, refusal);
      assertThrows(() => detached(() => scope.current()), DbError, refusal);
      await assertRejects(
        () => detached(() => scope.run(lease, ['orders'], unreachable)),
        DbError,
        refusal,
      );
      scope.assertActive(current, lease, 'orders');
    });
  }
  await assertRejects(
    () => scope.run(lease, ['orders'], unreachable, AbortSignal.abort()),
    DbError,
    refusal,
  );
});

Deno.test('concurrent requests cannot exchange live handles', async () => {
  const scope = createTransactionScope('app');
  const both = Promise.withResolvers<void>();
  const handles: DbTransactionHandle[] = [];
  const leases = [{}, {}];
  await Promise.all(
    leases.map((lease, i) =>
      withDbExecutionContext(
        { tenantId: String(i) },
        () =>
          scope.run(lease, ['orders'], async (tx) => {
            handles[i] = tx;
            if (i === 1) {
              both.resolve();
            }
            await both.promise;
            assertEquals(currentDbExecutionContext()?.tenantId, String(i));
            assertThrows(
              () => scope.assertActive(handles[1 - i]!, leases[1 - i]!, 'orders'),
              DbError,
              refusal,
            );
            scope.assertActive(tx, lease, 'orders');
          }),
      )
    ),
  );
});

Deno.test('unawaited nested work loses authority before the checkout is released', async () => {
  const scope = createTransactionScope('app'), lease = {};
  const cancelled = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let child: Promise<void> | undefined;
  const parent = scope.run(lease, ['orders'], () => {
    child = scope.run(lease, ['orders'], async (tx) => {
      tx.signal.addEventListener('abort', () => cancelled.resolve(), { once: true });
      await release.promise;
      assertThrows(() => scope.assertActive(tx, lease, 'orders'), DbError, refusal);
    });
    return Promise.resolve();
  });
  await cancelled.promise;
  assert(child);
  const rejected = assertRejects(() => child!, DbError, refusal);
  try {
    await assertRejects(() => scope.run(lease, ['orders'], unreachable), DbError, refusal);
  } finally {
    release.resolve();
  }
  await rejected;
  await assertRejects(() => parent, DbError, refusal);
  assertEquals(await scope.run(lease, ['orders'], () => Promise.resolve('free')), 'free');
});
