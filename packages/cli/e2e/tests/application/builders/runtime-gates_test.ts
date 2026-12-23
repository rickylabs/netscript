import { assertEquals, assertStringIncludes } from '@std/assert';

import {
  ASPIRE_RESOURCE,
  GATE,
  KV_BACKGROUND_RUNTIME_RESOURCES,
  KV_BACKGROUND_RUNTIME_WAIT_RESOURCES,
} from '../../../src/domain/cli-surface.ts';
import { PORT_RANGES } from '../../../../src/kernel/constants/port-ranges.ts';
import type { RunContext } from '../../../src/domain/run-context.ts';
import { DATABASE } from '../../../src/domain/extension-axes.ts';
import {
  ASPIRE_RESTORE_ATTEMPT_TIMEOUT_MS,
  ASPIRE_RESTORE_MAX_RETRIES,
  createRuntimeGates,
} from '../../../src/application/gates/scaffold/runtime-gates.ts';
import { createRuntimeBehaviorGates } from '../../../src/application/gates/scaffold/runtime/behavior-gates.ts';
import {
  createListenerReadinessGates,
  createTypedDbPhaseBGate,
} from '../../../src/application/gates/scaffold/runtime/listener-readiness-gates.ts';
import { createProjectBoundaryGates } from '../../../src/application/gates/scaffold/database-gates.ts';
import { parseHttpExchangeContract } from '../../../src/domain/http-contract.ts';
import { formatCommandFailure } from '../../../src/application/gates/scaffold/runtime/verify-typed-db-phase-b.ts';

Deno.test('runtime behavior gates register the dynamic route probe id', () => {
  const dynamicRouteGateId = 'behavior.app-dynamic-route';

  assertEquals((Object.values(GATE) as readonly string[]).includes(dynamicRouteGateId), true);
  assertEquals(
    createRuntimeBehaviorGates().map((entry) => String(entry.id)).includes(dynamicRouteGateId),
    true,
  );
});

Deno.test('dynamic route gate runs the HTTP-semantic probe for the project-derived app', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_APP_DYNAMIC_ROUTE
  );
  if (gate?.kind !== 'command') throw new Error('Expected dynamic route command gate.');

  const command = gate.command({
    request: { options: { projectName: 'inventory-console' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(gate.critical, true);
  assertEquals(command, [
    'deno',
    'run',
    '--allow-net=127.0.0.1,localhost',
    '--allow-read',
    '--allow-run=aspire',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/probe-app-dynamic-route.ts',
    '/workspace/app',
    'inventory-console-web',
    '/workspace/app/aspire/apphost.mts',
  ]);
});

Deno.test('runtime Aspire restore has a bounded infrastructure retry budget', () => {
  const gate = createRuntimeGates().find((entry) => entry.id === GATE.RUNTIME_ASPIRE_RESTORE);

  assertEquals(gate?.kind, 'command');
  if (gate?.kind !== 'command') throw new Error('Expected a command gate.');

  assertEquals(ASPIRE_RESTORE_ATTEMPT_TIMEOUT_MS, 180_000);
  assertEquals(ASPIRE_RESTORE_MAX_RETRIES, 2);
  assertEquals(gate.timeoutMs, ASPIRE_RESTORE_ATTEMPT_TIMEOUT_MS);
  assertEquals(gate.failureClass, 'infrastructure');
  assertEquals(gate.retry, {
    classes: ['timeout', 'canceled', 'infrastructure'],
    maxRetries: 2,
  });
});

Deno.test('runtime preserves the AppHost after typed migrate and refreshes background runtimes', () => {
  const gate = createRuntimeGates(DATABASE.POSTGRES).find((entry) =>
    entry.id === GATE.RUNTIME_ASPIRE_RESTART_AFTER_DB
  );
  if (gate?.kind !== 'command') throw new Error('Expected a command gate.');
  const command = gate.command(s8RuntimeContext());

  assertEquals(command.at(-1), ASPIRE_RESOURCE.MAIN);
  assertEquals(command[3].includes('`${database}-cli`'), true);
  assertEquals(command[3].includes('"migrate", "--timeout", "60"'), true);
  // #1720: a background processor started before the migration never runs the health-check
  // job, so the success path must refresh the KV-backed runtimes without restarting the
  // AppHost, and keep the full restart as the fallback.
  assertEquals(command[3].includes('restartBackgroundRuntimes'), true);
  assertEquals(command[3].includes('"resource", resource, "restart"'), true);
  assertEquals(command[3].includes('using restart fallback'), true);
  assertEquals(command[3].includes('"stop"'), true);
  assertEquals(command[3].includes('"start"'), true);
});

Deno.test('typed database Phase-B gate stays outside the base runtime gate list', () => {
  const gate = createTypedDbPhaseBGate();
  if (gate.kind !== 'command') throw new Error('Expected a command gate.');
  const context = s8RuntimeContext();

  assertEquals(gate.cwd(context), '/workspace/app');
  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--allow-env=ASPIRE_CLI_START_TIMEOUT',
    '--allow-read',
    '--allow-write',
    '--allow-run=aspire,deno',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/verify-typed-db-phase-b.ts',
    '/workspace/app/aspire/apphost.mts',
    '/workspace/app',
    '/repo/packages/cli/bin/netscript.ts',
    DATABASE.POSTGRES,
  ]);
  assertEquals(
    createRuntimeGates(DATABASE.POSTGRES).some((entry) =>
      entry.id === GATE.RUNTIME_TYPED_DB_PHASE_B
    ),
    false,
  );
});

