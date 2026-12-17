import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { createService, type StartedService } from '@netscript/service';
import { createNitroServiceHandler, defineFreshApp } from '@netscript/fresh/server';
import { reservePort } from './_fixtures/browser-runtime.ts';

// Type-check the real builder contract and reject a raw app or a handle without shutdown.
type Accepted<T> = T extends Parameters<typeof createNitroServiceHandler>[0] ? true : false;
const contract: [
  Accepted<StartedService>,
  Accepted<StartedService['app']>,
  Accepted<Omit<StartedService, 'stop'>>,
] = [true, false, false];
void contract;

const rpc = '/api/rpc/v1/orders-rpc';
const rest = '/api/orders';
const fixture = fromFileUrl(new URL('./fixtures/unified-runtime-composition/', import.meta.url));

Deno.test('Nitro preserves the RPC request and remaps only the REST mount with host capabilities', async () => {
  let calls = 0;
  let current: Request | undefined;
  const runtime = { name: 'test' };
  const work = Promise.resolve(42);
  let tracked: Promise<unknown> | undefined;
  const handle = await createService({}, { name: 'orders' }).route('all', '*', async (c) => {
    const request: Request & { runtime?: unknown; waitUntil?(p: Promise<unknown>): void } =
      c.req.raw;
    current = request;
    calls++;
    assert(request.runtime === runtime);
    request.waitUntil?.(work);
    return new Response(request.url + ':' + await request.text());
  }).start();
  const handler = createNitroServiceHandler(handle, { routerName: 'orders-rpc' });
  try {
    for (
      const path of [
        rpc + '/item',
        rest + '/item',
        '/api/orders-old',
        '/api/rpc/v1/orders-rpc2/item',
        '/api/other',
        '/api/orders/rpc/v1/other',
      ]
    ) {
      const controller = new AbortController();
      const req = Object.assign(
        new Request('https://orders.test' + path + '?x=1&x=2', {
          method: 'POST',
          body: 'payload',
          signal: controller.signal,
        }),
        {
          runtime,
          waitUntil(p: Promise<unknown>) {
            assert(this === req);
            tracked = p;
          },
        },
      );
      tracked = undefined;
      const res = await handler({ req });
      if (path !== rpc + '/item' && path !== rest + '/item') {
        assertEquals(res.status, 404, path);
        await res.body?.cancel();
        continue;
      }
      assertEquals(
        await res.text(),
        'https://orders.test' + (path === rest + '/item' ? '/api/item' : path) + '?x=1&x=2:payload',
      );
      assert(current);
      if (path === rpc + '/item') assert(current === req);
      assert(tracked === work);
      controller.abort();
      assert(current.signal.aborted);
    }
    assertEquals(calls, 2);
  } finally {
    await handle.stop();
  }
});

Deno.test('Fresh owns one drain per distinct handle, even across repeated disposal', async () => {
  let stops = 0;
  const handle = await createService({}, { name: 'orders' }).onShutdown(() => {
    stops++;
  }).start();
  try {
    let calls = 0;
    const owned = {
      ...handle,
      stop() {
        calls++;
        return handle.stop();
      },
    };
    const unifiedServices = { orders: { handle: owned, routerName: 'orders-rpc' } };
    assertThrows(
      () =>
        defineFreshApp({
          unifiedServices: { ...unifiedServices, second: { handle, routerName: 'orders-rpc' } },
        }),
      TypeError,
    );
    const app = defineFreshApp({ unifiedServices });
    await Promise.all([app[Symbol.asyncDispose](), app[Symbol.asyncDispose]()]);
    assertEquals(calls, 1);
    assertEquals(stops, 1);
    const res = await handle.app.fetch(new Request('http://localhost/unavailable'));
    assertEquals(res.status, 503);
    await res.body?.cancel();
  } finally {
    await handle.stop();
  }
});

