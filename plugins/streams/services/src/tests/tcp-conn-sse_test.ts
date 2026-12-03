import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { startStreamsService } from '../../mod.ts';

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  needle: string,
  timeoutMs = 5000,
): Promise<string> {
  const decoder = new TextDecoder();
  let buf = '';
  const deadline = Date.now() + timeoutMs;

  while (!buf.includes(needle)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(`Timed out waiting for "${needle}", got: ${JSON.stringify(buf)}`);
    }
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      const next = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timerId = setTimeout(
            () => reject(new Error(`Timeout waiting for "${needle}"`)),
            remaining,
          );
        }),
      ]);
      if (next.done) break;
      if (next.value) buf += decoder.decode(next.value, { stream: true });
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  }
  return buf;
}

Deno.test({
  name: 'streams service preserves HTTP/2-safe ReadableStream SSE default when tcpConnSse is unset',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    const running = await startStreamsService({
      auth: { public: true, reason: 'Verify default ReadableStream SSE transport' },
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
    });

    try {
      const base = `http://127.0.0.1:${running.addr.port}`;
      const putRes = await fetch(`${base}/v1/stream/default-sse`, {
        method: 'PUT',
        headers: { 'content-type': 'text/plain' },
        body: 'initial\n',
      });
      assertEquals(putRes.ok, true);
      await putRes.body?.cancel();

      const ac = new AbortController();
      const sseRes = await fetch(`${base}/v1/stream/default-sse?offset=-1&live=sse`, {
        signal: ac.signal,
      });
      assertEquals(sseRes.status, 200);
      assertEquals(sseRes.headers.get('x-netscript-sse-transport'), null);
      assertEquals(sseRes.headers.get('x-netscript-tcpsse-url'), null);
      const text = await readUntil(sseRes.body!.getReader(), 'initial');
      assertStringIncludes(text, 'initial');
      ac.abort();
    } finally {
      await running.stop();
    }
  },
});

Deno.test({
  name:
    'streams service opt-in tcpConnSse enables plain HTTP/1.1 TcpConn SSE fan-out across subscribers',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    const running = await startStreamsService({
      auth: { public: true, reason: 'Verify opt-in HTTP/1.1 TcpConn SSE hub' },
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
      tcpConnSse: { enabled: true },
    });

    try {
      const base = `http://127.0.0.1:${running.addr.port}`;
      const putRes = await fetch(`${base}/v1/stream/optin-chat`, {
        method: 'PUT',
        headers: { 'content-type': 'text/plain' },
        body: 'seed-msg\n',
      });
      assertEquals(putRes.ok, true);
      await putRes.body?.cancel();

      // Discover internal loopback TcpConn SSE hub endpoint via front proxy SSE response header.
      const probeAc = new AbortController();
      const probeRes = await fetch(`${base}/v1/stream/optin-chat?offset=-1&live=sse`, {
        signal: probeAc.signal,
      });
      assertEquals(probeRes.status, 200);
      assertEquals(probeRes.headers.get('x-netscript-sse-transport'), 'tcpconn-http1');
      const tcpSseUrl = probeRes.headers.get('x-netscript-tcpsse-url');
      assert(tcpSseUrl && tcpSseUrl.startsWith('http://127.0.0.1:'));
      await probeRes.body?.cancel().catch(() => {});
      probeAc.abort();

      const ac1 = new AbortController();
      const ac2 = new AbortController();
      const [s1, s2] = await Promise.all([
        fetch(`${tcpSseUrl}/v1/stream/optin-chat?offset=-1&live=sse`, { signal: ac1.signal }),
        fetch(`${tcpSseUrl}/v1/stream/optin-chat?offset=-1&live=sse`, { signal: ac2.signal }),
      ]);
      assertEquals(s1.status, 200);
      assertEquals(s2.status, 200);
      assertEquals(s1.headers.get('x-netscript-sse-transport'), 'tcpconn-http1');

      const r1 = s1.body!.getReader();
      const r2 = s2.body!.getReader();
      await Promise.all([readUntil(r1, 'seed-msg'), readUntil(r2, 'seed-msg')]);

      const postRes = await fetch(`${base}/v1/stream/optin-chat`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'live-fanout-event\n',
      });
      assertEquals(postRes.ok, true);
      await postRes.body?.cancel();

      const [fan1, fan2] = await Promise.all([
        readUntil(r1, 'live-fanout-event'),
        readUntil(r2, 'live-fanout-event'),
      ]);
      assertStringIncludes(fan1, 'live-fanout-event');
      assertStringIncludes(fan2, 'live-fanout-event');

      await r1.cancel().catch(() => {});
      await r2.cancel().catch(() => {});
      ac1.abort();
      ac2.abort();
    } finally {
      await running.stop();
    }
  },
});

Deno.test({
  name:
    'streams service opt-in tcpConnSse falls back to ReadableStream with warning when HTTP/2 is active',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    const warnings: Array<{ readonly warning: string; readonly reason: string }> = [];
    const running = await startStreamsService({
      auth: { public: true, reason: 'Verify H2 fallback warning' },
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
      tcpConnSse: {
        enabled: true,
        protocol: 'h2',
        onFallbackWarning: (warning, reason) => warnings.push({ warning, reason }),
      },
    });

    try {
      assertEquals(warnings.length, 1);
      assertEquals(warnings[0].reason, 'http2_active');
      assertStringIncludes(warnings[0].warning, 'HTTP/2');

      const base = `http://127.0.0.1:${running.addr.port}`;
      const putRes = await fetch(`${base}/v1/stream/h2-fallback`, {
        method: 'PUT',
        headers: { 'content-type': 'text/plain' },
        body: 'still-works\n',
      });
      assertEquals(putRes.ok, true);
      await putRes.body?.cancel();

      const ac = new AbortController();
      const sseRes = await fetch(`${base}/v1/stream/h2-fallback?offset=-1&live=sse`, {
        signal: ac.signal,
      });
      assertEquals(sseRes.status, 200);
      assertEquals(sseRes.headers.get('x-netscript-sse-transport'), 'readable-stream');
      assertEquals(sseRes.headers.get('x-netscript-tcpsse-url'), null);
      const body = await readUntil(sseRes.body!.getReader(), 'still-works');
      assertStringIncludes(body, 'still-works');
      ac.abort();
    } finally {
      await running.stop();
    }
  },
});