Deno.test('listener-unreachable gate grants every subprocess executable it invokes', () => {
  const gate = createListenerReadinessGates(DATABASE.POSTGRES).find((entry) =>
    entry.id === GATE.RUNTIME_HEALTH_LISTENER_UNREACHABLE
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected listener-unreachable gate to be a command gate.');
  }

  const command = gate.command(s8RuntimeContext());
  const allowRun = command.find((argument) => argument.startsWith('--allow-run='));
  const allowedExecutables = new Set(allowRun?.slice('--allow-run='.length).split(',') ?? []);

  for (const executable of ['aspire', 'docker']) {
    assertEquals(allowedExecutables.has(executable), true);
  }
});

Deno.test('typed database Phase-B failures surface both captured streams', () => {
  const failure = formatCommandFailure('aspire', ['resource', 'postgres-cli', 'migrate'], {
    code: 16,
    success: false,
    stderr: 'Error: retained typed-command failure',
    stdout: 'bounded tool context',
    durationMs: 25,
  });

  assertStringIncludes(failure, 'stderr:\nError: retained typed-command failure');
  assertStringIncludes(failure, 'stdout:\nbounded tool context');
});

Deno.test('typed database Phase-B faults the controller-owned listener without stopping the resource', async () => {
  const source = await Deno.readTextFile(
    new URL(
      '../../../src/application/gates/scaffold/runtime/verify-typed-db-phase-b.ts',
      import.meta.url,
    ),
  );

  assertStringIncludes(source, 'commandListenerFaultController');
  assertStringIncludes(source, 'TEST_ONLY_POSTGRES_HEALTH_KEY');
  // Canary 6 (run 33684157301): the departure wait is the fixture's shared subscription, which is
  // established before the close command. No private poll deadline may grow back here.
  assertStringIncludes(source, 'observeInducedListenerDeparture(appHost, expectation, async () =>');
  assertEquals(source.includes('REPORT_DEADLINE_MS'), false);
  assertEquals(source.includes('REPORT_POLL_MS'), false);
  assertEquals(source.includes("'describe',"), false);
  assertStringIncludes(source, 'const WAIT_TIMEOUT_SECONDS = 10;');
  assertEquals(source.includes("'resource',\n      database,\n      'stop'"), false);
  assertEquals(source.includes("'resource',\n        database,\n        'start'"), false);
});

function s8RuntimeContext(): RunContext {
  return {
    request: {
      suiteId: 'scaffold.runtime',
      options: {
        repoRoot: '/repo',
        cliEntrypoint: 'packages/cli/bin/netscript.ts',
        smokeRoot: '/workspace',
        projectName: 'generated',
        database: DATABASE.POSTGRES,
        packageSource: 'local',
        plugins: [],
        samples: true,
        cache: true,
        cleanup: true,
        format: 'pretty',
        commandTimeoutMs: 900_000,
        httpTimeoutMs: 30_000,
      },
    },
    project: {
      repoRoot: '/repo',
      cliEntrypoint: 'packages/cli/bin/netscript.ts',
      smokeRoot: '/workspace',
      projectName: 'generated',
      appHost: '/workspace/app/aspire/apphost.mts',
      projectRoot: '/workspace/app',
    },
  };
}

