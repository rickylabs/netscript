import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import {
  canUseTcpConnSseTransport,
  createTcpSseFanoutHub,
  encodeHttp1SseChunk,
  formatSseEventFrame,
  startTcpSseHubOrFallback,
  type TcpConnSseFallbackWarning,
} from '@netscript/plugin-streams-core/sse';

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
      assertEquals(structuredWarnings[0].scope, '@netscript/plugin-streams-core/sse');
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
