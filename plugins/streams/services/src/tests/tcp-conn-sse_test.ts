import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { fromFileUrl } from 'jsr:@std/path@^1';
import type { AuthorizerPort } from '@netscript/service/auth';
import { createStaticCredentialAuthenticator } from '@netscript/service/auth';
import { startStreamsService } from '../../mod.ts';
import { createRuntimeSandbox } from './test_utils/service-runtime-fixture.ts';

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

Deno.test({
  name:
    'streams service TcpConn SSE derives CORS from options.cors and enforces both authn and authz',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    // Part A: omitted options.cors must NOT emit wildcard access-control-allow-origin.
    const noCorsService = await startStreamsService({
      auth: { public: true, reason: 'Verify no wildcard CORS when cors is omitted' },
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
      tcpConnSse: { enabled: true },
    });
    try {
      const base = `http://127.0.0.1:${noCorsService.addr.port}`;
      const putRes = await fetch(`${base}/v1/stream/cors-none`, {
        method: 'PUT',
        headers: { 'content-type': 'text/plain' },
        body: 'hello\n',
      });
      await putRes.body?.cancel();
      const probeAc = new AbortController();
      const probeRes = await fetch(`${base}/v1/stream/cors-none?offset=-1&live=sse`, {
        signal: probeAc.signal,
      });
      const tcpSseUrl = probeRes.headers.get('x-netscript-tcpsse-url')!;
      await probeRes.body?.cancel().catch(() => {});
      probeAc.abort();

      const ac = new AbortController();
      const res = await fetch(`${tcpSseUrl}/v1/stream/cors-none?offset=-1&live=sse`, {
        headers: { origin: 'https://unlisted.example' },
        signal: ac.signal,
      });
      assertEquals(res.status, 200);
      assertEquals(res.headers.get('access-control-allow-origin'), null);
      const reader = res.body!.getReader();
      assertStringIncludes(await readUntil(reader, 'hello'), 'hello');
      await reader.cancel().catch(() => {});
      ac.abort();

      const closeRes = await fetch(`${base}/v1/stream/cors-none`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'stream-closed': 'true' },
      });
      await closeRes.body?.cancel();
    } finally {
      await noCorsService.stop();
    }

    // Part A2: static string options.cors.origin emits exact configured origin (no wildcard).
    const stringCorsService = await startStreamsService({
      auth: { public: true, reason: 'Verify explicit string CORS origin' },
      cors: { origin: 'https://single.example' },
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
      tcpConnSse: { enabled: true },
    });
    try {
      const base = `http://127.0.0.1:${stringCorsService.addr.port}`;
      const putRes = await fetch(`${base}/v1/stream/cors-string`, {
        method: 'PUT',
        headers: { 'content-type': 'text/plain' },
        body: 'hi\n',
      });
      await putRes.body?.cancel();
      const probeAc = new AbortController();
      const probeRes = await fetch(`${base}/v1/stream/cors-string?offset=-1&live=sse`, {
        signal: probeAc.signal,
      });
      const tcpSseUrl = probeRes.headers.get('x-netscript-tcpsse-url')!;
      await probeRes.body?.cancel().catch(() => {});
      probeAc.abort();

      const ac = new AbortController();
      const res = await fetch(`${tcpSseUrl}/v1/stream/cors-string?offset=-1&live=sse`, {
        signal: ac.signal,
      });
      assertEquals(res.status, 200);
      assertEquals(res.headers.get('access-control-allow-origin'), 'https://single.example');
      const reader = res.body!.getReader();
      assertStringIncludes(await readUntil(reader, 'hi'), 'hi');
      await reader.cancel().catch(() => {});
      ac.abort();

      const closeRes = await fetch(`${base}/v1/stream/cors-string`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'stream-closed': 'true' },
      });
      await closeRes.body?.cancel();
    } finally {
      await stringCorsService.stop();
    }

    // Part B: array origin CORS + full authn + authz enforcement.
    const authenticator = createStaticCredentialAuthenticator({
      credentials: {
        reader: { subject: 'user:reader', scopes: ['streams:read'], roles: ['reader'] },
        guest: { subject: 'user:guest', scopes: [], roles: ['guest'] },
      },
    });
    const authorizer: AuthorizerPort = {
      authorize: ({ principal }) =>
        principal.roles.includes('reader')
          ? { allow: true }
          : { allow: false, reason: 'Missing reader role' },
    };
    const guardedService = await startStreamsService({
      auth: {
        authn: { authenticator },
        authz: { authorizer },
      },
      cors: { origin: ['https://app.example'] },
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
      tcpConnSse: { enabled: true },
    });
    try {
      const base = `http://127.0.0.1:${guardedService.addr.port}`;
      const putRes = await fetch(`${base}/v1/stream/authz-check`, {
        method: 'PUT',
        headers: {
          'content-type': 'text/plain',
          authorization: 'Bearer reader',
        },
        body: 'secret-event\n',
      });
      assertEquals(putRes.ok, true);
      await putRes.body?.cancel();

      const probeAc = new AbortController();
      const probeRes = await fetch(`${base}/v1/stream/authz-check?offset=-1&live=sse`, {
        headers: { authorization: 'Bearer reader' },
        signal: probeAc.signal,
      });
      const tcpSseUrl = probeRes.headers.get('x-netscript-tcpsse-url')!;
      assert(tcpSseUrl);
      await probeRes.body?.cancel().catch(() => {});
      probeAc.abort();

      // Unauthenticated -> 401
      const noAuthRes = await fetch(`${tcpSseUrl}/v1/stream/authz-check?offset=-1&live=sse`);
      assertEquals(noAuthRes.status, 401);
      await noAuthRes.body?.cancel();

      // Authenticated guest denied by authz -> 403
      const deniedRes = await fetch(`${tcpSseUrl}/v1/stream/authz-check?offset=-1&live=sse`, {
        headers: { authorization: 'Bearer guest' },
      });
      assertEquals(deniedRes.status, 403);
      await deniedRes.body?.cancel();

      // Authorized reader with matching Origin gets 200 + echoed Origin (and disallowed gets no ACAO)
      const acAllowed = new AbortController();
      const allowedRes = await fetch(`${tcpSseUrl}/v1/stream/authz-check?offset=-1&live=sse`, {
        headers: {
          authorization: 'Bearer reader',
          origin: 'https://app.example',
        },
        signal: acAllowed.signal,
      });
      assertEquals(allowedRes.status, 200);
      assertEquals(allowedRes.headers.get('access-control-allow-origin'), 'https://app.example');
      assertEquals(allowedRes.headers.get('vary'), 'Origin');
      const allowedReader = allowedRes.body!.getReader();
      assertStringIncludes(await readUntil(allowedReader, 'secret-event'), 'secret-event');
      await allowedReader.cancel().catch(() => {});
      acAllowed.abort();

      const acDisallowed = new AbortController();
      const disallowedRes = await fetch(`${tcpSseUrl}/v1/stream/authz-check?offset=-1&live=sse`, {
        headers: {
          authorization: 'Bearer reader',
          origin: 'https://evil.example',
        },
        signal: acDisallowed.signal,
      });
      assertEquals(disallowedRes.status, 200);
      assertEquals(disallowedRes.headers.get('access-control-allow-origin'), null);
      const disallowedReader = disallowedRes.body!.getReader();
      assertStringIncludes(await readUntil(disallowedReader, 'secret-event'), 'secret-event');
      await disallowedReader.cancel().catch(() => {});
      acDisallowed.abort();

      const closeRes = await fetch(`${base}/v1/stream/authz-check`, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          'stream-closed': 'true',
          authorization: 'Bearer reader',
        },
      });
      await closeRes.body?.cancel();
    } finally {
      await guardedService.stop();
    }

    // 4. Service-level CORS preflight, exposed discovery headers, callback origins, rotated cookies, and traversal rejection.
    const callbackService = await startStreamsService({
      auth: {
        authn: {
          authenticator: {
            authenticate(req) {
              if (req.header('authorization') !== 'Bearer reader') {
                return Promise.resolve({ ok: false, reason: 'Bad token' });
              }
              return Promise.resolve({
                ok: true,
                principal: {
                  subject: 'reader',
                  scopes: [],
                  roles: [],
                  scheme: 'bearer',
                  claims: {},
                },
                responseHeaders: { 'x-session-refreshed': '1' },
                setCookies: ['rotated=abc; Path=/; HttpOnly'],
              });
            },
          },
          protect: ['/v1/stream'],
        },
        authz: {
          authorizer: {
            authorize({ path }) {
              return Promise.resolve(
                path.startsWith('/v1/stream/allowed')
                  ? { allow: true }
                  : { allow: false, reason: 'Forbidden' },
              );
            },
          },
        },
      },
      cors: {
        origin: (origin) => (origin === 'https://cb.example' ? origin : undefined),
        credentials: true,
      },
      sseTransport: 'tcpconn-http1',
      serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
    });

    try {
      const base = `http://127.0.0.1:${callbackService.addr.port}`;
      const createRes = await fetch(`${base}/v1/stream/allowed/topic`, {
        method: 'PUT',
        headers: { 'content-type': 'text/plain', authorization: 'Bearer reader' },
        body: 'hello\n',
      });
      assertEquals(createRes.ok, true);
      await createRes.body?.cancel();

      // Discovery expose-headers must expose x-netscript-sse-transport & x-netscript-tcpsse-url (WTVU).
      const discAc = new AbortController();
      const discRes = await fetch(`${base}/v1/stream/allowed/topic?offset=-1&live=sse`, {
        headers: { authorization: 'Bearer reader', origin: 'https://cb.example' },
        signal: discAc.signal,
      });
      const exposed = (discRes.headers.get('access-control-expose-headers') ?? '').toLowerCase();
      assertStringIncludes(exposed, 'x-netscript-sse-transport');
      assertStringIncludes(exposed, 'x-netscript-tcpsse-url');
      const tcpSseUrl = discRes.headers.get('x-netscript-tcpsse-url')!;
      await discRes.body?.cancel().catch(() => {});
      discAc.abort();

      // OPTIONS preflight + callback CORS origin (WTVM + WTVg).
      const preflight = await fetch(`${tcpSseUrl}/v1/stream/allowed/topic?offset=-1&live=sse`, {
        method: 'OPTIONS',
        headers: {
          origin: 'https://cb.example',
          'access-control-request-headers': 'authorization',
        },
      });
      assertEquals(preflight.status, 204);
      assertEquals(preflight.headers.get('access-control-allow-origin'), 'https://cb.example');
      assertEquals(preflight.headers.get('access-control-allow-credentials'), 'true');
      await preflight.body?.cancel();

      // Traversal attempt rejected with 400 before prefix authz (WTUx).
      const badConn = await Deno.connect({
        hostname: '127.0.0.1',
        port: Number(new URL(tcpSseUrl).port),
      });
      await badConn.write(
        new TextEncoder().encode(
          `GET /v1/stream/allowed/../secret?offset=-1&live=sse HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer reader\r\n\r\n`,
        ),
      );
      const badBuf = new Uint8Array(512);
      const badLen = await badConn.read(badBuf);
      const badResp = badLen ? new TextDecoder().decode(badBuf.subarray(0, badLen)) : '';
      assertStringIncludes(badResp, 'HTTP/1.1 400 Bad Request');
      badConn.close();

      // Rotated responseHeaders + setCookies + callback ACAO delivered on GET (WTVD + WTVg).
      const streamAc = new AbortController();
      const streamRes = await fetch(`${tcpSseUrl}/v1/stream/allowed/topic?offset=-1&live=sse`, {
        headers: { authorization: 'Bearer reader', origin: 'https://cb.example' },
        signal: streamAc.signal,
      });
      assertEquals(streamRes.status, 200);
      assertEquals(streamRes.headers.get('access-control-allow-origin'), 'https://cb.example');
      assertEquals(streamRes.headers.get('x-session-refreshed'), '1');
      assertEquals(streamRes.headers.getSetCookie(), ['rotated=abc; Path=/; HttpOnly']);
      const r = streamRes.body!.getReader();
      assertStringIncludes(await readUntil(r, 'hello'), 'hello');
      await r.cancel().catch(() => {});
      streamAc.abort();

      const closeAllowedRes = await fetch(`${base}/v1/stream/allowed/topic`, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          'stream-closed': 'true',
          authorization: 'Bearer reader',
        },
      });
      await closeAllowedRes.body?.cancel();
    } finally {
      await callbackService.stop();
    }
  },
});