Deno.test('a failed stop still drains siblings and a duplicate mount is rejected before use', async () => {
  const a = await createService({}, { name: 'a' }).start();
  const b = await createService({}, { name: 'b' }).start();
  try {
    const duplicate = { a: { handle: a }, b: { handle: b, routerName: 'a' } };
    assertThrows(
      () => defineFreshApp({ unifiedServices: duplicate }),
      TypeError,
      'Duplicate RPC mount',
    );
    assertThrows(() => createNitroServiceHandler(a, { routerName: '../b' }), TypeError);
    let calls = 0;
    const failure = new Error('stop failed');
    const failing = {
      ...a,
      async stop() {
        calls++;
        await a.stop();
        throw failure;
      },
    };
    const app = defineFreshApp({ unifiedServices: { a: { handle: failing }, b: { handle: b } } });
    for (let i = 0; i < 2; i++) {
      const error = await assertRejects(() => app[Symbol.asyncDispose](), AggregateError);
      assertEquals(error.errors, [failure]);
    }
    assertEquals(calls, 1);
    const res = await b.app.request('/drained');
    assertEquals(res.status, 503);
    await res.body?.cancel();
  } finally {
    await Promise.all([a.stop(), b.stop()]);
  }
});

async function build(root: string, outputDir: string) {
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: join(fixture, '../../..'),
    args: [
      'eval',
      '--frozen',
      '--cached-only',
      `
      import { createBuilder } from 'vite';
      import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
      const [root,outputDir] = Deno.args;
      const builder=await createBuilder({root,configFile:false,plugins:[createNetScriptVitePlugin({
        appRoot:root, outputDir, unifiedRuntime:{serverDir:'server'},
      })]});
      await builder.buildApp();
    `,
      root,
      outputDir,
    ],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(result.code, 0, decoder.decode(result.stdout) + decoder.decode(result.stderr));
}

type Evidence = { event: string; [key: string]: unknown };

async function launch(dir: string, mode: string, options: Record<string, string> = {}) {
  const port = reservePort();
  const log = join(dir, crypto.randomUUID() + '.jsonl');
  await Deno.writeTextFile(log, '');
  const child = new Deno.Command(Deno.execPath(), {
    cwd: join(dir, '.output'),
    args: [
      'run',
      '--frozen',
      '--cached-only',
      '--unstable-no-legacy-abort',
      '-A',
      'server/index.mjs',
    ],
    // srvx suppresses signal handling under CI/TEST. Run the child with
    // production signal behavior even when the test runner itself is in CI.
    env: {
      CI: '',
      TEST: '',
      NITRO_HOST: '127.0.0.1',
      NITRO_PORT: String(port),
      ORDERS_MODE: mode,
      ORDERS_LOG: log,
      ...options,
    },
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const output = child.output();
  let exited = false;
  child.status.then(() => exited = true);
  function events(): Evidence[] {
    const lines = Deno.readTextFileSync(log).trim();
    return lines ? lines.split('\n').map((line) => JSON.parse(line)) : [];
  }
  async function diagnostic() {
    const result = await output;
    const decode = (v: Uint8Array) => new TextDecoder().decode(v).slice(-3000);
    return mode + ' exit ' + result.code + '\n' + decode(result.stdout) + '\n' +
      decode(result.stderr) + '\n' + JSON.stringify(events().slice(-10));
  }
  async function until(predicate: (item: Evidence) => boolean) {
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      if (events().some(predicate)) return;
      if (exited) throw Error(await diagnostic());
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw Error('Missing ' + predicate + ' ' + JSON.stringify(events().slice(-8)));
  }
  async function stop(expectedFailure?: string) {
    if (!exited) child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (!exited) child.kill('SIGKILL');
    }, 8000);
    try {
      const result = await output;
      if (expectedFailure) {
        assertStringIncludes(await diagnostic(), expectedFailure);
      } else assert(result.success, await diagnostic());
      return events();
    } finally {
      clearTimeout(timer);
    }
  }
  return { origin: 'http://127.0.0.1:' + port, pid: child.pid, events, until, stop };
}

