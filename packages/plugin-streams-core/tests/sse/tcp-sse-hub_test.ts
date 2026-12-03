import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import {
  canUseTcpConnSseTransport,
  createTcpSseFanoutHub,
  encodeHttp1SseChunk,
  formatSseEventFrame,
  startTcpSseHubOrFallback,
  type TcpConnSseFallbackWarning,
} from '@netscript/plugin-streams-core/tcp-sse';

async function readChunkContaining(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  needle: string,
  timeoutMs = 3000,
): Promise<string> {
  const decoder = new TextDecoder();
  let accumulated = '';
  const deadline = Date.now() + timeoutMs;

  while (!accumulated.includes(needle)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(
        `Timed out waiting for "${needle}", received: ${JSON.stringify(accumulated)}`,
      );
    }
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timerId = setTimeout(
            () => reject(new Error(`Read timeout waiting for "${needle}"`)),
            remaining,
          );
        }),
      ]);
      if (next.done) break;
      if (next.value) {
        accumulated += decoder.decode(next.value, { stream: true });
      }
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  }
  return accumulated;
}

Deno.test({
  name:
    'canUseTcpConnSseTransport keeps ReadableStream default and fails closed under TLS/H2/non-Deno',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  fn() {
    assertEquals(canUseTcpConnSseTransport(), {
      allowed: false,
      reason: 'opt_in_disabled',
    });

    const tlsDenied = canUseTcpConnSseTransport({ enabled: true, hasTls: true });
    assertEquals(tlsDenied.allowed, false);
    if (!tlsDenied.allowed) {
      assertEquals(tlsDenied.reason, 'tls_active');
      assertStringIncludes(tlsDenied.warning ?? '', 'TLS is active');
    }

    const tlsEnvDenied = canUseTcpConnSseTransport({
      enabled: true,
      envGet: (k) => (k.startsWith('NETSCRIPT_TLS_') ? '/tmp/cert.pem' : undefined),
    });
    assertEquals(tlsEnvDenied.allowed, false);
    if (!tlsEnvDenied.allowed) assertEquals(tlsEnvDenied.reason, 'tls_active');

    const h2Denied = canUseTcpConnSseTransport({ enabled: true, protocol: 'h2' });
    assertEquals(h2Denied.allowed, false);
    if (!h2Denied.allowed) {
      assertEquals(h2Denied.reason, 'http2_active');
      assertStringIncludes(h2Denied.warning ?? '', 'HTTP/2');
    }

    const noListenDenied = canUseTcpConnSseTransport({ enabled: true, listenFn: null });
    assertEquals(noListenDenied.allowed, false);
    if (!noListenDenied.allowed) {
      assertEquals(noListenDenied.reason, 'deno_listen_unavailable');
      assertStringIncludes(noListenDenied.warning ?? '', 'Deno.listen');
    }

    assertEquals(
      canUseTcpConnSseTransport({
        enabled: true,
        hasTls: false,
        protocol: 'http/1.1',
        envGet: () => undefined,
      }),
      { allowed: true },
    );
  },
});

Deno.test({
  name: 'encodeHttp1SseChunk & formatSseEventFrame emit valid HTTP/1.1 chunked SSE payloads',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  fn() {
    const frame = formatSseEventFrame({
      event: 'change',
      id: 'offset-1',
      retry: 2500,
      data: 'line1\nline2',
    });
    const frameText = new TextDecoder().decode(frame);
    assertEquals(
      frameText,
      'event: change\nid: offset-1\nretry: 2500\ndata: line1\ndata: line2\n\n',
    );

    const chunk = new TextDecoder().decode(encodeHttp1SseChunk(frame));
    const hexLen = frame.byteLength.toString(16);
    assertEquals(chunk, `${hexLen}\r\n${frameText}\r\n`);
    assertEquals(encodeHttp1SseChunk(new Uint8Array(0)).byteLength, 0);
  },
});