Deno.test('runtime aspire start gate captures detached endpoint metadata', () => {
  const gate = createRuntimeGates().find((entry) => entry.id === GATE.RUNTIME_ASPIRE_START);

  assertEquals(gate?.kind, 'command');
  if (gate?.kind !== 'command') {
    throw new Error('Expected runtime aspire start gate to be a command gate.');
  }

  assertEquals(gate.outputMode, 'capture');

  const command = gate.command({
    request: { options: { projectName: 'generated' } },
    project: {
      appHost: '/workspace/app/aspire/apphost.mts',
      projectRoot: '/workspace/app',
    },
  } as RunContext);

  assertEquals(command[0], 'deno');
  assertEquals(command[1], 'run');
  assertEquals(command.some((entry) => entry.endsWith('/.llm/tools/gates/run-gate.ts')), true);
  assertEquals(command.includes('cli-e2e-aspire-start'), true);
  assertEquals(command.includes('capture'), true);
  assertEquals(command.includes('/workspace/app/aspire/apphost.mts'), true);
  assertEquals(command.includes('/workspace/app'), true);
  assertEquals(command.at(-2)?.includes('main'), true);
  assertEquals(command.at(-1), '300');
});

Deno.test('database allocation gates pass the scoped database resource to event observation', () => {
  const gates = createRuntimeGates(DATABASE.POSTGRES);
  for (
    const [gateId, label] of [
      [GATE.RUNTIME_CAPTURE_DB_ALLOCATION_FIRST, 'first'],
      [GATE.RUNTIME_CAPTURE_DB_ALLOCATION_SECOND, 'second'],
    ] as const
  ) {
    const gate = gates.find((entry) => entry.id === gateId);
    if (gate?.kind !== 'command') throw new Error(`Expected ${gateId} command gate.`);
    const command = gate.command(s8RuntimeContext());
    assertEquals(command.at(-2), label);
    assertEquals(command.at(-1), ASPIRE_RESOURCE.MAIN);
  }
});

Deno.test('Aspire restart fallback binds aspire.config.json to the AppHost workspace', () => {
  const context = s8RuntimeContext();

  for (const gateId of [GATE.RUNTIME_ASPIRE_RESTART_AFTER_DB]) {
    const gate = createRuntimeGates(DATABASE.SQLITE).find((entry) => entry.id === gateId);
    if (gate?.kind !== 'command') {
      throw new Error(`Expected ${gateId} to be a command gate.`);
    }

    const command = gate.command(context);
    assertEquals(command.at(-4), '/workspace/app/aspire/apphost.mts');
    assertEquals(command.at(-3), '/workspace/app');
    assertEquals(command.at(-2), '/workspace/app/aspire/aspire.config.json');
  }
});

Deno.test('live DB endpoint gate reads the detached dashboard metadata path', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_LIVE_DB_ENDPOINT
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected live DB endpoint gate to be a command gate.');
  }
  assertEquals(
    gate.title,
    'Users service uses the live second-start Postgres allocation with correlated telemetry',
  );

  const command = gate.command({
    request: {
      options: { projectName: 'generated' },
    },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(command, [
    'deno',
    'run',
    '--unsafely-ignore-certificate-errors=localhost',
    '--allow-all',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/verify-live-db-endpoint.ts',
    '/workspace/app/aspire/apphost.mts',
    '/workspace/app',
    'main',
  ]);
});

