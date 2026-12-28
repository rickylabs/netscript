/** Owning Redis adapter tests; the command transport is inert before any operation. */
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { WatchError } from 'ioredis';
import { RedisConnectionManager } from '../adapters/redis/connection.ts';
import { KvError, RedisKvAdapter } from '../redis.ts';
import type { AtomicMutation } from '../types/kv-store.ts';

type Reply = (commands: number, attempt: number) => unknown;
/** ioredis@6.2.0 built/utils/index.js:86–104: transaction.js passes EXEC through wrapMultiResult.
 * The pinned normalizer wraps Error as [error], and ordinary details as [null, detail].
 * This source-proven fixture models that normalization before the actual owning adapter runs.
 */
function ioredisExecReplies(values: readonly unknown[]): unknown[] {
  return values.map((item) => item instanceof Error ? [item] : [null, item]);
}
function fixture(
  reply: Reply,
  options: { cleanupFails?: boolean; publicationFails?: boolean; watch?: boolean } = {},
) {
  let attempts = 0;
  let notifications = 0;
  let unwatches = 0;
  let closed = false;
  const calls: string[] = [];
  const client = {
    set: () => calls.push('SET'),
    psetex: () => calls.push('PSETEX'),
    del: () => calls.push('DEL'),
    watch: () => calls.push('WATCH'),
    unwatch() {
      unwatches++;
      return options.cleanupFails
        ? Promise.reject(new Error('synthetic cleanup failure'))
        : Promise.resolve('OK');
    },
    mget: (...keys: string[]) => Promise.resolve(keys.map(() => null)),
    multi() {
      calls.push('MULTI');
      let commands = 0;
      const multi = {
        set() {
          commands++;
          return multi;
        },
        psetex() {
          commands++;
          return multi;
        },
        del() {
          commands++;
          return multi;
        },
        exec() {
          calls.push('EXEC');
          attempts++;
          return Promise.resolve().then(() => reply(commands, attempts));
        },
      };
      return multi;
    },
    pipeline() {
      calls.push('pipeline');
      let commands = 0;
      const pipeline = {
        publish() {
          notifications++;
          commands++;
          return pipeline;
        },
        exec: () =>
          options.publicationFails
            ? Promise.reject(new Error('synthetic publication failure'))
            : Promise.resolve(Array.from({ length: commands }, () => [null, 1])),
      };
      return pipeline;
    },
  };
  const kv = new RedisKvAdapter({
    url: 'redis://fixture.invalid',
    namespace: 'atomic-outcomes',
    watch: options.watch,
  });
  Object.defineProperty(kv, 'connection', {
    value: {
      ensureClient: () => Promise.resolve(client),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    },
  });
  return {
    kv,
    calls,
    attempts: () => attempts,
    notifications: () => notifications,
    unwatches: () => unwatches,
    closed: () => closed,
  };
}
const mutations: AtomicMutation[] = [
  { type: 'set', key: ['first'], value: 'synthetic value' },
  { type: 'delete', key: ['middle'] },
  { type: 'set', key: ['last'], value: 1, expireIn: 1000 },
];
const success: Reply = (count) => Array.from({ length: count }, () => [null, 'OK']);

Deno.test('pinned ioredis normalization keeps one-element Error tuples and null success details', () => {
  const failure = new Error('synthetic');
  assertEquals(ioredisExecReplies(['OK', failure, null]), [[null, 'OK'], [failure], [null, null]]);
});

Deno.test('ioredis command failure survives failed task cleanup without notification or retry', async () => {
  const f = fixture(() => ioredisExecReplies([new Error('synthetic private detail'), 'OK', 'OK']), {
    cleanupFails: true,
  });
  try {
    const error = await assertRejects(() => f.kv.atomic([], mutations));
    assert(error instanceof Error);
    assertEquals(Reflect.get(error, 'reason'), 'command_failed');
    assertEquals(Reflect.get(error, 'cause'), undefined);
    assertEquals(f.notifications(), 0);
    assertEquals(f.attempts(), 1);
  } finally {
    await f.kv.close();
  }
});

Deno.test('Redis atomic validates all successful command tuples before notifying', async () => {
  const f = fixture((count) => Array.from({ length: count }, () => [null, null]));
  try {
    assert((await f.kv.atomic([], mutations)).ok);
    assertEquals(f.attempts(), 1);
    assertEquals(f.notifications(), 3);
  } finally {
    await f.kv.close();
  }
  assert(f.closed());
});

