/** `fetch`, `onStatusChange` and `restart` of `createNetScriptStreamDB` against a real server. @module */

import { assert, assertEquals, assertExists, assertRejects } from '@std/assert';
import { DurableStream, FetchError } from '@durable-streams/client';
import { createStateSchema } from '@durable-streams/state';
import { createStreamDB } from '@durable-streams/state/db';
import { z } from 'zod';
import {
  createNetScriptStreamDB,
  type NetScriptStreamDB,
  type NetScriptStreamDBFactoryInput,
  type NetScriptStreamDBFailure,
  type NetScriptStreamDBOptions,
} from '../src/runtime/streams/create-stream-db.ts';
import { startReferenceServer } from './_fixtures/stream-db-test-runtime.ts';

const definition = {
  members: {
    schema: z.object({ id: z.string(), role: z.string() }),
    type: 'member',
    primaryKey: 'id',
  },
};
type Members = typeof definition;
const schema = createStateSchema(definition);
const STREAM = '/v1/stream/netscript/members';
const COOKIE = 'reader=signed-in';

interface Read {
  readonly offset: string | null;
  readonly live: string | null;
  readonly status: number;
}

/** Host that lets only requests with the reader cookie pass to the streams server. */
interface Gateway {
  readonly url: string;
  readonly reads: Read[];
  session: string;
  down(): Promise<void>;
  up(): void;
}

function startGateway(upstream: string): Gateway {
  let abort = new AbortController();
  let server: Deno.HttpServer<Deno.NetAddr>;
  const reads: Read[] = [];
  const gateway = { url: '', reads, session: COOKIE, down, up };
  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const record = (status: number) =>
      reads.push({
        offset: url.searchParams.get('offset'),
        live: url.searchParams.get('live'),
        status,
      });
    if (request.headers.get('cookie') !== gateway.session) {
      record(401);
      return new Response(null, { status: 401 });
    }
    try {
      const response = await fetch(new URL(`${url.pathname}${url.search}`, upstream), {
        signal: abort.signal,
      });
      const body = response.status === 204 ? null : await response.arrayBuffer();
      record(response.status);
      const headers = new Headers(response.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      return new Response(body, { status: response.status, headers });
    } catch {
      return new Response(null, { status: 502 });
    }
  }
  function up(): void {
    abort = new AbortController();
    const port = server ? server.addr.port : 0;
    server = Deno.serve({ hostname: '127.0.0.1', port, onListen() {} }, handle);
    gateway.url = `http://127.0.0.1:${server.addr.port}`;
  }
  async function down(): Promise<void> {
    abort.abort();
    await server.shutdown();
  }
  up();
  return gateway;
}