// #954 regression: this gate shipped probing the start of the app range while a pinning
// scaffold published a different port, so all 60 attempts were refused and the failure
// read exactly like an app that could not render.
//
// #952 follow-on: the pristine scaffold now pins nothing, so the gate must also hand over the
// AppHost — that is the only thing that knows the port Aspire allocated. Passing the project
// alone was enough while a port sat in appsettings.json; it is not enough now.
Deno.test('app home gate hands the probe a project and an AppHost to resolve the port from', () => {
  const gate = createRuntimeBehaviorGates().find((entry) => entry.id === GATE.BEHAVIOR_APP_HOME);
  if (gate?.kind !== 'command') {
    throw new Error('Expected app home gate to be a command gate.');
  }

  const command = gate.command({
    request: { options: { projectName: 'generated' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(command, [
    'deno',
    'run',
    '--allow-net=127.0.0.1,localhost',
    '--allow-read',
    '--allow-run=aspire',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/probe-app-home.ts',
    '/workspace/app',
    'generated-web',
    '/workspace/app/aspire/apphost.mts',
    'workers:unauthorized',
    'streams',
  ]);
  assertEquals(command.some((argument) => argument.includes(String(PORT_RANGES.APP.start))), false);
});

// Regression for the CI failure this branch actually hit: `aspire describe` reports endpoints
// as `http://localhost:<port>`, and Deno's --allow-net matches the host *string*. Granting only
// 127.0.0.1 denied every fetch, and the retry loop reported it as if the app never rendered —
// 60 attempts, 60 seconds, and a failure message that blamed the wrong thing.
Deno.test('app home gate can reach a localhost endpoint, not only 127.0.0.1', () => {
  const gate = createRuntimeBehaviorGates().find((entry) => entry.id === GATE.BEHAVIOR_APP_HOME);
  if (gate?.kind !== 'command') throw new Error('Expected app home gate to be a command gate.');

  const command = gate.command({
    request: { options: { projectName: 'generated' } },
    project: { repoRoot: '/repo', projectRoot: '/workspace/app', appHost: '/workspace/app/a.mts' },
  } as RunContext);

  const net = command.find((argument) => argument.startsWith('--allow-net='));
  assertEquals(net?.includes('localhost'), true);
  assertEquals(net?.includes('127.0.0.1'), true);
});

Deno.test('app reference gate runs the real browser probe for the project-derived app', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_APP_REFERENCE
  );
  if (gate?.kind !== 'command') throw new Error('Expected app reference command gate.');
  const command = gate.command({
    request: { options: { projectName: 'inventory-console' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(command, [
    'deno',
    'run',
    '--allow-read',
    '--allow-run',
    '--allow-env=NETSCRIPT_E2E_BROWSER_EXECUTABLE',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/probe-app-reference.ts',
    '/workspace/app',
    'inventory-console-web',
    '/workspace/app/aspire/apphost.mts',
  ]);
});

Deno.test('island served-surface gate runs against the live generated app and writes a receipt', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_ISLAND_SERVED_SURFACE
  );
  if (gate?.kind !== 'command') throw new Error('Expected island served-surface command gate.');
  const command = gate.command({
    request: {
      suiteId: 'scaffold.runtime.sqlite',
      options: { projectName: 'inventory-console' },
    },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(command, [
    'deno',
    'run',
    '--allow-net=127.0.0.1,localhost',
    '--allow-read',
    '--allow-write',
    '--allow-run=aspire',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/probe-island-served-surface.ts',
    '/workspace/app',
    'inventory-console-web',
    '/workspace/app/aspire/apphost.mts',
    '/repo/.llm/tmp/gate-receipts/scaffold.runtime.sqlite/behavior.island-served-surface.json',
  ]);
});

Deno.test('island hydration gate runs the fail-closed headless browser probe', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_ISLAND_HYDRATION
  );
  if (gate?.kind !== 'command') throw new Error('Expected island hydration command gate.');
  const command = gate.command({
    request: {
      suiteId: 'scaffold.runtime.sqlite',
      options: { projectName: 'inventory-console' },
    },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(command, [
    'deno',
    'run',
    '--allow-net=127.0.0.1,localhost',
    '--allow-read',
    '--allow-write',
    '--allow-run',
    '--allow-env=NETSCRIPT_E2E_BROWSER_EXECUTABLE',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/probe-island-hydration.ts',
    '/workspace/app',
    'inventory-console-web',
    '/workspace/app/aspire/apphost.mts',
    '/repo/.llm/tmp/gate-receipts/scaffold.runtime.sqlite/behavior.island-hydration.json',
  ]);
  assertEquals(gate.skip, undefined);
});

Deno.test('runtime gates wait for main database resource by default', () => {
  const gateIds = createRuntimeGates().map((entry) => entry.id);

  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MAIN), true);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MYSQL), false);
});

Deno.test('runtime app wait derives the resource name from the scaffold project', () => {
  const gate = createRuntimeGates().find((entry) => entry.id === GATE.RUNTIME_WAIT_APP);
  if (gate?.kind !== 'command') throw new Error('Expected app wait gate to be a command gate.');

  const command = gate.command({
    request: { options: { projectName: 'inventory-console' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);
  assertEquals(command.at(-1), 'inventory-console-web');
  assertEquals(command.includes('dashboard'), false);
});

Deno.test('runtime gates include durable workers and sagas CLI parity', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_DURABLE_CLI_PARITY
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected durable CLI parity gate to be a command gate.');
  }
  const context = {
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
    request: { options: { projectName: 'runtime-gates-test' } },
  } as RunContext;
  assertEquals(gate.cwd(context), '/workspace/app');
  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--allow-net=localhost,127.0.0.1',
    '--allow-run=aspire',
    '--allow-env=services__workers-api__http__0,services__workers-api__https__0,services__sagas-api__http__0,services__sagas-api__https__0,NETSCRIPT_PLUGIN_API_AUTH,NETSCRIPT_INSTALLATION_SECRET_FILE',
    '--allow-read',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/durable-cli-parity.ts',
    '/workspace/app/aspire/apphost.mts',
  ]);
  assertEquals(gate.failureHint, undefined);
});

Deno.test('plugin behavior gates resolve live resource URLs through Aspire describe', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_WORKERS_HEALTH
  );
  if (gate?.kind !== 'command') throw new Error('Expected workers health command gate.');
  const context = {
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
    request: { options: { projectName: 'runtime-gates-test' } },
  } as RunContext;

  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--allow-run=aspire',
    '--allow-net=localhost,127.0.0.1',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/probe-plugin-resource.ts',
    '/workspace/app/aspire/apphost.mts',
    'workers-api',
    'get',
    '/health/live',
  ]);
  const jobs = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_WORKERS_JOBS
  );
  if (jobs?.kind !== 'command') throw new Error('Expected guarded jobs gate.');
  const file = '/workspace/app/.data/aspire-secrets/installation.secret';
  assertEquals(jobs.command(context).includes('--allow-read=' + file), true);
  assertEquals(jobs.command(context).at(-1), file);
});