Deno.test('Redis null EXEC retries conflict and check mismatch never executes', async () => {
  const f = fixture((count, attempt) => attempt === 1 ? null : success(count, attempt));
  try {
    assert((await f.kv.atomic([], mutations)).ok);
    assertEquals(f.attempts(), 2);
    assertEquals(f.notifications(), 3);
    assertEquals(await f.kv.atomic([{ key: ['absent'], versionstamp: 'expected' }], mutations), {
      ok: false,
    });
    assertEquals(f.attempts(), 2);
  } finally {
    await f.kv.close();
  }
});

Deno.test('Redis repeated null EXEC retains bounded conflict failure', async () => {
  const f = fixture(() => null);
  try {
    assertEquals(await f.kv.atomic([], mutations), { ok: false });
    assertEquals(f.attempts(), 5);
    assertEquals(f.notifications(), 0);
  } finally {
    await f.kv.close();
  }
});

for (const failed of [0, 1, 2]) {
  Deno.test(`Redis command failure at position ${failed} is unconfirmed without retry or notification`, async () => {
    const f = fixture((count) =>
      ioredisExecReplies(Array.from(
        { length: count },
        (_, i) => i === failed ? new Error('synthetic command payload must remain private') : 'OK',
      ))
    );
    try {
      const error = await assertRejects(() => f.kv.atomic([], mutations));
      assert(error instanceof Error);
      assertEquals(error.name, 'KvAtomicCommitUnconfirmedError');
      assertEquals(Reflect.get(error, 'reason'), 'command_failed');
      assertEquals(Reflect.get(error, 'possiblyApplied'), true);
      assertEquals(Reflect.get(error, 'cause'), undefined);
      assertEquals(error.message.includes('synthetic command payload'), false);
      assertEquals(f.attempts(), 1);
      assertEquals(f.notifications(), 0);
    } finally {
      await f.kv.close();
    }
  });
}

const sparseTuple: unknown[] = [null];
sparseTuple.length = 2;
const sparseOuter: unknown[] = [[null, 1], [null, 1], [null, 1]];
delete sparseOuter[1];

for (
  const [label, result] of [
    ['missing', undefined],
    ['nonarray', {}],
    ['short', [[null, 'OK']]],
    ['long', [[null, 1], [null, 1], [null, 1], [null, 1]]],
    ['malformed tuple', [[null, 1], [null], [null, 1]]],
    ['sparse inner tuple', [[null, 1], sparseTuple, [null, 1]]],
    ['undefined success detail', [[null, 1], [null, undefined], [null, 1]]],
    ['ioredis normalized undefined detail', ioredisExecReplies(['OK', undefined, 'OK'])],
    ['sparse outer array', sparseOuter],
    ['missing error slot', [[null, 1], [undefined, 'OK'], [null, 1]]],
    ['non-error singleton', [[null, 1], ['unexpected'], [null, 1]]],
    ['non-error error slot', [[null, 1], ['unexpected', null], [null, 1]]],
    ['oversized error tuple', [[null, 1], [new Error('synthetic'), null, null], [null, 1]]],
  ] as const
) {
  Deno.test(`Redis ${label} EXEC result cannot certify a complete commit`, async () => {
    const f = fixture(() => result);
    try {
      const error = await assertRejects(() => f.kv.atomic([], mutations));
      assert(error instanceof Error);
      assertEquals(error.name, 'KvAtomicCommitUnconfirmedError');
      assertEquals(Reflect.get(error, 'reason'), 'malformed_result');
      assertEquals(f.attempts(), 1);
      assertEquals(f.notifications(), 0);
    } finally {
      await f.kv.close();
    }
  });
}

Deno.test('Redis rejected EXEC stays unconfirmed when unwatch cleanup also fails', async () => {
  const f = fixture(() => {
    throw new Error('synthetic execution rejection');
  }, { cleanupFails: true });
  try {
    const error = await assertRejects(() => f.kv.atomic([], mutations));
    assert(error instanceof Error);
    assertEquals(error.name, 'KvAtomicCommitUnconfirmedError');
    assertEquals(Reflect.get(error, 'reason'), 'execution_unconfirmed');
    assertEquals(f.attempts(), 1);
    assertEquals(f.unwatches(), 1);
    assertEquals(f.notifications(), 0);
  } finally {
    await f.kv.close();
  }
  assert(f.closed());
});

Deno.test('Redis committed data is not replayed when later notification fails', async () => {
  const f = fixture(success, { publicationFails: true });
  try {
    assert((await f.kv.atomic([], mutations)).ok);
    assertEquals(f.attempts(), 1);
    assertEquals(f.notifications(), 3);
  } finally {
    await f.kv.close();
  }
});

