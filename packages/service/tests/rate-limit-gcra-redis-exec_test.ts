/**
 * RFC 0008 Gate 5b(a) — RedisKvAdapter MULTI/EXEC command-error confirmation through
 * `createKvRateLimitStore(..., { policy: { kind: 'gcra' } })` over an inert transport.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from '@std/assert';
import {
  KvAtomicCommitUnconfirmedError,
  type KvAtomicCommitUnconfirmedReason,
  KvError,
} from '@netscript/kv';
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createKvRateLimitStore } from '../src/rate-limit/mod.ts';

interface QueuedCommand {
  readonly op: 'set' | 'psetex' | 'del';
  readonly key: string;
  readonly value?: string;
}

type ExecReply = (commands: readonly QueuedCommand[], attempt: number) => unknown;

/**
 * Models pinned `ioredis@5.11.1` (`built/utils/index.js:51-68`) `wrapMultiResult`:
 * command errors become 1-element `[error]` tuples; non-error results become `[null, detail]`.
 */
function ioredisExecReplies(values: readonly unknown[]): unknown[] {
  return values.map((item) => item instanceof Error ? [item] : [null, item]);
}

function isConfirmedReplies(result: unknown, expectedCount: number): boolean {
  if (!Array.isArray(result) || result.length !== expectedCount) return false;
  for (let i = 0; i < expectedCount; i++) {
    if (!Object.hasOwn(result, i)) return false;
    const entry = result[i];
    if (
      !Array.isArray(entry) || entry.length < 2 ||
      !Object.hasOwn(entry, 0) || !Object.hasOwn(entry, 1) ||
      entry[0] !== null || entry[1] === undefined
    ) {
      return false;
    }
  }
  return true;
}

function assertSafeUnconfirmedError(
  error: KvAtomicCommitUnconfirmedError,
  expectedReason: KvAtomicCommitUnconfirmedReason,
  forbiddenDetails: readonly string[],
): void {
  assertInstanceOf(error, KvError);
  assertEquals(error.reason, expectedReason);
  assertEquals(error.possiblyApplied, true);
  assertEquals(error.cause, undefined);
  for (const detail of forbiddenDetails) {
    assert(
      !error.message.includes(detail),
      `error message leaked forbidden detail ${JSON.stringify(detail)}: ${error.message}`,
    );
  }
}

function createInertRedisFixture(
  reply: ExecReply,
  options: { readonly cleanupErrorDetail?: string } = {},
) {
  const backing = new Map<string, string>();
  let execAttempts = 0;
  let notifications = 0;
  let unwatches = 0;
  let closed = false;

  const client = {
    get: (key: string) => Promise.resolve(backing.get(key) ?? null),
    mget: (...keys: string[]) => Promise.resolve(keys.map((key) => backing.get(key) ?? null)),
    watch: () => Promise.resolve('OK'),
    unwatch() {
      unwatches++;
      return options.cleanupErrorDetail !== undefined
        ? Promise.reject(new Error(options.cleanupErrorDetail))
        : Promise.resolve('OK');
    },
    multi() {
      const queued: QueuedCommand[] = [];
      const multi = {
        set(key: string, value: string) {
          queued.push({ op: 'set', key, value });
          return multi;
        },
        psetex(key: string, _ttlMs: number, value: string) {
          queued.push({ op: 'psetex', key, value });
          return multi;
        },
        del(key: string) {
          queued.push({ op: 'del', key });
          return multi;
        },
        exec() {
          execAttempts++;
          return Promise.resolve()
            .then(() => reply(queued, execAttempts))
            .then((result) => {
              if (isConfirmedReplies(result, queued.length)) {
                for (const cmd of queued) {
                  if (cmd.op === 'del') backing.delete(cmd.key);
                  else if (cmd.value !== undefined) backing.set(cmd.key, cmd.value);
                }
              }
              return result;
            });
        },
      };
      return multi;
    },
    pipeline() {
      let commands = 0;
      const pipeline = {
        publish() {
          notifications++;
          commands++;
          return pipeline;
        },
        exec: () => Promise.resolve(Array.from({ length: commands }, () => [null, 1])),
      };
      return pipeline;
    },
  };

  const kv = new RedisKvAdapter({ url: 'redis://fixture.invalid', namespace: 'rfc0008-gate5ba' });
  Object.defineProperty(kv, 'connection', {
    value: {
      ensureClient: () => Promise.resolve(client),
      close: () => {
        closed = true;
        return Promise.resolve();
      },
    },
  });

  const store = createKvRateLimitStore(kv, {
    prefix: ['rfc0008-gate5ba'],
    policy: { kind: 'gcra' },
  });

  return {
    kv,
    store,
    execAttempts: () => execAttempts,
    notifications: () => notifications,
    unwatches: () => unwatches,
    closed: () => closed,
  };
}

Deno.test(
  'GCRA Gate 5b(a) control: confirmed RedisKvAdapter EXEC commits and enforces rolling quota',
  async () => {
    const f = createInertRedisFixture((cmds) => ioredisExecReplies(cmds.map(() => 'OK')));
    try {
      assertEquals(
        await f.store.consume({ key: 'client-ok', limit: 1, windowMs: 60_000, now: 1_000 }),
        { allowed: true, resetAt: 61_000 },
      );
      assertEquals(f.execAttempts(), 1);
      assertEquals(f.notifications(), 1);

      assertEquals(
        await f.store.consume({ key: 'client-ok', limit: 1, windowMs: 60_000, now: 1_500 }),
        { allowed: false, resetAt: 61_000, retryAt: 61_000 },
      );
      // Quota denial performs zero additional EXEC writes.
      assertEquals(f.execAttempts(), 1);
    } finally {
      await f.kv.close();
    }
    assert(f.closed());
  },
);