Deno.test('auth gates assert exact exchanges and name only the coverage they provide', () => {
  const gates = createRuntimeBehaviorGates();
  const ids = gates.map((entry) => String(entry.id));
  const context = {
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
    request: { options: { projectName: 'runtime-gates-test' } },
  } as RunContext;
  const exchangeOf = (id: string) => {
    const gate = gates.find((entry) => entry.id === id);
    if (gate?.kind !== 'command') throw new Error(`Expected ${id} to be a command gate.`);
    const command = gate.command(context);
    assertEquals(command.slice(0, 8), [
      'deno',
      'run',
      '--allow-run=aspire',
      '--allow-net=localhost,127.0.0.1',
      '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/probe-plugin-resource.ts',
      '/workspace/app/aspire/apphost.mts',
      'auth',
      'exchange',
    ]);
    return { path: command[8], contract: parseHttpExchangeContract(command[9]) };
  };

  assertEquals(ids.includes('behavior.auth-session'), false);
  assertEquals((Object.values(GATE) as readonly string[]).includes('behavior.auth-session'), false);
  assertEquals(GATE.BEHAVIOR_AUTH_SESSION, GATE.BEHAVIOR_AUTH_SESSION_UNAUTHENTICATED);
  assertEquals(exchangeOf('behavior.auth-session-unauthenticated'), {
    path: '/api/v1/auth/session',
    contract: {
      method: 'GET',
      expectStatus: 200,
      expectBody: { kind: 'json-equals', value: { authenticated: false } },
    },
  });
  assertEquals(exchangeOf(GATE.BEHAVIOR_AUTH_LIVE), {
    path: '/health/live',
    contract: { method: 'GET', expectStatus: 200 },
  });
  assertEquals(exchangeOf(GATE.BEHAVIOR_AUTH_READY), {
    path: '/health/ready',
    contract: { method: 'GET', expectStatus: 200 },
  });
});