Deno.test('cache-only Redis rejects shared default namespaces and refuses both watch APIs', async () => {
  for (const namespace of [undefined, '', '   ', 'kv', 'kv:cache']) {
    assertThrows(() => new RedisKvAdapter({ namespace, watch: false }), TypeError, 'namespace');
  }
  await using kv = new RedisKvAdapter({ namespace: 'cache-only', watch: false });
  assertEquals(kv.supportsWatch, false);
  assertThrows(() => kv.watch([['x']]), KvError, 'watch is disabled');
  await assertRejects(
    () => kv.watchPrefix(['x'])[Symbol.asyncIterator]().next(),
    KvError,
    'watch is disabled',
  );
});

for (const watch of [undefined, true, false]) {
  Deno.test(`Redis watch=${watch} controls notifications independently of atomic WATCH`, async () => {
    const f = fixture((n) => ioredisExecReplies(Array(n).fill('OK')), { watch });
    await using kv = f.kv;
    await kv.set(['x'], 3n);
    await kv.set(['y'], 'cached', { expireIn: 500 });
    await kv.delete(['y']);
    const result = await kv.atomic([], [
      { type: 'set', key: ['counter'], value: 1n },
      { type: 'sum', key: ['counter'], value: 2n },
      { type: 'delete', key: ['x'] },
    ]);
    assert(result.ok);
    assertEquals(kv.supportsWatch, watch !== false);
    assertEquals(f.notifications(), watch === false ? 0 : 6);
    assertEquals(
      f.calls,
      watch === false ? ['SET', 'PSETEX', 'DEL', 'WATCH', 'MULTI', 'EXEC'] : [
        'SET',
        'pipeline',
        'PSETEX',
        'pipeline',
        'DEL',
        'pipeline',
        'WATCH',
        'MULTI',
        'EXEC',
        'pipeline',
      ],
    );
  });
}

Deno.test('Redis WatchError retries optimistically as a clean conflict and honors retry budget', async () => {
  const f = fixture((count, attempt) =>
    attempt === 1 ? Promise.reject(new WatchError()) : success(count, attempt)
  );
  try {
    assert((await f.kv.atomic([], mutations)).ok);
    assertEquals(f.attempts(), 2);
    assertEquals(f.notifications(), 3);
  } finally {
    await f.kv.close();
  }

  const exhausted = fixture(() => Promise.reject(new WatchError()));
  try {
    assertEquals(await exhausted.kv.atomic([], mutations), { ok: false });
    assertEquals(exhausted.attempts(), 5);
    assertEquals(exhausted.notifications(), 0);
  } finally {
    await exhausted.kv.close();
  }
});

Deno.test('RedisConnectionManager pins adapter invariants while preserving caller options', () => {
  const manager = new RedisConnectionManager('redis://127.0.0.1:6379', {
    protocol: 2,
    maintNotifications: 'disabled',
    replyMapping: 'resp3',
    autoResendUnfulfilledCommands: true,
  });
  const options = manager['createRedisOptions']();
  assertEquals(options.protocol, 2);
  assertEquals(options.maintNotifications, 'disabled');
  assertEquals(options.replyMapping, 'legacy');
  assertEquals(options.autoResendUnfulfilledCommands, false);
  assertEquals(options.commandTimeout, 10_000);
  assertEquals(options.clientInfoTag, 'netscript-kv');
  assertEquals(options.enableOfflineQueue, false);
  assertEquals(options.enableReadyCheck, true);

  const subOptions = manager['createRedisOptions']('subscriber');
  assertEquals(subOptions.clientInfoTag, 'netscript-kv-sub');

  const cacheManager = new RedisConnectionManager('redis://127.0.0.1:6379', {}, 'cache');
  const cacheOptions = cacheManager['createRedisOptions']();
  assertEquals(cacheOptions.maintNotifications, 'disabled');
  assertEquals(cacheOptions.clientInfoTag, 'netscript-kv-cache');
  assertEquals(cacheOptions.commandTimeout, undefined);
  assertEquals(cacheOptions.autoResendUnfulfilledCommands, false);
});

Deno.test('Redis atomic retries handoff offline-queue pause without throwing execution_unconfirmed', async () => {
  const handoffError = new Error(
    'Command cannot be queued during a connection handoff because enableOfflineQueue is false',
  );
  const f = fixture((count, attempt) =>
    attempt === 1 ? Promise.reject(handoffError) : success(count, attempt)
  );
  try {
    assert((await f.kv.atomic([], mutations)).ok);
    assertEquals(f.attempts(), 2);
    assertEquals(f.notifications(), 3);
  } finally {
    await f.kv.close();
  }
});
