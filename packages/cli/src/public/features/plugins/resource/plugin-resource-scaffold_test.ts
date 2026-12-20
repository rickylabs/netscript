import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { parseStarterProvenance } from '@netscript/plugin/adapter';
import { checkGeneratedFiles } from '../../../../../../../.llm/tools/testing/check-generated-files.ts';

const REPO_ROOT = fromFileUrl(new URL('../../../../../../../', import.meta.url));
const DEV_CLI = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript-dev.ts');
const PUBLIC_CLI = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript.ts');

const EXPECTED_CHAT_STARTER_REL_PATHS = [
  'routes/chat.tsx',
  'islands/ChatIsland.tsx',
  'routes/api/ai/chat-stream.ts',
  'components/ui/chat-markdown.tsx',
] as const;

async function runCli(
  cwd: string,
  args: readonly string[],
  cliEntry: string = PUBLIC_CLI,
): Promise<string> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--no-lock', '-A', cliEntry, ...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(output.stdout);
  const stderr = new TextDecoder().decode(output.stderr);
  assert(
    output.success,
    `netscript ${
      args.join(' ')
    } failed with exit ${output.code}\nstdout:\n${stdout}\nstderr:\n${stderr}`,
  );
  return stdout;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

function getFreePort(): number {
  const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  listener.close();
  return port;
}

function buildEnvWithoutStreams(
  overrides: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Deno.env.toObject())) {
    if (
      key === 'DURABLE_STREAMS_URL' ||
      key === 'ANTHROPIC_API_KEY' ||
      key === 'ANTHROPIC_AUTH_TOKEN' ||
      key === 'ANTHROPIC_OAUTH_TOKEN' ||
      key === 'ANTHROPIC_BASE_URL' ||
      key.startsWith('services__streams__') ||
      key.startsWith('VITE_services__streams__') ||
      key === 'VITE_STREAMS_URL'
    ) {
      continue;
    }
    env[key] = value;
  }
  return { ...env, ...overrides };
}

interface SseEvent {
  readonly type: string;
  readonly error?: string;
  readonly delta?: string;
}

function parseSseEvents(body: string): readonly SseEvent[] {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice('data: '.length)) as SseEvent);
}

interface RunningServer {
  readonly pid: number;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

async function startBuiltWebServer(
  appDir: string,
  extraEnv: Readonly<Record<string, string>> = {},
): Promise<RunningServer> {
  const port = getFreePort();
  // Run the command of the generated start task, so this process owns the listener.
  const { tasks } = JSON.parse(await Deno.readTextFile(join(appDir, 'deno.json')));
  const child = new Deno.Command(Deno.execPath(), {
    cwd: appDir,
    args: tasks.start.split(' ').slice(1),
    env: buildEnvWithoutStreams({ ...extraEnv, HOST: '127.0.0.1', PORT: String(port) }),
    clearEnv: true,
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const pid = child.pid;

  let stdoutText = '';
  let stderrText = '';
  const stdoutDone = (async () => {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        stdoutText += decoder.decode(next.value, { stream: true });
      }
      stdoutText += decoder.decode();
    } catch {
      // Closed on termination.
    } finally {
      reader.releaseLock();
    }
  })();
  const stderrDone = (async () => {
    const reader = child.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        stderrText += decoder.decode(next.value, { stream: true });
      }
      stderrText += decoder.decode();
    } catch {
      // Closed on termination.
    } finally {
      reader.releaseLock();
    }
  })();

  let exitedStatus: Deno.CommandStatus | null = null;
  const statusPromise = child.status.then((status) => {
    exitedStatus = status;
    return status;
  });

  const stop = async (): Promise<void> => {
    if (exitedStatus === null) {
      try {
        Deno.kill(pid, 'SIGTERM');
      } catch {
        // Process already exited.
      }
      const exited = await Promise.race([
        statusPromise.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3_000)),
      ]);
      if (!exited) {
        try {
          Deno.kill(pid, 'SIGKILL');
        } catch {
          // Process already exited.
        }
        await statusPromise.catch(() => undefined);
      }
    }
    await Promise.allSettled([stdoutDone, stderrDone]);
  };

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (exitedStatus !== null) {
      await Promise.allSettled([stdoutDone, stderrDone]);
      throw new Error(
        `Built Fresh server (pid ${pid}) exited early with code ${
          (exitedStatus as Deno.CommandStatus).code
        } without streams env.\nstdout:\n${stdoutText}\nstderr:\n${stderrText}`,
      );
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(1_500),
      });
      await response.body?.cancel();
      if (response.status === 200) {
        return { pid, port, stop };
      }
    } catch {
      // Server still booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  await stop();
  throw new Error(
    `Timed out waiting for built Fresh server on port ${port}.\nstdout:\n${stdoutText}\nstderr:\n${stderrText}`,
  );
}