Deno.test('runtime gates prove MCP Aspire endpoint discovery against the live AppHost', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_MCP_ENDPOINT_DIRECTORY
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected MCP endpoint directory gate to be a command gate.');
  }
  const context = {
    request: { options: { projectName: 'generated' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext;
  assertEquals(gate.cwd(context), '/workspace/app');
  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--config',
    '/repo/packages/mcp/deno.json',
    '--allow-read',
    '--allow-run=aspire',
    '--allow-net=127.0.0.1,localhost',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/verify-mcp-endpoint-directory.ts',
    '/workspace/app',
    '/workspace/app/aspire/apphost.mts',
    'generated-web',
  ]);
});

Deno.test('project boundary gate starts the root task of the generated project', () => {
  const gate = createProjectBoundaryGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_PROJECT_BOUNDARY_DEV
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected project boundary gate to be a command gate.');
  }
  const context = {
    request: { options: { projectName: 'inventory-console' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
    },
  } as RunContext;

  assertEquals(gate.cwd(context), '/repo');
  assertEquals(gate.command(context), [
    'deno',
    'run',
    '--allow-all',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/probe-project-boundary-dev.ts',
    '/workspace/app',
  ]);
});

Deno.test('workers wait gate requires runtime startup evidence before behavior gates', () => {
  const gate = createRuntimeGates(DATABASE.SQLITE).find((entry) =>
    entry.id === GATE.RUNTIME_WAIT_WORKERS
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected workers wait gate to be a command gate.');
  }

  assertEquals(
    gate.command({
      project: {
        repoRoot: '/repo',
        projectRoot: '/workspace/app',
        appHost: '/workspace/app/aspire/apphost.mts',
      },
    } as RunContext),
    [
      'deno',
      'run',
      '--allow-read',
      '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/describe-follow.ts',
      'assert',
      '/workspace/app/.netscript/e2e/aspire-describe.ndjson',
      'workers',
    ],
  );
});

Deno.test('runtime gates enumerate every KV-backed first-party background runtime', () => {
  assertEquals(KV_BACKGROUND_RUNTIME_RESOURCES, [
    ASPIRE_RESOURCE.WORKERS,
    ASPIRE_RESOURCE.SAGAS,
    ASPIRE_RESOURCE.TRIGGERS,
  ]);
  assertEquals(KV_BACKGROUND_RUNTIME_WAIT_RESOURCES, [
    ASPIRE_RESOURCE.WORKERS_API,
    ASPIRE_RESOURCE.WORKERS,
    ASPIRE_RESOURCE.SAGAS_API,
    ASPIRE_RESOURCE.SAGAS,
    ASPIRE_RESOURCE.TRIGGERS_API,
    ASPIRE_RESOURCE.TRIGGERS,
  ]);

  const gates = createRuntimeGates(DATABASE.SQLITE);
  for (const resource of KV_BACKGROUND_RUNTIME_RESOURCES) {
    const gate = gates.find((entry) => entry.id === `runtime.wait.${resource}`);
    if (gate?.kind !== 'command') {
      throw new Error(`Expected a runtime wait gate for ${resource}.`);
    }

    const command = gate.command({
      project: {
        repoRoot: '/repo',
        projectRoot: '/workspace/app',
        appHost: '/workspace/app/aspire/apphost.mts',
      },
    } as RunContext);
    assertEquals(command.includes('assert'), true);
    assertEquals(command.includes(resource), true);
  }
});

Deno.test('AI chat route gate captures generated registry import failures', () => {
  const gate = createRuntimeBehaviorGates().find((entry) =>
    entry.id === GATE.BEHAVIOR_AI_CHAT_ROUTE
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected AI chat route gate to be a command gate.');
  }

  assertEquals(gate.outputMode, 'capture');
  assertEquals(gate.failureHint?.includes('captured stderr'), true);
});

Deno.test('runtime gates wait for main database resource when mysql is selected', () => {
  const gateIds = createRuntimeGates(DATABASE.MYSQL).map((entry) => entry.id);

  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MAIN), true);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_POSTGRES), false);
});

Deno.test('runtime gates skip database resource wait for sqlite', () => {
  const gateIds = createRuntimeGates(DATABASE.SQLITE).map((entry) => entry.id);

  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MAIN), false);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_POSTGRES), false);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MYSQL), false);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MSSQL), false);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_GARNET), true);
});