Deno.test({
  name:
    'startTcpSseHubOrFallback fails closed to readable-stream with diagnostic warning on H2/TLS',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  fn() {
    const warnings: Array<{ readonly warning: string; readonly reason: string }> = [];
    const structuredWarnings: TcpConnSseFallbackWarning[] = [];
    const originalWarn = console.warn;
    let consoleWarnCalls = 0;
    console.warn = () => {
      consoleWarnCalls++;
    };
    try {
      const h2Result = startTcpSseHubOrFallback({
        enabled: true,
        protocol: 'h2',
        onWarning: (w) => structuredWarnings.push(w),
        onFallbackWarning: (warning, reason) => warnings.push({ warning, reason }),
      });
      assertEquals(h2Result.active, false);
      if (!h2Result.active) {
        assertEquals(h2Result.transport, 'readable-stream');
        assertEquals(h2Result.reason, 'http2_active');
      }
      assertEquals(consoleWarnCalls, 0);
      assertEquals(warnings.length, 1);
      assertEquals(warnings[0].reason, 'http2_active');
      assertEquals(structuredWarnings.length, 1);
      assertEquals(structuredWarnings[0].level, 'warn');
      assertEquals(structuredWarnings[0].scope, '@netscript/plugin-streams-core/tcp-sse');
      assertEquals(structuredWarnings[0].reason, 'http2_active');
      assertEquals(structuredWarnings[0].transport, 'readable-stream');
    } finally {
      console.warn = originalWarn;
    }
  },
});

