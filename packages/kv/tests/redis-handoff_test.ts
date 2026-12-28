/**
 * Local RESP3 wire tests proving ioredis 6 Smart Client Handoff (`MOVING`),
 * dropped `EXEC` reply safety (`autoResendUnfulfilledCommands: false`),
 * `close()` during handoff pauses, and `commandTimeout` bounds.
 */
import { assert, assertEquals, assertRejects } from '@std/assert';
import { deadline, delay } from '@std/async';
import { KvAtomicCommitUnconfirmedError } from '../application/errors.ts';
import { RedisKvAdapter } from '../redis.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function respBulk(value: string | null): string {
  if (value === null) return '$-1\r\n';
  const bytes = encoder.encode(value);
  return `$${bytes.byteLength}\r\n${value}\r\n`;
}

function respArray(items: readonly string[]): string {
  return `*${items.length}\r\n${items.join('')}`;
}

function respMovingPush(seq: number, graceSeconds: number, hostPort: string): string {
  return `>4\r\n+MOVING\r\n:${seq}\r\n:${graceSeconds}\r\n${respBulk(hostPort)}`;
}

/** Parse one RESP array command from `buffer`, returning `[args, rest]` or `null` if incomplete. */
function parseRespCommand(buffer: Uint8Array): [string[], Uint8Array] | null {
  const findCrlf = (from: number): number => {
    for (let i = from; i + 1 < buffer.length; i++) {
      if (buffer[i] === 13 && buffer[i + 1] === 10) return i;
    }
    return -1;
  };
  if (buffer.length === 0) return null;
  if (buffer[0] !== 42 /* '*' */) return null;
  const headerEnd = findCrlf(1);
  if (headerEnd === -1) return null;
  const count = Number(decoder.decode(buffer.subarray(1, headerEnd)));
  if (!Number.isInteger(count) || count < 0) return null;
  let offset = headerEnd + 2;
  const args: string[] = [];
  for (let i = 0; i < count; i++) {
    if (offset >= buffer.length || buffer[offset] !== 36 /* '$' */) return null;
    const lenEnd = findCrlf(offset + 1);
    if (lenEnd === -1) return null;
    const len = Number(decoder.decode(buffer.subarray(offset + 1, lenEnd)));
    if (!Number.isInteger(len) || len < 0) return null;
    const dataStart = lenEnd + 2;
    const dataEnd = dataStart + len;
    if (dataEnd + 2 > buffer.length) return null;
    args.push(decoder.decode(buffer.subarray(dataStart, dataEnd)));
    offset = dataEnd + 2;
  }
  return [args, buffer.subarray(offset)];
}

interface FakeRespServerOptions {
  readonly store: Map<string, string>;
  readonly helloDelayMs?: number;
  readonly stallHandshake?: boolean;
  readonly stallGet?: boolean;
  readonly onCommand?: (
    cmd: string,
    args: readonly string[],
    conn: Deno.Conn,
  ) => Promise<string | 'drop' | 'stall' | null> | string | 'drop' | 'stall' | null;
}

class FakeRespServer implements AsyncDisposable {
  readonly listener: Deno.TcpListener;
  readonly port: number;
  readonly commands: string[] = [];
  readonly openConns = new Set<Deno.Conn>();
  readonly closedCount = { value: 0 };
  #closed = false;
  readonly #acceptLoop: Promise<void>;

  constructor(private readonly options: FakeRespServerOptions) {
    this.listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
    this.port = (this.listener.addr as Deno.NetAddr).port;
    this.#acceptLoop = this.#serve();
  }

  get url(): string {
    return `redis://127.0.0.1:${this.port}`;
  }