Deno.test('readiness fixture receives the selected database axis before Aspire starts', () => {
  for (const database of [DATABASE.POSTGRES, DATABASE.SQLITE, DATABASE.MYSQL, DATABASE.MSSQL]) {
    const gate = createRuntimeGates(database).find((entry) =>
      entry.id === GATE.RUNTIME_READINESS_FIXTURE
    );
    if (gate?.kind !== 'command') {
      throw new Error('Expected readiness fixture gate to be a command gate.');
    }
    const command = gate.command({
      project: { projectRoot: '/workspace/app' },
    } as RunContext);
    assertEquals(command.at(-2), '/workspace/app');
    assertEquals(command.at(-1), database);
  }
});

Deno.test('runtime service health gate asserts only the selected sqlite adapter', () => {
  const gate = createRuntimeBehaviorGates(DATABASE.SQLITE).find((entry) =>
    entry.id === GATE.BEHAVIOR_SERVICE_HEALTH
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected service health gate to be a command gate.');
  }

  const command = gate.command({
    project: { appHost: '/workspace/app/aspire/apphost.mts' },
  } as RunContext);

  assertEquals(command.at(-1), DATABASE.SQLITE);
  assertEquals(command[2].includes('health.checks'), true);
  assertEquals(command[2].includes('databaseChecks.length === 1'), true);
  assertEquals(command[2].includes('database:${expectedDatabase}'), true);
});

Deno.test('runtime gates wait for main database resource with extended timeout when mssql is selected', () => {
  const gateIds = createRuntimeGates(DATABASE.MSSQL).map((entry) => entry.id);

  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MAIN), true);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_POSTGRES), false);
  assertEquals(gateIds.includes(GATE.RUNTIME_WAIT_MYSQL), false);

  const gate = createRuntimeGates(DATABASE.MSSQL).find((entry) =>
    entry.id === GATE.RUNTIME_WAIT_MAIN
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected main database wait gate to be a command gate.');
  }

  assertEquals(
    gate.command({
      project: {
        repoRoot: '/repo',
        projectRoot: '/workspace/app',
        appHost: '/workspace/app/aspire/apphost.mts',
      },
    } as RunContext),
    [
      'deno',
      'run',
      '--allow-read',
      '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/describe-follow.ts',
      'assert',
      '/workspace/app/.netscript/e2e/aspire-describe.ndjson',
      'main',
      'main_listener',
    ],
  );

  const startGate = createRuntimeGates(DATABASE.MSSQL).find((entry) =>
    entry.id === GATE.RUNTIME_ASPIRE_START
  );
  if (startGate?.kind !== 'command') {
    throw new Error('Expected mssql Aspire start gate to be a command gate.');
  }
  assertEquals(
    startGate.command({
      request: { suiteId: 'scaffold.runtime', options: { projectName: 'generated' } },
      project: {
        repoRoot: '/repo',
        projectRoot: '/workspace/app',
        appHost: '/workspace/app/aspire/apphost.mts',
      },
    } as RunContext).at(-1),
    '600',
  );
});

Deno.test('runtime describe refreshes convergence evidence after database restart fallback', () => {
  const gate = createRuntimeGates(DATABASE.MSSQL).find((entry) =>
    entry.id === GATE.RUNTIME_ASPIRE_DESCRIBE
  );
  if (gate?.kind !== 'command') {
    throw new Error('Expected runtime describe gate to be a command gate.');
  }

  const command = gate.command({
    request: { options: { projectName: 'generated' } },
    project: {
      repoRoot: '/repo',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  } as RunContext);

  assertEquals(command.slice(0, 8), [
    'deno',
    'run',
    '--allow-env=ASPIRE_CLI_START_TIMEOUT',
    '--allow-read',
    '--allow-write',
    '--allow-run=aspire',
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/describe-follow.ts',
    'refresh',
  ]);
  assertEquals(command.at(-4), '/workspace/app/aspire/apphost.mts');
  assertEquals(command.at(-3), '/workspace/app/.netscript/e2e/aspire-describe.ndjson');
  assertEquals(command.at(-2)?.includes('main'), true);
  assertEquals(command.at(-1), '600');
});