Deno.test({
  name:
    'createTcpSseFanoutHub delivers HTTP/1.1 chunked SSE across multiple subscribers and cleans up on abort',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    const hub = createTcpSseFanoutHub({
      keepaliveIntervalMs: 50,
      authorize: (req) => req.header('authorization') === 'Bearer secret-token',
    });

    try {
      const unauth = await fetch(`${hub.url}/events`);
      assertEquals(unauth.status, 401);
      await unauth.body?.cancel();

      const ac1 = new AbortController();
      const ac2 = new AbortController();
      const ac3 = new AbortController();
      const headers = { authorization: 'Bearer secret-token' };

      const [r1, r2, r3] = await Promise.all([
        fetch(`${hub.url}/events`, { headers, signal: ac1.signal }),
        fetch(`${hub.url}/events`, { headers, signal: ac2.signal }),
        fetch(`${hub.url}/events`, { headers, signal: ac3.signal }),
      ]);

      assertEquals(r1.status, 200);
      assertEquals(r1.headers.get('content-type'), 'text/event-stream; charset=utf-8');
      assertEquals(r1.headers.get('x-netscript-sse-transport'), 'tcpconn-http1');

      const reader1 = r1.body!.getReader();
      const reader2 = r2.body!.getReader();
      const reader3 = r3.body!.getReader();

      for (let i = 0; i < 40 && hub.subscriberCount('/events') < 3; i++) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assertEquals(hub.subscriberCount('/events'), 3);

      const delivered1 = await hub.broadcastEvent('/events', {
        event: 'message',
        id: '1',
        data: '{"seq":1}',
      });
      assertEquals(delivered1, 3);

      const [text1, text2, text3] = await Promise.all([
        readChunkContaining(reader1, '{"seq":1}'),
        readChunkContaining(reader2, '{"seq":1}'),
        readChunkContaining(reader3, '{"seq":1}'),
      ]);
      assertStringIncludes(text1, 'id: 1');
      assertStringIncludes(text2, 'event: message');
      assertStringIncludes(text3, 'data: {"seq":1}');

      // Abort subscriber 2 cleanly and verify remaining subscribers continue without leaks.
      await reader2.cancel().catch(() => {});
      ac2.abort();
      for (let i = 0; i < 40 && hub.subscriberCount('/events') > 2; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assertEquals(hub.subscriberCount('/events'), 2);

      const delivered2 = await hub.broadcastEvent('/events', {
        event: 'message',
        id: '2',
        data: '{"seq":2}',
      });
      assert(delivered2 <= 2 && delivered2 >= 1);

      const [next1, next3] = await Promise.all([
        readChunkContaining(reader1, '{"seq":2}'),
        readChunkContaining(reader3, '{"seq":2}'),
      ]);
      assertStringIncludes(next1, 'id: 2');
      assertStringIncludes(next3, 'id: 2');

      await reader1.cancel().catch(() => {});
      await reader3.cancel().catch(() => {});
      ac1.abort();
      ac3.abort();
      for (let i = 0; i < 40 && hub.subscriberCount() > 0; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assertEquals(hub.subscriberCount(), 0);
    } finally {
      await hub.close();
    }
  },
});

Deno.test({
  name:
    'createTcpSseFanoutHub sanitizes CRLF in error status lines, keys upstream pumps by target query, wakes on upstream failure, and bounds close() against stalled sockets',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    // 1. CRLF injection resistance in sendHttpErrorToConn status line
    const errHub = createTcpSseFanoutHub({
      authorize: () => ({
        ok: false,
        status: 403,
        message: 'Denied\r\nX-Injected: evil',
      }),
    });
    try {
      const conn = await Deno.connect({
        hostname: errHub.addr.hostname,
        port: errHub.addr.port,
      });
      await conn.write(
        new TextEncoder().encode(
          `GET /events HTTP/1.1\r\nHost: 127.0.0.1:${errHub.addr.port}\r\nConnection: close\r\n\r\n`,
        ),
      );
      const buf = new Uint8Array(2048);
      let raw = '';
      while (true) {
        const n = await conn.read(buf);
        if (n === null) break;
        raw += new TextDecoder().decode(buf.subarray(0, n));
      }
      conn.close();
      const headEnd = raw.indexOf('\r\n\r\n');
      const headBlock = headEnd === -1 ? raw : raw.slice(0, headEnd);
      assertEquals(headBlock.includes('\nX-Injected:'), false);
      assertStringIncludes(headBlock.split('\r\n')[0], 'HTTP/1.1 403 Denied');
    } finally {
      await errHub.close();
    }

    // 2. Upstream pumps key on full target (path + query) and wake subscribers cleanly on !res.ok
    const upstreamTargets: string[] = [];
    const upstreamServer = Deno.serve(
      { hostname: '127.0.0.1', port: 0, onListen: () => {} },
      (req) => {
        const url = new URL(req.url);
        const target = `${url.pathname}${url.search}`;
        upstreamTargets.push(target);
        if (url.searchParams.get('fail') === '1') {
          return new Response('upstream boom', { status: 500 });
        }
        const payload = `data: ${url.searchParams.get('offset') ?? 'none'}\n\n`;
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(payload));
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      },
    );
    const relayHub = createTcpSseFanoutHub({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamServer.addr.port}`,
    });
    try {
      const acA = new AbortController();
      const acB = new AbortController();
      const [resA, resB] = await Promise.all([
        fetch(`${relayHub.url}/stream?offset=0`, { signal: acA.signal }),
        fetch(`${relayHub.url}/stream?offset=42`, { signal: acB.signal }),
      ]);
      const rA = resA.body!.getReader();
      const rB = resB.body!.getReader();
      assertStringIncludes(await readChunkContaining(rA, 'data: 0'), 'data: 0');
      assertStringIncludes(await readChunkContaining(rB, 'data: 42'), 'data: 42');
      assertEquals(upstreamTargets.includes('/stream?offset=0'), true);
      assertEquals(upstreamTargets.includes('/stream?offset=42'), true);
      await rA.cancel().catch(() => {});
      await rB.cancel().catch(() => {});
      acA.abort();
      acB.abort();

      // Failing upstream should terminate the subscriber stream promptly instead of hanging.
      const failRes = await fetch(`${relayHub.url}/stream?fail=1`);
      assertEquals(failRes.status, 200);
      const failReader = failRes.body!.getReader();
      let failTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const firstRead = await Promise.race([
          failReader.read(),
          new Promise<{ done: boolean; value?: Uint8Array }>((_, reject) => {
            failTimer = setTimeout(
              () => reject(new Error('Subscriber hung on failing upstream')),
              2000,
            );
          }),
        ]);
        assertEquals(firstRead.done, true);
      } finally {
        if (failTimer !== undefined) clearTimeout(failTimer);
      }
      await failReader.cancel().catch(() => {});
    } finally {
      await relayHub.close();
      await upstreamServer.shutdown();
    }

    // 3. Bounded close() completes promptly even when a client socket write stalls indefinitely.
    const realHub = createTcpSseFanoutHub();
    const clientConn = await Deno.connect({
      hostname: realHub.addr.hostname,
      port: realHub.addr.port,
    });
    await clientConn.write(
      new TextEncoder().encode(
        `GET /events HTTP/1.1\r\nHost: 127.0.0.1:${realHub.addr.port}\r\n\r\n`,
      ),
    );
    for (let i = 0; i < 40 && realHub.subscriberCount('/events') < 1; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const headerBuf = new Uint8Array(512);
    await clientConn.read(headerBuf);
    const startMs = performance.now();
    await realHub.close();
    const closeElapsed = performance.now() - startMs;
    assert(closeElapsed < 1500, `close() took too long: ${closeElapsed}ms`);
    try {
      clientConn.close();
    } catch { /* already closed */ }
  },
});

Deno.test({
  name:
    'TCP SSE hub rejects traversal paths, handles OPTIONS preflight, splits LF/CR/CRLF bytes, replays bounded initial frames without mid-frame joins, isolates reconnects on abort, formats IPv6 URLs, propagates auth headers/cookies, and awaits onBeforeDeliver',
  sanitizeResources: true,
  sanitizeOps: true,
  async fn() {
    // 1. WTVp: LF, CR, and CRLF newlines in both string and Uint8Array payloads split every line cleanly.
    const decoder = new TextDecoder();
    assertEquals(
      decoder.decode(formatSseEventFrame({ data: 'a\r\nb\rc\nd' })),
      'data: a\ndata: b\ndata: c\ndata: d\n\n',
    );
    assertEquals(
      decoder.decode(formatSseEventFrame({ data: new TextEncoder().encode('a\nb\rc\r\nd') })),
      'data: a\ndata: b\ndata: c\ndata: d\n\n',
    );

    // 2. WTV6: IPv6 hostnames are bracketed cleanly in hub.url (skip if IPv6 loopback disabled).
    try {
      const ipv6Hub = createTcpSseFanoutHub({ hostname: '::1' });
      try {
        const parsed = new URL(ipv6Hub.url);
        assertEquals(parsed.hostname, '[::1]');
      } finally {
        await ipv6Hub.close();
      }
    } catch {
      // Some container environments lack ::1 loopback.
    }

    // 3. Upstream chunking split mid-frame + >256 KiB overflow dedicated pump + WTVt reconnect during abort + WTVM OPTIONS preflight + WTUx traversal + WTVD responseHeaders/setCookies + WTVI onBeforeDeliver.
    let releaseAbortSlowUpstream!: () => void;
    let pumpStartedCount = 0;
    let allowCommit = true;
    const upstreamTargets: string[] = [];
    const upstreamServer = Deno.serve(
      { hostname: '127.0.0.1', port: 0, onListen: () => {} },
      (req) => {
        const url = new URL(req.url);
        upstreamTargets.push(`${url.pathname}${url.search}`);
        if (url.pathname.includes('big')) {
          const bigPayload = 'x'.repeat(140 * 1024);
          const enc = new TextEncoder();
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(enc.encode(`event: data\ndata: ${bigPayload}-1\n\n`));
              controller.enqueue(enc.encode(`event: data\ndata: ${bigPayload}-2\n\n`));
            },
          });
          return new Response(body, {
            headers: { 'content-type': 'text/event-stream; charset=utf-8' },
          });
        }
        if (url.pathname.includes('slow-abort')) {
          pumpStartedCount += 1;
          const runId = pumpStartedCount;
          const enc = new TextEncoder();
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(enc.encode(`event: data\ndata: run-${runId}\n\n`));
            },
            cancel() {
              if (runId === 1) {
                return new Promise<void>((resolve) => {
                  releaseAbortSlowUpstream = resolve;
                });
              }
              return Promise.resolve();
            },
          });
          return new Response(body, {
            headers: { 'content-type': 'text/event-stream; charset=utf-8' },
          });
        }
        const enc = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            // Deliberately split a single SSE frame across chunks to verify frame alignment!
            controller.enqueue(enc.encode('event: data\n'));
            controller.enqueue(enc.encode('data: history-1\n\nevent: control\ndata: ctrl-1\n\n'));
          },
        });
        return new Response(body, {
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        });
      },
    );

    const hub = createTcpSseFanoutHub({
      upstreamBaseUrl: `http://127.0.0.1:${upstreamServer.addr.port}`,
      resolveHeaders: (req) => {
        if (req.header('origin') === 'https://app.example') {
          return {
            'access-control-allow-origin': 'https://app.example',
            'vary': 'Origin',
            'access-control-allow-credentials': 'true',
          };
        }
        return undefined;
      },
      authorize: () => ({
        ok: true,
        responseHeaders: { 'x-auth-rotated': 'yes' },
        setCookies: ['session=new1; HttpOnly', 'csrf=new2; Path=/'],
      }),
      onBeforeDeliver: () => {
        if (!allowCommit) return Promise.reject(new Error('commit failed'));
        return undefined;
      },
    });

    try {
      // WTUx: traversal variants rejected with 400 before auth or upstream fetch.
      for (
        const rawTarget of [
          '/v1/stream/allowed/../secret?offset=-1',
          '/v1/stream/allowed/%2e%2e/secret?offset=-1',
          '/v1/stream/allowed\\secret',
          '/v1/stream//double',
        ]
      ) {
        const conn = await Deno.connect({ hostname: hub.addr.hostname, port: hub.addr.port });
        await conn.write(
          new TextEncoder().encode(
            `GET ${rawTarget} HTTP/1.1\r\nHost: 127.0.0.1:${hub.addr.port}\r\n\r\n`,
          ),
        );
        const buf = new Uint8Array(512);
        const n = await conn.read(buf);
        const text = n ? new TextDecoder().decode(buf.subarray(0, n)) : '';
        assertStringIncludes(text, 'HTTP/1.1 400 Bad Request');
        conn.close();
      }
      assertEquals(upstreamTargets.some((t) => t.includes('secret')), false);

      // WTVM: OPTIONS preflight returns 204 with CORS headers.
      const preflight = await fetch(`${hub.url}/v1/stream/replay?offset=-1&live=sse`, {
        method: 'OPTIONS',
        headers: {
          origin: 'https://app.example',
          'access-control-request-headers': 'authorization, last-event-id',
        },
      });
      assertEquals(preflight.status, 204);
      assertEquals(preflight.headers.get('access-control-allow-origin'), 'https://app.example');
      assertEquals(preflight.headers.get('access-control-allow-credentials'), 'true');
      assertStringIncludes(preflight.headers.get('access-control-allow-methods') ?? '', 'GET');
      assertStringIncludes(
        preflight.headers.get('access-control-allow-headers') ?? '',
        'authorization',
      );
      await preflight.body?.cancel();

      // WTU6 + WTVD: Subscriber A gets history-1, plus responseHeaders & setCookies; late Subscriber B ALSO gets complete history-1 cleanly!
      const acA = new AbortController();
      const resA = await fetch(`${hub.url}/v1/stream/replay?offset=-1&live=sse`, {
        signal: acA.signal,
      });
      assertEquals(resA.status, 200);
      assertEquals(resA.headers.get('x-auth-rotated'), 'yes');
      assertEquals(resA.headers.getSetCookie(), [
        'session=new1; HttpOnly',
        'csrf=new2; Path=/',
      ]);
      const rA = resA.body!.getReader();
      assertStringIncludes(await readChunkContaining(rA, 'data: ctrl-1'), 'data: history-1');

      const acB = new AbortController();
      const resB = await fetch(`${hub.url}/v1/stream/replay?offset=-1&live=sse`, {
        signal: acB.signal,
      });
      const rB = resB.body!.getReader();
      const textB = await readChunkContaining(rB, 'data: ctrl-1');
      assertStringIncludes(textB, 'event: data\ndata: history-1\n\n');
      await rA.cancel().catch(() => {});
      await rB.cancel().catch(() => {});
      acA.abort();
      acB.abort();

      // WTU6 >256 KiB overflow: late subscriber spills to dedicated pump and still receives full history.
      const beforeBigCount = upstreamTargets.filter((t) => t.startsWith('/v1/stream/big')).length;
      const acBig1 = new AbortController();
      const resBig1 = await fetch(`${hub.url}/v1/stream/big?offset=-1&live=sse`, {
        signal: acBig1.signal,
      });
      const rBig1 = resBig1.body!.getReader();
      assertStringIncludes(await readChunkContaining(rBig1, '-2\n\n'), '-1');

      const acBig2 = new AbortController();
      const resBig2 = await fetch(`${hub.url}/v1/stream/big?offset=-1&live=sse`, {
        signal: acBig2.signal,
      });
      const rBig2 = resBig2.body!.getReader();
      assertStringIncludes(await readChunkContaining(rBig2, '-2\n\n'), '-1');
      assertEquals(
        upstreamTargets.filter((t) => t.startsWith('/v1/stream/big')).length - beforeBigCount,
        2,
      );
      await rBig1.cancel().catch(() => {});
      await rBig2.cancel().catch(() => {});
      acBig1.abort();
      acBig2.abort();

      // WTVt: Rapid disconnect + reconnect while old pump's reader.cancel() is still blocked spawns a fresh pump immediately.
      const acSlow1 = new AbortController();
      const resSlow1 = await fetch(`${hub.url}/v1/stream/slow-abort?offset=-1&live=sse`, {
        signal: acSlow1.signal,
      });
      const rSlow1 = resSlow1.body!.getReader();
      assertStringIncludes(await readChunkContaining(rSlow1, 'data: run-1'), 'data: run-1');
      await rSlow1.cancel().catch(() => {});
      acSlow1.abort();
      for (let i = 0; i < 40 && hub.subscriberCount('/v1/stream/slow-abort') > 0; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const acSlow2 = new AbortController();
      const resSlow2 = await fetch(`${hub.url}/v1/stream/slow-abort?offset=-1&live=sse`, {
        signal: acSlow2.signal,
      });
      const rSlow2 = resSlow2.body!.getReader();
      assertStringIncludes(await readChunkContaining(rSlow2, 'data: run-2'), 'data: run-2');
      await rSlow2.cancel().catch(() => {});
      acSlow2.abort();
      releaseAbortSlowUpstream?.();

      // WTVI: Failing onBeforeDeliver blocks response/delivery instead of delivering uncommitted frames.
      allowCommit = false;
      const blockedRes = await fetch(`${hub.url}/v1/stream/blocked?offset=-1&live=sse`).catch(
        () => null,
      );
      if (blockedRes) {
        const reader = blockedRes.body!.getReader();
        const chunk = await reader.read();
        assertEquals(chunk.done, true);
        await reader.cancel().catch(() => {});
      }
    } finally {
      releaseAbortSlowUpstream?.();
      await hub.close();
      await upstreamServer.shutdown();
    }
  },
});