async function sendRawHttpRequest(
  port: number,
  rawRequest: string,
): Promise<{ readonly status: number; readonly raw: string }> {
  const conn = await Deno.connect({ hostname: '127.0.0.1', port });
  try {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    await conn.write(encoder.encode(rawRequest));
    const chunks: Uint8Array[] = [];
    const buf = new Uint8Array(4096);
    while (true) {
      const read = await conn.read(buf);
      if (read === null) break;
      chunks.push(buf.slice(0, read));
    }
    const totalLength = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const raw = decoder.decode(merged);
    const statusLine = raw.split('\r\n')[0] ?? '';
    const status = Number.parseInt(statusLine.split(' ')[1] ?? '0', 10);
    return { status, raw };
  } finally {
    conn.close();
  }
}

Deno.test({
  name:
    'scaffolded app: plugin resource add ai chat-route --app web lands working multi-artifact starter that checks, builds, serves without streams, and streams in-process without SSRF',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const scratchRoot = join(REPO_ROOT, '.llm', 'tmp');
    await Deno.mkdir(scratchRoot, { recursive: true });
    const smokeRoot = await Deno.realPath(
      await Deno.makeTempDir({ dir: scratchRoot, prefix: 'netscript-chat-starter-check-' }),
    );
    const projectName = 'starterdemo';
    const projectRoot = join(smokeRoot, projectName);
    const appDir = join(projectRoot, 'apps', 'web');
    const capturedSsrfRequests: Array<{ readonly method: string; readonly url: string }> = [];
    const capturePort = getFreePort();
    const captureServer = Deno.serve(
      { hostname: '127.0.0.1', port: capturePort, onListen: () => {} },
      async (req) => {
        await req.text();
        capturedSsrfRequests.push({ method: req.method, url: req.url });
        return new Response('captured', { status: 200 });
      },
    );

    const dummyAnthropicApiKey = 'sk-ant-dummy-r4-test-key-never-echo';
    const capturedAnthropicRequests: Array<{
      readonly method: string;
      readonly url: string;
      readonly hasApiKey: boolean;
      readonly apiKeyMatched: boolean;
      readonly model: string | undefined;
      readonly bodyBytes: number;
    }> = [];
    const anthropicCapturePort = getFreePort();
    const anthropicCaptureServer = Deno.serve(
      { hostname: '127.0.0.1', port: anthropicCapturePort, onListen: () => {} },
      async (req) => {
        const bodyText = await req.text();
        let model: string | undefined;
        try {
          const parsed = JSON.parse(bodyText) as { readonly model?: unknown };
          if (typeof parsed.model === 'string') model = parsed.model;
        } catch {
          // Non-JSON body recorded with undefined model.
        }
        const apiKeyHeader = req.headers.get('x-api-key');
        capturedAnthropicRequests.push({
          method: req.method,
          url: req.url,
          hasApiKey: apiKeyHeader !== null && apiKeyHeader.length > 0,
          apiKeyMatched: apiKeyHeader === dummyAnthropicApiKey,
          model,
          bodyBytes: new TextEncoder().encode(bodyText).byteLength,
        });
        return new Response(
          JSON.stringify({
            type: 'error',
            error: { type: 'authentication_error', message: 'invalid x-api-key' },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } },
        );
      },
    );

    let runningServer: RunningServer | undefined;
    try {
      // Scaffold a local-source workspace under .llm/tmp via netscript-dev so
      // Vite resolves checkout packages directly even on unpublished release-cut versions,
      // then exercise the public CLI for plugin install + plugin resource add.
      await runCli(
        REPO_ROOT,
        [
          'init',
          projectName,
          '--app-name',
          'web',
          '--path',
          smokeRoot,
          '--db',
          'none',
          '--editor',
          'none',
          '--ci',
          '--yes',
          '--no-git',
          '--force',
        ],
        DEV_CLI,
      );

      await runCli(
        REPO_ROOT,
        [
          'plugin',
          'install',
          'ai',
          '--name',
          'ai',
          '--no-db',
          '--force',
          '--project-root',
          projectRoot,
        ],
        DEV_CLI,
      );

      // F1: plugin install ai must compile static AI registries so ai/ai.ts loads out of the box.
      for (
        const registryPath of [
          '.netscript/generated/plugin-ai/tools.registry.ts',
          '.netscript/generated/plugin-ai/agents.registry.ts',
        ]
      ) {
        assertEquals(
          await pathExists(join(projectRoot, registryPath)),
          true,
          `expected plugin install ai to generate ${registryPath}`,
        );
      }

      const addStdout = await runCli(projectRoot, [
        'plugin',
        'resource',
        'add',
        'ai',
        'chat-route',
        '--app',
        'web',
        '--project-root',
        projectRoot,
      ]);

      const landedAppFiles: string[] = [];
      for (const rel of EXPECTED_CHAT_STARTER_REL_PATHS) {
        const appFile = join(appDir, rel);
        const aiFile = join(projectRoot, 'ai', rel);
        landedAppFiles.push(`apps/web/${rel}`);
        assert(
          addStdout.includes(`Created starter: apps/web/${rel}`),
          `expected output to report apps/web/${rel}:\n${addStdout}`,
        );
        const appBytes = await Deno.readFile(appFile);
        const aiBytes = await Deno.readFile(aiFile);
        assertEquals(appBytes, aiBytes, `expected byte-identical output for ${rel}`);

        const parsed = parseStarterProvenance(new TextDecoder().decode(appBytes));
        assert(parsed !== null, `expected valid provenance header on apps/web/${rel}`);
        assertEquals(parsed.provenance.plugin, '@netscript/plugin-ai');
        assertEquals(parsed.provenance.resource, 'chat-route');
      }

      // Mirror the generated README. Checking just the four starter files cannot resolve
      // the project config and plugin dependencies used by a frozen production build.
      const install = await new Deno.Command(Deno.execPath(), {
        cwd: projectRoot,
        args: ['install'],
      }).output();
      assert(install.success, new TextDecoder().decode(install.stderr));
      const lock = await Deno.readTextFile(join(projectRoot, 'deno.lock'));

      // 1. Type-check all 4 landed starter files directly inside the scaffolded app.
      const checkResult = await checkGeneratedFiles({
        cwd: projectRoot,
        args: ['check', '--frozen', '--unstable-kv', ...landedAppFiles],
      });
      assertEquals(
        checkResult.code,
        0,
        `deno check failed on landed starter:\n${new TextDecoder().decode(checkResult.stderr)}\n${
          new TextDecoder().decode(checkResult.stdout)
        }`,
      );

      // 2. Verify all 4 stamped starter files pass deno fmt --check under the scaffold's default fmt config.
      const fmtResult = await new Deno.Command(Deno.execPath(), {
        cwd: projectRoot,
        args: ['fmt', '--check', ...landedAppFiles],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        fmtResult.code,
        0,
        `deno fmt --check failed on landed starter:\n${
          new TextDecoder().decode(fmtResult.stderr)
        }\n${new TextDecoder().decode(fmtResult.stdout)}`,
      );

      // 3. Verify all 4 landed starter files pass deno lint under apps/web's Fresh lint config.
      const lintResult = await new Deno.Command(Deno.execPath(), {
        cwd: appDir,
        args: ['lint', ...EXPECTED_CHAT_STARTER_REL_PATHS],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        lintResult.code,
        0,
        `deno lint failed on landed starter:\n${new TextDecoder().decode(lintResult.stderr)}\n${
          new TextDecoder().decode(lintResult.stdout)
        }`,
      );

      // 4. Build the Fresh app.
      const buildResult = await new Deno.Command(Deno.execPath(), {
        cwd: appDir,
        args: ['task', 'build'],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        buildResult.code,
        0,
        `apps/web build failed:\n${new TextDecoder().decode(buildResult.stderr)}\n${
          new TextDecoder().decode(buildResult.stdout)
        }`,
      );

      assertEquals(await Deno.readTextFile(join(projectRoot, 'deno.lock')), lock);

      // 5. Start the built server WITHOUT a streams env and verify /health, /chat, POST, and no SSRF.
      runningServer = await startBuiltWebServer(appDir);

      const healthRes = await fetch(`http://127.0.0.1:${runningServer.port}/health`);
      assertEquals(healthRes.status, 200);
      await healthRes.body?.cancel();

      const chatPageRes = await fetch(`http://127.0.0.1:${runningServer.port}/chat`);
      const chatHtml = await chatPageRes.text();
      assertEquals(chatPageRes.status, 200);
      assertStringIncludes(chatHtml, 'ai-chat');

      // Confirm the island source targets the exact route path and body contract tested below.
      const islandSource = await Deno.readTextFile(join(appDir, 'islands', 'ChatIsland.tsx'));
      assertStringIncludes(islandSource, "CHAT_STREAM_ENDPOINT = '/api/ai/chat-stream'");
      assertStringIncludes(islandSource, "sessionId: 'default'");
      assertStringIncludes(islandSource, "message: { role: 'user', text }");

      const islandBody = JSON.stringify({
        sessionId: 'default',
        message: { role: 'user', text: 'hello from runtime test' },
      });

      const defaultPostRes = await fetch(
        `http://127.0.0.1:${runningServer.port}/api/ai/chat-stream`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: islandBody,
        },
      );
      const defaultPostBody = await defaultPostRes.text();
      assert(
        defaultPostRes.status !== 404 && defaultPostRes.status !== 400,
        `expected POST /api/ai/chat-stream not to return 404 or 400, got ${defaultPostRes.status}: ${defaultPostBody}`,
      );
      assertEquals(defaultPostRes.status, 200);
      assertStringIncludes(defaultPostRes.headers.get('content-type') ?? '', 'text/event-stream');

      // F3 (real chain, no key): assistant.ts -> ai/ai.ts -> Anthropic provider must emit the
      // actionable missing-key error (never bare "done", never unregistered provider, never #private error).
      const noKeyEvents = parseSseEvents(defaultPostBody);
      const noKeyError = noKeyEvents.find((event) => event.type === 'error');
      assert(
        noKeyError && typeof noKeyError.error === 'string',
        `expected SSE error chunk for missing API key, got:\n${defaultPostBody}`,
      );
      assert(
        noKeyEvents.some((event) => event.type === 'done'),
        `expected SSE done chunk after no-key error, got:\n${defaultPostBody}`,
      );
      assertStringIncludes(noKeyError.error, 'ANTHROPIC_API_KEY');
      assertStringIncludes(noKeyError.error, 'not set');
      assertEquals(
        noKeyError.error.includes('No model provider registered'),
        false,
        `untouched starter hit broken fallback instead of ai/ai.ts: ${noKeyError.error}`,
      );
      assertEquals(
        noKeyError.error.includes('Cannot read private member'),
        false,
        `unbound provider.createChatClient threw private-member error: ${noKeyError.error}`,
      );
      console.log(`[runtime-evidence] no-key SSE error: ${noKeyError.error}`);

      // Invalid body must still be rejected with 400.
      const badBodyRes = await fetch(
        `http://127.0.0.1:${runningServer.port}/api/ai/chat-stream`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ messages: [] }),
        },
      );
      assertEquals(badBodyRes.status, 400);
      await badBodyRes.body?.cancel();

      // N3 SSRF check: forged Host header on GET and POST must never trigger outbound requests.
      const forgedGet = await sendRawHttpRequest(
        runningServer.port,
        `GET /api/ai/chat-stream?x=1 HTTP/1.1\r\nHost: 127.0.0.1:${capturePort}\r\nAuthorization: Bearer secret-tok\r\nConnection: close\r\n\r\n`,
      );
      assertEquals(forgedGet.status, 405, `expected 405 for GET, got:\n${forgedGet.raw}`);

      const forgedPostPayload = JSON.stringify({
        sessionId: 'ssrf-check',
        message: { role: 'user', text: 'forged host probe' },
      });
      const forgedPost = await sendRawHttpRequest(
        runningServer.port,
        `POST /api/ai/chat-stream HTTP/1.1\r\nHost: 127.0.0.1:${capturePort}\r\nAuthorization: Bearer secret-tok\r\nContent-Type: application/json\r\nContent-Length: ${
          new TextEncoder().encode(forgedPostPayload).byteLength
        }\r\nConnection: close\r\n\r\n${forgedPostPayload}`,
      );
      assertEquals(
        forgedPost.status,
        200,
        `expected 200 for in-process POST, got:\n${forgedPost.raw}`,
      );
      assertEquals(
        capturedSsrfRequests,
        [],
        `forged Host header triggered SSRF requests: ${JSON.stringify(capturedSsrfRequests)}`,
      );

      await runningServer.stop();
      runningServer = undefined;

      // 6. F3 (real chain, capture server): point ANTHROPIC_BASE_URL at the local capture server
      //    with a dummy ANTHROPIC_API_KEY and drive the untouched assistant.ts -> ai/ai.ts -> provider
      //    chain end to end. Assert the provider request hits the capture server, the 401 surfaces
      //    in SSE, and the dummy key is never echoed in the stream.
      runningServer = await startBuiltWebServer(appDir, {
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${anthropicCapturePort}`,
        ANTHROPIC_API_KEY: dummyAnthropicApiKey,
      });

      const capturePostRes = await fetch(
        `http://127.0.0.1:${runningServer.port}/api/ai/chat-stream`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: islandBody,
        },
      );
      const capturePostBody = await capturePostRes.text();
      assertEquals(capturePostRes.status, 200);
      assertStringIncludes(capturePostRes.headers.get('content-type') ?? '', 'text/event-stream');

      assert(
        capturedAnthropicRequests.length >= 1,
        `expected real Anthropic provider to hit capture server, got 0 requests; SSE:\n${capturePostBody}`,
      );
      const captureHit = capturedAnthropicRequests[0];
      assertEquals(captureHit.method, 'POST');
      assertStringIncludes(captureHit.url, '/v1/messages');
      assertEquals(captureHit.hasApiKey, true);
      assertEquals(captureHit.apiKeyMatched, true);
      assertEquals(captureHit.model, 'claude-sonnet-5-5');

      const captureEvents = parseSseEvents(capturePostBody);
      const captureError = captureEvents.find((event) => event.type === 'error');
      assert(
        captureError && typeof captureError.error === 'string',
        `expected 401 SSE error chunk from capture server, got:\n${capturePostBody}`,
      );
      assert(
        captureEvents.some((event) => event.type === 'done'),
        `expected SSE done chunk after capture-server 401, got:\n${capturePostBody}`,
      );
      assertStringIncludes(captureError.error, '401');
      assertStringIncludes(captureError.error, 'invalid x-api-key');
      assertEquals(
        capturePostBody.includes(dummyAnthropicApiKey),
        false,
        `SSE stream must never echo ANTHROPIC_API_KEY: ${capturePostBody}`,
      );
      console.log(
        `[runtime-evidence] capture-server hit: ${
          JSON.stringify(captureHit)
        } | sse-error: ${captureError.error} | key-in-stream: ${
          capturePostBody.includes(dummyAnthropicApiKey)
        }`,
      );

      await runningServer.stop();
      runningServer = undefined;

      // 7. Secondary streaming-token sanity check: wire a deterministic stub provider into
      //    ai/agents/assistant.ts and verify streamed text deltas without rebuilding.
      await Deno.writeTextFile(
        join(projectRoot, 'ai', 'agents', 'assistant.ts'),
        [
          "import { createAgentLoop, type AgentLoop } from '@netscript/ai/agent';",
          "import { createFakeChatModelProvider } from '@netscript/ai/testing';",
          'export function createAssistantAgent(): AgentLoop {',
          '  return createAgentLoop({',
          "    modelProvider: createFakeChatModelProvider('stub', [[",
          "      { type: 'text', delta: 'Hello from stub agent' },",
          "      { type: 'finish' },",
          '    ]]),',
          '  });',
          '}',
          '',
        ].join('\n'),
      );

      runningServer = await startBuiltWebServer(appDir);
      const stubPostRes = await fetch(
        `http://127.0.0.1:${runningServer.port}/api/ai/chat-stream`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: islandBody,
        },
      );
      const stubPostBody = await stubPostRes.text();
      assertEquals(stubPostRes.status, 200);
      assertStringIncludes(stubPostRes.headers.get('content-type') ?? '', 'text/event-stream');
      assertStringIncludes(stubPostBody, '"delta":"Hello from stub agent"');
      assertStringIncludes(stubPostBody, '"type":"done"');

      // 8. Headless install must not land a duplicate competing chat-stream route.
      assertEquals(
        await pathExists(join(projectRoot, 'ai', 'routes', 'chat-stream.ts')),
        false,
        'headless install must not emit duplicate ai/routes/chat-stream.ts',
      );
    } finally {
      if (runningServer) {
        await runningServer.stop();
      }
      await captureServer.shutdown();
      await anthropicCaptureServer.shutdown();
      await Deno.remove(smokeRoot, { recursive: true });
    }
  },
});