Deno.test({
  name:
    'streams service TcpConn SSE delivers over file-backed STREAMS_DATA_DIR with sliding-TTL barrier',
  sanitizeResources: true,
  sanitizeOps: true,
  sanitizeExit: true,
  async fn() {
    await using sandbox = await createRuntimeSandbox('tcp-sse-file');
    const dataDir = `${sandbox.scratch}/data`;
    await Deno.mkdir(dataDir, { recursive: true });
    const pluginRoot = fromFileUrl(new URL('../../../', import.meta.url));
    const script = `import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { startStreamsService } from '@netscript/plugin-streams/service';
Deno.chdir(${JSON.stringify(sandbox.scratch)});
Deno.env.set('STREAMS_DATA_DIR', ${JSON.stringify(dataDir)});
const service = await startStreamsService({
  auth: { public: true, reason: 'tcp-sse file-backed barrier test' },
  sseTransport: 'tcpconn-http1',
  serve: { hostname: '127.0.0.1', port: 0, handleSignals: false, exitOnSignal: false },
});
try {
  const base = \`http://127.0.0.1:\${service.addr.port}\`;
  const putRes = await fetch(\`\${base}/v1/stream/file-topic\`, {
    method: 'PUT',
    headers: { 'content-type': 'text/plain', 'stream-ttl': '60' },
    body: 'hello-file\\n',
  });
  assertEquals(putRes.ok, true);
  await putRes.body?.cancel();

  const discAc = new AbortController();
  const discRes = await fetch(\`\${base}/v1/stream/file-topic?offset=-1&live=sse\`, {
    signal: discAc.signal,
  });
  const tcpSseUrl = discRes.headers.get('x-netscript-tcpsse-url');
  assert(tcpSseUrl);
  await discRes.body?.cancel().catch(() => {});
  discAc.abort();

  const sseAc = new AbortController();
  const sseRes = await fetch(\`\${tcpSseUrl}/v1/stream/file-topic?offset=-1&live=sse\`, {
    signal: sseAc.signal,
  });
  assertEquals(sseRes.status, 200);
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (!text.includes('hello-file')) {
    const next = await reader.read();
    if (next.done) break;
    if (next.value) text += decoder.decode(next.value, { stream: true });
  }
  assertStringIncludes(text, 'hello-file');
  await reader.cancel().catch(() => {});
  sseAc.abort();

  const closeRes = await fetch(\`\${base}/v1/stream/file-topic\`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain', 'stream-closed': 'true' },
  });
  await closeRes.body?.cancel();
} finally {
  await service.stop();
}
`;
    const run = await sandbox.run(script, { cwd: pluginRoot, preferredPorts: [] });
    assertEquals(run.code, 0, `${run.stderr}\n${run.stdout}`);
  },
});