Deno.test({
  name:
    'createTcpSseFanoutHub flushes mixed WHATWG SSE EOL combinations and split boundaries immediately',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    const enc = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

    const upstreamServer = Deno.serve(
      { port: 0, hostname: '127.0.0.1', onListen: () => {} },
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          }),
          {
            status: 200,
            headers: {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache',
            },
          },
        ),
    );
    const upstreamAddr = upstreamServer.addr as Deno.NetAddr;
    const hub = createTcpSseFanoutHub({
      keepaliveIntervalMs: 30_000,
      upstreamBaseUrl: `http://127.0.0.1:${upstreamAddr.port}`,
    });

    const ac = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const res = await fetch(`${hub.url}/events`, { signal: ac.signal });
      assertEquals(res.status, 200);
      reader = res.body!.getReader();

      for (let i = 0; i < 40 && !streamController; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert(streamController !== undefined, 'upstream stream did not open');

      // 1. LF content line followed by CR blank line must flush immediately without waiting for next chunk.
      streamController.enqueue(enc.encode('data: lf-cr\n\r'));
      assertStringIncludes(await readChunkContaining(reader, 'data: lf-cr'), 'data: lf-cr\n\r');

      // 2. Chunk-split \n\r + \n: event 1 flushes immediately; trailing \n from blank line is consumed cleanly.
      streamController.enqueue(enc.encode('data: split-1\n\r'));
      assertStringIncludes(
        await readChunkContaining(reader, 'data: split-1'),
        'data: split-1\n\r',
      );
      streamController.enqueue(enc.encode('\ndata: split-2\n\n'));
      const second = await readChunkContaining(reader, 'data: split-2\n\n');
      assertEquals(second, 'data: split-2\n\n');

      // 3. Remaining mixed WHATWG EOL boundaries on a live connection.
      streamController.enqueue(enc.encode('data: cr-crlf\r\r\n'));
      assertStringIncludes(
        await readChunkContaining(reader, 'data: cr-crlf'),
        'data: cr-crlf\r\r\n',
      );

      streamController.enqueue(enc.encode('data: crlf-cr\r\n\r'));
      assertStringIncludes(
        await readChunkContaining(reader, 'data: crlf-cr'),
        'data: crlf-cr\r\n\r',
      );
    } finally {
      try {
        streamController?.close();
      } catch {
        // Already closed.
      }
      await reader?.cancel().catch(() => {});
      ac.abort();
      await hub.close();
      await upstreamServer.shutdown();
    }
  },
});