  async #serve(): Promise<void> {
    try {
      for await (const conn of this.listener) {
        if (this.#closed) {
          conn.close();
          break;
        }
        this.openConns.add(conn);
        void this.#handleConn(conn);
      }
    } catch {
      // Listener closed during teardown.
    }
  }

  async #handleConn(conn: Deno.Conn): Promise<void> {
    let pending = new Uint8Array(0);
    let inMulti = false;
    let queued: Array<readonly string[]> = [];
    const buf = new Uint8Array(16_384);
    try {
      while (!this.#closed) {
        const n = await conn.read(buf);
        if (n === null) break;
        const combined = new Uint8Array(pending.length + n);
        combined.set(pending);
        combined.set(buf.subarray(0, n), pending.length);
        pending = combined;

        while (true) {
          const parsed = parseRespCommand(pending);
          if (!parsed) break;
          const [args, rest] = parsed;
          pending = new Uint8Array(rest);
          const cmd = (args[0] ?? '').toUpperCase();
          this.commands.push(cmd);

          if (this.options.onCommand) {
            const custom = await this.options.onCommand(cmd, args, conn);
            if (custom === 'drop') return;
            if (custom === 'stall') {
              await new Promise(() => {});
            }
            if (typeof custom === 'string') {
              await conn.write(encoder.encode(custom));
              continue;
            }
          }

          if (cmd === 'HELLO') {
            if (this.options.stallHandshake) {
              await new Promise(() => {});
            }
            if (this.options.helloDelayMs) {
              await delay(this.options.helloDelayMs);
            }
            await conn.write(
              encoder.encode(
                '%3\r\n$6\r\nserver\r\n$5\r\nredis\r\n$5\r\nproto\r\n:3\r\n$2\r\nid\r\n:1\r\n',
              ),
            );
            continue;
          }
          if (cmd === 'CLIENT') {
            await conn.write(encoder.encode('+OK\r\n'));
            continue;
          }
          if (cmd === 'INFO') {
            await conn.write(encoder.encode(respBulk('loading:0\r\n')));
            continue;
          }
          if (cmd === 'PING') {
            await conn.write(encoder.encode('+PONG\r\n'));
            continue;
          }
          if (cmd === 'QUIT') {
            await conn.write(encoder.encode('+OK\r\n'));
            return;
          }
          if (cmd === 'WATCH' || cmd === 'UNWATCH') {
            await conn.write(encoder.encode('+OK\r\n'));
            continue;
          }
          if (cmd === 'MULTI') {
            inMulti = true;
            queued = [];
            await conn.write(encoder.encode('+OK\r\n'));
            continue;
          }
          if (cmd === 'EXEC') {
            inMulti = false;
            const replies: string[] = [];
            for (const q of queued) {
              replies.push(this.#applyWrite(q));
            }
            queued = [];
            await conn.write(encoder.encode(respArray(replies)));
            continue;
          }
          if (inMulti) {
            queued.push(args);
            await conn.write(encoder.encode('+QUEUED\r\n'));
            continue;
          }
          if (cmd === 'GET') {
            if (this.options.stallGet) {
              await new Promise(() => {});
            }
            await conn.write(encoder.encode(respBulk(this.options.store.get(args[1]) ?? null)));
            continue;
          }
          if (cmd === 'MGET') {
            const values = args.slice(1).map((k) => respBulk(this.options.store.get(k) ?? null));
            await conn.write(encoder.encode(respArray(values)));
            continue;
          }
          if (cmd === 'PUBLISH') {
            await conn.write(encoder.encode(':0\r\n'));
            continue;
          }
          await conn.write(encoder.encode(this.#applyWrite(args)));
        }
      }
    } catch {
      // Connection closed.
    } finally {
      this.openConns.delete(conn);
      this.closedCount.value++;
      try {
        conn.close();
      } catch {
        // Already closed.
      }
    }
  }

  #applyWrite(args: readonly string[]): string {
    const cmd = (args[0] ?? '').toUpperCase();
    if (cmd === 'SET') {
      this.options.store.set(args[1], args[2]);
      return '+OK\r\n';
    }
    if (cmd === 'PSETEX') {
      this.options.store.set(args[1], args[3]);
      return '+OK\r\n';
    }
    if (cmd === 'DEL') {
      const existed = this.options.store.delete(args[1]) ? 1 : 0;
      return `:${existed}\r\n`;
    }
    return '+OK\r\n';
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.#closed = true;
    try {
      this.listener.close();
    } catch {
      // Already closed.
    }
    for (const conn of this.openConns) {
      try {
        conn.close();
      } catch {
        // Already closed.
      }
    }
    await this.#acceptLoop;
  }
}

