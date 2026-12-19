import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from '@std/assert';

interface ProbeModule {
  readonly DEV_STARTUP_BUDGET_MS: number;
  readonly FRESH_HTTP_READINESS_BUDGET_MS: number;
  waitForFreshDevServer(options: {
    startupSignal: Promise<void>;
    childStatus: Promise<Deno.CommandStatus>;
    fetchRoot: () => Promise<Response>;
    now: () => number;
    sleep: (milliseconds: number) => Promise<void>;
    startupBudgetMs?: number;
    httpReadinessBudgetMs?: number;
  }): Promise<Response>;
}

Deno.test('colorized Vite Local banner signals startup through the output scan', async () => {
  await assertProbeAcceptsBanner('\x1b[1mLocal\x1b[22m:   http://127.0.0.1:5173/');
});

Deno.test('plain-text Vite Local banner signals startup through the output scan', async () => {
  await assertProbeAcceptsBanner('Local:   http://127.0.0.1:5173/');
});

Deno.test('a root task that prints an address and exits without a server fails the probe', async () => {
  // The app itself would serve, so this also fails when the probe skips the root task.
  const { success, output } = await runProbe(
    SERVE,
    "console.log('[demo] listening on http://localhost:5199');\n",
  );
  assertFalse(success);
  assertStringIncludes(output, 'exited during startup/preflight; status=0');
});

Deno.test('slow dependency preflight does not consume the Fresh HTTP readiness budget', async () => {
  const probe = await loadProbeModule();
  const startup = Promise.withResolvers<void>();
  let now = 0;
  let fetchCalls = 0;

  const responsePromise = probe.waitForFreshDevServer({
    startupSignal: startup.promise,
    childStatus: pending<Deno.CommandStatus>(),
    fetchRoot: () => {
      fetchCalls += 1;
      if (fetchCalls === 1) return Promise.reject(new TypeError('fetch failed'));
      return Promise.resolve(new Response('ok', { status: 200 }));
    },
    now: () => now,
    sleep: (milliseconds) => {
      if (milliseconds === probe.DEV_STARTUP_BUDGET_MS) return pending<void>();
      now += milliseconds;
      return Promise.resolve();
    },
  });

  await Promise.resolve();
  now = probe.DEV_STARTUP_BUDGET_MS - 1;
  startup.resolve();

  const response = await responsePromise;
  assert(response.ok);
  assertEquals(fetchCalls, 2);
  assert(probe.DEV_STARTUP_BUDGET_MS >= 180_000);
  assertEquals(probe.FRESH_HTTP_READINESS_BUDGET_MS, 60_000);
});

Deno.test('child exit fails promptly with its real status', async () => {
  const probe = await loadProbeModule();
  let sleepCalls = 0;

  const error = await assertRejects(
    () =>
      probe.waitForFreshDevServer({
        startupSignal: pending<void>(),
        childStatus: Promise.resolve(commandStatus(23)),
        fetchRoot: () => Promise.reject(new Error('must not fetch')),
        now: () => 0,
        sleep: () => {
          sleepCalls += 1;
          return pending<void>();
        },
      }),
    Error,
    'status=23',
  );

  assertStringIncludes(error.message, 'startup/preflight');
  assertEquals(sleepCalls, 1);
});

Deno.test('startup timeout is not reported as a Fresh server failure', async () => {
  const probe = await loadProbeModule();
  let now = 0;

  const error = await assertRejects(
    () =>
      probe.waitForFreshDevServer({
        startupSignal: pending<void>(),
        childStatus: pending<Deno.CommandStatus>(),
        fetchRoot: () => Promise.reject(new Error('must not fetch')),
        now: () => now,
        sleep: (milliseconds) => {
          now += milliseconds;
          return Promise.resolve();
        },
        startupBudgetMs: 1,
      }),
    Error,
    'startup/preflight timed out',
  );

  assertFalse(error.message.includes('Fresh dev server failed'));
});

async function loadProbeModule(): Promise<ProbeModule> {
  return await import('./probe-project-boundary-dev.ts') as unknown as ProbeModule;
}

const SERVE = `const server = Deno.serve(
  { hostname: '127.0.0.1', port: 5199, onListen() {} },
  () => new Response('ok'),
);
setTimeout(() => server.shutdown(), 750);
await server.finished;
`;

async function assertProbeAcceptsBanner(banner: string): Promise<void> {
  const { success, output } = await runProbe(
    `await Deno.stdout.write(new TextEncoder().encode(${JSON.stringify(banner)}));\n${SERVE}`,
  );
  assert(success, `probe rejected ${JSON.stringify(banner)}; ${output}`);
}

/** Runs the probe in a project whose root `dev` task starts the app, or `root` when it is given. */
async function runProbe(
  app: string,
  root?: string,
): Promise<{ success: boolean; output: string }> {
  const projectRoot = await Deno.makeTempDir({ prefix: 'dev-probe-' });
  const appRoot = `${projectRoot}/apps/demo`;
  try {
    await Deno.mkdir(appRoot, { recursive: true });
    await Deno.writeTextFile(
      `${projectRoot}/deno.json`,
      JSON.stringify({
        workspace: ['./apps/demo'],
        tasks: { dev: root ? 'deno run ./root.ts' : 'deno task --cwd apps/demo dev' },
      }),
    );
    await Deno.writeTextFile(
      `${appRoot}/deno.json`,
      JSON.stringify({ tasks: { dev: 'deno run --allow-net ./dev.ts' } }),
    );
    await Deno.writeTextFile(`${appRoot}/dev.ts`, app);
    if (root) await Deno.writeTextFile(`${projectRoot}/root.ts`, root);
    const result = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-all',
        new URL('./probe-project-boundary-dev.ts', import.meta.url).pathname,
        projectRoot,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const decoder = new TextDecoder();
    return {
      success: result.success,
      output: `stdout=${decoder.decode(result.stdout)}; stderr=${decoder.decode(result.stderr)}`,
    };
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
}

function pending<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

function commandStatus(code: number): Deno.CommandStatus {
  return { success: code === 0, code, signal: null };
}