async function until(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 1_000 && !predicate(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert(predicate(), `Did not happen in time: ${label}`);
}

/** Rows without the insertion counter that the upstream client adds to each row. */
function rows(db: NetScriptStreamDB<Members>): Record<string, string> {
  return Object.fromEntries(
    db.collections.members.toArray.map(({ id, role }) => [id, role] as const).sort(),
  );
}

function withCookie(calls: RequestInit[] = []): typeof globalThis.fetch {
  return (input, init) => {
    calls.push(init ?? {});
    const headers = new Headers(init?.headers);
    headers.set('cookie', COOKIE);
    return fetch(input, { ...init, headers });
  };
}

async function withStreams(
  action: (context: {
    readonly server: string;
    readonly gateway: Gateway;
    readonly append: (event: unknown) => Promise<void>;
    /** Delete the stream and create an empty one at the same address. */
    readonly recreate: () => Promise<void>;
    readonly open: (
      options: Partial<NetScriptStreamDBOptions<Members>>,
    ) => NetScriptStreamDB<Members>;
  }) => Promise<void>,
): Promise<void> {
  const dataDir = await Deno.makeTempDir();
  const server = await startReferenceServer(dataDir);
  const gateway = startGateway(server.url);
  const open: NetScriptStreamDB<Members>[] = [];
  const originalError = console.error;
  console.error = () => {};
  try {
    // Plain requests, so that the resource check of a test covers only the reader.
    const write = async (method: string, body?: string) => {
      const response = await fetch(new URL(STREAM, server.url), {
        method,
        body,
        headers: { 'content-type': 'application/json' },
      });
      await response.body?.cancel();
      assert(response.ok, `${method} answered ${response.status}`);
    };
    await write('PUT');
    await action({
      server: server.url,
      gateway,
      append: (event) => write('POST', JSON.stringify(event)),
      async recreate() {
        await write('DELETE');
        await write('PUT');
      },
      open(options) {
        const db = createNetScriptStreamDB<Members>({
          baseUrl: gateway.url,
          streamPath: '/members',
          schema,
          headers: {},
          reconnect: { maxRetries: 2, initialDelayMs: 5, maxDelayMs: 10 },
          ...options,
        });
        open.push(db);
        return db;
      },
    });
  } finally {
    for (const db of open) db.stop?.();
    await gateway.down();
    await server.kill();
    console.error = originalError;
    await Deno.remove(dataDir, { recursive: true });
  }
}

async function deadline(pending: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Test deadline exceeded.')), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function test(name: string, fn: () => Promise<void>): void {
  Deno.test({
    name,
    fn: () => deadline(fn()),
    sanitizeOps: true,
    sanitizeResources: true,
    sanitizeExit: true,
  });
}

test('restart after an outage beyond the budget equals a client that never lost the connection', async () => {
  await withStreams(async ({ server, gateway, append, open }) => {
    const calls: RequestInit[] = [];
    const db = open({ fetch: withCookie(calls) });
    const steady = open({ baseUrl: server });
    const statuses: string[] = [];
    assertExists(db.onStatusChange);
    assertExists(db.restart);
    db.onStatusChange((status) => statuses.push(status));

    await append(schema.members.insert({
      value: { id: 'ada', role: 'admin' },
    }));
    await append(schema.members.insert({
      value: { id: 'bo', role: 'viewer' },
    }));
    await Promise.all([db.preload?.(), steady.preload?.()]);
    await until(() => db.status === 'live', 'live');
    const members = db.collections.members;
    const ada = members.get('ada');
    const applied: string[] = [];
    const subscription = members.subscribeChanges((changes) => {
      for (const { type, key } of changes) applied.push(`${type} ${key}`);
    }, { includeInitialState: true });
    applied.length = 0;
    const consumed = gateway.reads.length;

    await gateway.down();
    await until(() => db.status === 'failed', 'budget used up');
    await append(schema.members.update({
      value: { id: 'bo', role: 'editor' },
    }));
    await append(schema.members.insert({
      value: { id: 'cy', role: 'viewer' },
    }));
    await append(schema.members.delete({ key: 'ada' }));
    gateway.up();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(db.status, 'failed');
    assertEquals(gateway.reads.length, consumed);
    assertEquals(rows(db), { ada: 'admin', bo: 'viewer' });
    assertExists(ada);

    assertEquals([db.restart(), db.restart()], [true, true]);
    await until(() => db.status === 'live' && members.size === 2 && members.has('cy'), 'resumed');
    await until(() => steady.collections.members.has('cy'), 'steady client');
    await until(() => !steady.collections.members.has('ada'), 'steady client delete');
    assertEquals(rows(db), { bo: 'editor', cy: 'viewer' });
    assertEquals(rows(db), rows(steady));
    assertEquals(applied.sort(), ['delete ada', 'insert cy', 'update bo']);
    assert(db.collections.members === members);

    const resumed = gateway.reads.slice(consumed);
    assert(resumed.every(({ offset }) => offset !== '-1'));
    assertEquals(resumed.filter(({ live }) => live === null).length, 1);
    assertEquals(statuses, ['connecting', 'live', 'retrying', 'failed', 'connecting', 'live']);
    assert(calls.length > gateway.reads.length, 'Failed connections also used the option.');

    await append(schema.members.insert({
      value: { id: 'di', role: 'viewer' },
    }));
    await until(() => members.has('di') && steady.collections.members.has('di'), 'later event');
    assertEquals(rows(db), rows(steady));
    subscription.unsubscribe();
    db.stop?.();
    assertEquals(db.restart(), false);
    assertEquals(statuses.at(-1), 'stopped');
  });
});

test('restart continues after the reader signed in again', async () => {
  await withStreams(async ({ gateway, append, open }) => {
    const without = open({});
    assertExists(without.preload);
    await assertRejects(without.preload);
    assertEquals(without.status, 'failed');
    assertEquals(gateway.reads.map(({ status }) => status), [401]);

    gateway.session = 'expired';
    const db = open({ fetch: withCookie() });
    assertExists(db.preload);
    assertExists(db.restart);
    await assertRejects(db.preload);
    await assertRejects(db.preload);
    assertEquals(gateway.reads.length, 2);

    gateway.session = COOKIE;
    await append(schema.members.insert({
      value: { id: 'ada', role: 'admin' },
    }));
    assert(db.restart());
    await db.preload();
    assertEquals(rows(db), { ada: 'admin' });
  });
});

test('restart does not continue in a stream that replaced the consumed one', async () => {
  await withStreams(async ({ append, recreate, open }) => {
    const db = open({
      fetch: withCookie(),
      // Long enough for the time between the deletion and the new stream.
      reconnect: { maxRetries: 200, initialDelayMs: 5, maxDelayMs: 10 },
    });
    for (const id of ['ada', 'bo', 'cy']) {
      await append(schema.members.insert({ value: { id, role: 'viewer' } }));
    }
    await db.preload?.();
    await recreate();
    await append(schema.members.insert({ value: { id: 'new', role: 'admin' } }));
    await until(() => db.status === 'failed', 'failed');
    assertExists(db.restart);
    assertEquals(db.restart(), false);
    assertEquals(rows(db), { ada: 'viewer', bo: 'viewer', cy: 'viewer' });
  });
});

test('a redirect fails the default reader once and sends nothing to its target', async () => {
  let reached = 0;
  let asked = 0;
  const listen = { hostname: '127.0.0.1', port: 0, onListen() {} };
  const target = Deno.serve(listen, () => {
    reached++;
    return new Response('[]');
  });
  const source = Deno.serve(listen, () => {
    asked++;
    return Response.redirect(`http://127.0.0.1:${target.addr.port}/`, 307);
  });
  const db = createNetScriptStreamDB<Members>({
    baseUrl: `http://127.0.0.1:${source.addr.port}`,
    streamPath: '/members',
    schema,
    headers: { 'x-reader-key': 'fixture' },
  });
  try {
    assertExists(db.preload);
    await assertRejects(db.preload, FetchError, 'answered with a redirect');
    assertEquals([db.status, asked, reached], ['failed', 1, 0]);
  } finally {
    db.stop?.();
    await Promise.all([source.shutdown(), target.shutdown()]);
  }
});

test('the hidden redirect response of a browser fails the default reader once', async () => {
  let asked = 0;
  const failures: (NetScriptStreamDBFailure | undefined)[] = [];
  const db = createNetScriptStreamDB<Members>({
    baseUrl: 'https://streams.example.test',
    streamPath: '/members',
    schema,
    headers: {},
    fetch() {
      asked++;
      return Promise.resolve(
        Object.defineProperties(new Response(null), {
          type: { value: 'opaqueredirect' },
          status: { value: 0 },
          ok: { value: false },
        }),
      );
    },
  });
  db.onStatusChange?.((status, failure) => {
    if (status === 'failed') failures.push(failure);
  });
  assertExists(db.preload);
  const error = await assertRejects(db.preload, FetchError, 'answered with a redirect');
  assertEquals([db.status, asked], ['failed', 1]);
  assertEquals(failures, [{ error, restartable: true }]);
  db.stop?.();
});

test('an alternate adapter receives a fetch for catch-up, long poll and SSE reads', async () => {
  for (const live of ['long-poll', 'sse'] as const) {
    await withStreams(async ({ server, append, open }) => {
      const urls: URL[] = [];
      let handle: DurableStream | undefined;
      const db = open({
        baseUrl: server,
        // Native browser fetch rejects any receiver except undefined and the global object.
        fetch: function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
          if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
          urls.push(new URL(String(input)));
          return fetch(input, init);
        },
        createStreamDB(input: NetScriptStreamDBFactoryInput<Members>) {
          assertExists(input.streamOptions.fetch);
          handle = new DurableStream(input.streamOptions);
          return createStreamDB({ state: input.state, live, stream: handle });
        },
      });
      await db.preload?.();
      await append(schema.members.insert({
        value: { id: 'ada', role: 'admin' },
      }));
      await until(() => db.collections.members.has('ada'), `${live} event`);
      const modes = new Set(urls.map((url) => url.searchParams.get('live')));
      assert(modes.has(null), 'catch-up read');
      assert(modes.has(live), `${live} read`);
      // The client sends this request with its fetch as a method of the handle.
      const seen = urls.length;
      assert((await handle!.head()).exists);
      assertEquals(urls.length, seen + 1);
      db.close?.();
    });
  }
});

test('restart is refused after the collections refused a batch', async () => {
  await withStreams(async ({ append, open }) => {
    await append({
      type: 'member',
      key: 'ada',
      value: 'not an object',
      headers: { operation: 'insert' },
    });
    const db = open({ fetch: withCookie() });
    assertExists(db.preload);
    assertExists(db.restart);
    const failures: (NetScriptStreamDBFailure | undefined)[] = [];
    db.onStatusChange?.((status, failure) => {
      if (status === 'failed') failures.push(failure);
    });
    await assertRejects(db.preload, Error, 'object values');
    await until(() => db.status === 'failed', 'failed');
    assertEquals(failures.map((failure) => failure?.restartable), [false]);
    const [failure] = failures;
    assert(failure?.error instanceof Error);
    assertEquals(failure.error.name, 'StreamBatchRefusedError');
    assertEquals(db.restart(), false);
    await assertRejects(db.preload);
    assertEquals(db.status, 'failed');
  });
});