Deno.test('RedisKvAdapter.atomic() retries cleanly across a real RESP3 MOVING handoff pause', async () => {
  const sharedStore = new Map<string, string>();
  await using serverB = new FakeRespServer({
    store: sharedStore,
    helloDelayMs: 90,
  });
  let pushedMoving = false;
  await using serverA = new FakeRespServer({
    store: sharedStore,
    async onCommand(cmd, args, conn) {
      if (cmd === 'MGET' && !pushedMoving) {
        pushedMoving = true;
        const values = args.slice(1).map((k) => respBulk(sharedStore.get(k) ?? null));
        // Deliver MGET reply followed immediately by a real RESP3 MOVING push frame
        // so ioredis pauses writes right before MULTI/EXEC.
        await conn.write(
          encoder.encode(respArray(values) + respMovingPush(1, 2, `127.0.0.1:${serverB.port}`)),
        );
        return '';
      }
      return null;
    },
  });

  await using kv = new RedisKvAdapter({ url: serverA.url, namespace: 'handoff-atomic' });
  await kv.set(['counter'], 1);
  const before = await kv.get<number>(['counter']);
  assert(before);

  const result = await deadline(
    kv.atomic(
      [{ key: ['counter'], versionstamp: before.versionstamp }],
      [{ type: 'set', key: ['counter'], value: 2 }],
    ),
    5_000,
  );
  assertEquals(result.ok, true);
  assertEquals(pushedMoving, true);
  assertEquals(serverA.commands.includes('MULTI'), false, 'no MULTI may reach serverA');
  assertEquals(serverB.commands.includes('EXEC'), true, 'commit must complete on serverB');
  const after = await kv.get<number>(['counter']);
  assertEquals(after?.value, 2);
});

Deno.test('RedisKvAdapter.close() resolves and closes sockets during an active MOVING pause', async () => {
  const sharedStore = new Map<string, string>();
  await using serverB = new FakeRespServer({
    store: sharedStore,
    stallHandshake: true,
  });
  const movingSent = Promise.withResolvers<void>();
  await using serverA = new FakeRespServer({
    store: sharedStore,
    async onCommand(cmd, _args, conn) {
      if (cmd === 'GET') {
        await conn.write(
          encoder.encode(respBulk(null) + respMovingPush(1, 5, `127.0.0.1:${serverB.port}`)),
        );
        movingSent.resolve();
        return '';
      }
      return null;
    },
  });

  const kv = new RedisKvAdapter({ url: serverA.url, namespace: 'handoff-close' });
  assertEquals(await kv.get(['missing']), null);
  await deadline(movingSent.promise, 2_000);
  // Give ioredis a tick to enter the MOVING write-pause before closing.
  await delay(30);

  await deadline(kv.close(), 2_000);
  // Verify serverA observes the socket closing rather than remaining open.
  const closeDeadline = performance.now() + 2_000;
  while (serverA.openConns.size > 0 && performance.now() < closeDeadline) {
    await delay(10);
  }
  assertEquals(serverA.openConns.size, 0, 'primary socket must close even if QUIT fails in pause');
});

Deno.test('RedisKvAdapter.atomic() never resends an unguarded EXEC after a dropped EXEC reply', async () => {
  const store = new Map<string, string>();
  let execCount = 0;
  let concurrentEnvelope = '';
  await using server = new FakeRespServer({
    store,
    onCommand(cmd) {
      if (cmd === 'EXEC') {
        execCount++;
        // Simulate a concurrent writer winning on the server while the TCP
        // connection drops before the client sees any EXEC reply.
        const [key] = [...store.keys()];
        if (key) {
          concurrentEnvelope = JSON.stringify({
            value: 'concurrent-winner',
            versionstamp: 'v-new',
          });
          store.set(key, concurrentEnvelope);
        }
        return 'drop';
      }
      return null;
    },
  });

  await using kv = new RedisKvAdapter({ url: server.url, namespace: 'no-resend-exec' });
  await kv.set(['item'], 'initial');
  const initial = await kv.get<string>(['item']);
  assert(initial);

  const error = await assertRejects(
    () =>
      kv.atomic(
        [{ key: ['item'], versionstamp: initial.versionstamp }],
        [{ type: 'set', key: ['item'], value: 'stale-overwrite' }],
      ),
    KvAtomicCommitUnconfirmedError,
  );
  assertEquals(error.reason, 'execution_unconfirmed');
  // Wait briefly to confirm ioredis did not silently replay MULTI/EXEC on reconnect.
  await delay(250);
  assertEquals(execCount, 1, 'EXEC must never be resent without its WATCH after disconnect');
  const current = await kv.get<string>(['item']);
  assertEquals(current?.value, 'concurrent-winner');
});

Deno.test('RedisKvAdapter commandTimeout bounds stalled reads on an unresponsive socket', async () => {
  const store = new Map<string, string>();
  await using server = new FakeRespServer({ store, stallGet: true });
  await using kv = new RedisKvAdapter({
    url: server.url,
    namespace: 'bounded-get',
    options: { commandTimeout: 150 },
  });
  await assertRejects(
    () => deadline(kv.get(['stalled']), 1_500),
    Error,
    'timed out',
  );
});