type Host = Awaited<ReturnType<typeof launch>>;
const routes = [rpc + '/read', rest + '/item', '/'];
async function request(
  host: Host,
  path: string,
  id: string,
  principal = 'alice',
  signal: AbortSignal = AbortSignal.timeout(10000),
) {
  const headers = new Headers({ 'x-caller': id });
  if (principal) headers.set('authorization', 'Bearer ' + principal);
  const url = new URL(path, host.origin);
  let body: string | undefined;
  if (path === '/') url.searchParams.set('id', id);
  else {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(path.startsWith(rpc) ? { json: { id } } : { id });
  }
  const response = await fetch(url, { headers, method: body ? 'POST' : 'GET', body, signal });
  const text = await response.text();
  return { status: response.status, text };
}

function lifecycle(events: Evidence[]) {
  return events.filter((e) =>
    ['snapshot', 'starting', 'started', 'registered', 'unregister', 'composed', 'stopped'].includes(
      e.event,
    )
  );
}
const snapshot = { event: 'snapshot', probe: 'caller', root: null };
const running = [
  { event: 'starting', caller: null },
  { event: 'started' },
  { event: 'registered', same: true },
  { event: 'composed', unified: true, serviceOnly: false },
];
const released = [{ event: 'unregister', removed: true }, { event: 'stopped', reason: 'manual' }];

async function startup(dir: string) {
  // No request (including a readiness probe) may trigger root snapshot capture.
  for (const delayed of [false, true]) {
    const idle = await launch(dir, 'unified', { START_DELAY_MS: delayed ? '350' : '0' });
    try {
      await idle.until((e) => e.event === (delayed ? 'starting' : 'composed'));
      if (delayed) assert(!idle.events().some((e) => e.event === 'started'));
    } finally {
      const events = await idle.stop();
      assertEquals(lifecycle(events), [snapshot, ...running, ...released]);
      assert(!events.some((e) => e.event === 'entered'));
    }
  }

  for (const failure of ['builder', 'registered']) {
    const host = await launch(dir, 'unified', { FAIL_START: failure });
    try {
      await host.until((e) => e.event === 'stopped');
    } finally {
      const events = await host.stop(
        failure === 'builder' ? 'intentional builder failure' : 'intentional composition failure',
      );
      assertEquals(
        lifecycle(events),
        failure === 'builder'
          ? [snapshot, running[0], { event: 'stopped', reason: 'startup-failure' }]
          : [snapshot, ...running.slice(0, 3), ...released],
      );
    }
  }
}