Deno.test(
  'GCRA Gate 5b(a): RedisKvAdapter EXEC command error throws KvAtomicCommitUnconfirmedError and never admits',
  async () => {
    const privateDetail = 'WRONGTYPE synthetic private key payload';
    const key = 'client-err-secret-id';
    const f = createInertRedisFixture((cmds) =>
      ioredisExecReplies(cmds.map(() => new Error(privateDetail)))
    );
    try {
      const error = await assertRejects(
        () => f.store.consume({ key, limit: 2, windowMs: 60_000, now: 1_000 }),
        KvAtomicCommitUnconfirmedError,
      );
      assertSafeUnconfirmedError(error, 'command_failed', [privateDetail, key]);
      assertEquals(f.execAttempts(), 1);
      assertEquals(f.notifications(), 0);
    } finally {
      await f.kv.close();
    }
  },
);

Deno.test(
  'GCRA Gate 5b(a): RedisKvAdapter EXEC command error on existing GCRA key update throws without CAS retry',
  async () => {
    const updateDetail = 'ERR synthetic update command payload';
    const key = 'client-update-secret-id';
    const f = createInertRedisFixture((cmds, attempt) =>
      attempt === 1
        ? ioredisExecReplies(cmds.map(() => 'OK'))
        : ioredisExecReplies(cmds.map(() => new Error(updateDetail)))
    );
    try {
      const initial = await f.store.consume({ key, limit: 2, windowMs: 60_000, now: 1_000 });
      assertEquals(initial.allowed, true);
      assertEquals(f.execAttempts(), 1);

      const error = await assertRejects(
        () => f.store.consume({ key, limit: 2, windowMs: 60_000, now: 1_100 }),
        KvAtomicCommitUnconfirmedError,
      );
      assertSafeUnconfirmedError(error, 'command_failed', [updateDetail, key]);
      assertEquals(f.execAttempts(), 2);
      assertEquals(f.notifications(), 1);
    } finally {
      await f.kv.close();
    }
  },
);

for (
  const [label, malformedReply, forbiddenDetails] of [
    ['undefined detail tuple', () => [[null, undefined]], ['client-malformed-secret']],
    [
      'sparse inner tuple',
      () => {
        const tuple: unknown[] = new Array(2);
        tuple[0] = null;
        return [tuple];
      },
      ['client-malformed-secret'],
    ],
    [
      'wrong-length reply with private payload',
      () => [[null, 'secret-malformed-reply-payload'], [null, 'extra-secret']],
      ['secret-malformed-reply-payload', 'extra-secret', 'client-malformed-secret'],
    ],
  ] as const
) {
  Deno.test(
    `GCRA Gate 5b(a): RedisKvAdapter malformed EXEC (${label}) throws without retry or admission`,
    async () => {
      const f = createInertRedisFixture(malformedReply);
      try {
        const error = await assertRejects(
          () =>
            f.store.consume({
              key: 'client-malformed-secret',
              limit: 2,
              windowMs: 60_000,
              now: 1_000,
            }),
          KvAtomicCommitUnconfirmedError,
        );
        assertSafeUnconfirmedError(error, 'malformed_result', forbiddenDetails);
        assertEquals(f.execAttempts(), 1);
        assertEquals(f.notifications(), 0);
      } finally {
        await f.kv.close();
      }
    },
  );
}

Deno.test(
  'GCRA Gate 5b(a): rejected Redis EXEC with failing unwatch preserves execution_unconfirmed without retry',
  async () => {
    const execDetail = 'synthetic connection dropped mid-EXEC secret';
    const cleanupDetail = 'synthetic unwatch cleanup secret';
    const key = 'client-drop-secret-id';
    const f = createInertRedisFixture(
      () => Promise.reject(new Error(execDetail)),
      { cleanupErrorDetail: cleanupDetail },
    );
    try {
      const error = await assertRejects(
        () => f.store.consume({ key, limit: 2, windowMs: 60_000, now: 1_000 }),
        KvAtomicCommitUnconfirmedError,
      );
      assertSafeUnconfirmedError(error, 'execution_unconfirmed', [execDetail, cleanupDetail, key]);
      assertEquals(f.execAttempts(), 1);
      assertEquals(f.unwatches(), 1);
      assertEquals(f.notifications(), 0);
    } finally {
      await f.kv.close();
    }
  },
);

Deno.test(
  'GCRA Gate 5b(a) control: null Redis EXEC still retries optimistic WATCH conflict and commits',
  async () => {
    const f = createInertRedisFixture((cmds, attempt) =>
      attempt === 1 ? null : ioredisExecReplies(cmds.map(() => 'OK'))
    );
    try {
      assertEquals(
        await f.store.consume({ key: 'client-conflict', limit: 2, windowMs: 60_000, now: 1_000 }),
        { allowed: true, resetAt: 31_000 },
      );
      assertEquals(f.execAttempts(), 2);
      assertEquals(f.notifications(), 1);
    } finally {
      await f.kv.close();
    }
  },
);