async function parity(web: Host, api: Host) {
  const split = web !== api;
  for (const [index, path] of routes.entries()) {
    const ssr = path === '/';
    const host = ssr ? web : api;
    const target = path === rest + '/item' ? '/api/item' : rpc + '/read';
    for (const [principal, status] of [['', 401], ['denied', 403]] as const) {
      const result = await request(host, path, 'unauthorized', principal);
      assertEquals(result.status, status, path + ' ' + result.text);
    }
    const pair = 'pair-' + index + '-';
    const owners = ['alice', 'bob'];
    const results = await Promise.all(
      owners.map((owner, i) => request(host, path, pair + i, owner)),
    );
    for (const [i, result] of results.entries()) {
      const id = pair + i;
      const owner = owners[i];
      assertEquals(result.status, 200, result.text);
      if (ssr) {
        assertStringIncludes(result.text, '<!DOCTYPE html>');
        assertStringIncludes(result.text, 'data-worker="' + api.pid + '"');
        assertStringIncludes(result.text, 'data-path="' + target + '"');
        assertStringIncludes(result.text, '<h1>' + owner + ' / ' + id + '</h1>');
        await web.until((e) => e.event === 'caller' && e.id === id);
        assertEquals(web.events().filter((e) => e.event === 'caller' && e.id === id), [{
          event: 'caller',
          id,
          ambient: id,
        }]);
      } else {
        const body = JSON.parse(result.text);
        assertEquals(index === 0 ? body.json : body, {
          id,
          owner,
          path: target,
          ambient: null,
          pid: api.pid,
        });
      }
      const events = api.events();
      assertEquals(events.filter((e) => e.event === 'completed' && e.id === id), [{
        event: 'completed',
        id,
        owner,
        ambient: null,
      }]);
      const entry = events.find((e) => e.event === 'entered' && e.id === id)!;
      if (!ssr || split) {
        assertEquals(entry.runtime, 'deno');
        await api.until((e) => e.event === 'waitUntil' && e.id === id);
      } else assertEquals(entry.runtime, undefined);
      if (ssr) {
        const [, trace, parent] = String(entry.traceparent).split('-');
        assert(trace && parent);
        await api.until((e) =>
          e.event === 'span' && e.kind === 1 && e.trace === trace && e.parent === parent
        );
        // oRPC inserts internal spans (e.g. send_request) between Fresh and the SDK.
        const spans = web.events().filter((e) => e.event === 'span' && e.trace === trace);
        const byId = new Map(spans.map((span) => [span.id, span]));
        let span = byId.get(parent);
        assertEquals(span?.name, 'rpc.client');
        assertEquals(span?.kind, 2);
        while (span && span.name !== 'fresh.request') {
          byId.delete(span.id);
          span = byId.get(span.parent);
        }
        assertEquals(span?.name, 'fresh.request');
        assertEquals(span?.kind, 1);
      }
    }
    const id = 'hold-' + index;
    const c = new AbortController();
    const pending = assertRejects(() => request(host, path, id, 'alice', c.signal), DOMException);
    try {
      await api.until((e) => e.event === 'entered' && e.id === id);
    } finally {
      c.abort();
      assertEquals((await pending).name, 'AbortError');
    }
    await api.until((e) => e.event === 'cancelled' && e.id === id);
    assert(!api.events().some((e) => e.event === 'completed' && e.id === id));
  }
  for (
    const path of [
      rpc + '-old/read',
      rest + '-old/item',
      '/api/item',
      rest + '/rpc/v1/orders-rpc/read',
    ]
  ) {
    assertEquals((await request(api, path, 'unmounted')).status, 404, path);
  }
  assert(
    !api.events().some((e) =>
      e.event === 'entered' && (e.id === 'unauthorized' || e.id === 'unmounted')
    ),
  );
  if (split) {
    for (const path of routes.slice(0, 2)) {
      assertEquals((await request(web, path, 'absent')).status, 404);
    }
    assert(!web.events().some((e) => e.event === 'entered'));
  }
}

async function transports(dir: string) {
  const unified = await launch(dir, 'unified', { START_DELAY_MS: '200' });
  try {
    await unified.until((e) => e.event === 'starting');
    await parity(unified, unified);
  } finally {
    assertEquals(lifecycle(await unified.stop()), [snapshot, ...running, ...released]);
  }

  // Run the identical .output twice. Only the API process starts a handle,
  // and the default web process has no local registration to fall back to.
  const api = await launch(dir, 'service');
  try {
    await api.until((e) => e.event === 'composed');
    const web = await launch(dir, '', { services__orders__http__0: api.origin });
    try {
      assert(web.pid !== api.pid);
      await web.until((e) => e.event === 'composed');
      await parity(web, api);
    } finally {
      assertEquals(lifecycle(await web.stop()), [{
        event: 'composed',
        unified: false,
        serviceOnly: false,
      }]);
    }
  } finally {
    assertEquals(lifecycle(await api.stop()), [running[0], running[1], {
      event: 'composed',
      unified: false,
      serviceOnly: true,
    }, released[1]]);
  }
}

Deno.test('one compiled orders router and SSR route work over unified and split transports', async () => {
  const dir = await Deno.makeTempDir();
  // A nested deno.json owns the fixture commands, but Deno info treats it as
  // an independent workspace. Stage these exact application inputs under the
  // Fresh member to use the same frozen dependency graph as the compiler.
  const root = await Deno.makeTempDir({ dir: join(fixture, '..'), prefix: '.orders-' });
  try {
    await Deno.mkdir(join(root, 'routes'));
    for (const file of ['main.ts', 'utils.ts', 'orders.ts', 'routes/index.tsx']) {
      await Deno.copyFile(join(fixture, file), join(root, file));
    }
    await build(root, join(dir, '.output'));
    assert((await Deno.stat(join(dir, '.output/server/index.mjs'))).isFile);
    await startup(dir);
    await transports(dir);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(dir, { recursive: true });
  }
});
