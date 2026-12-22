import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from '@std/assert';
import { delay } from '@std/async/delay';

import { generateRegisterInfrastructure } from '../../../../src/kernel/templates/aspire/helpers/register/generate-register-infrastructure.ts';
import { GATE, SCAFFOLD } from '../../../src/domain/cli-surface.ts';
import { DATABASE, PACKAGE_SOURCE, REPORT_FORMAT } from '../../../src/domain/extension-axes.ts';
import type { RunContext } from '../../../src/domain/run-context.ts';
import {
  createCredentialFaultPassword,
  CREDENTIAL_FAULT_DEPENDENT_RESOURCE,
  CREDENTIAL_FAULT_PROBE_DIR,
  CREDENTIAL_FAULT_PROBE_RESOURCE,
  injectCredentialFaultHealthCheck,
  prepareCredentialFaultFixture,
  TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY,
} from '../../../src/application/gates/scaffold/runtime/credential-fault-fixture.ts';
import { createCredentialReadinessGates } from '../../../src/application/gates/scaffold/runtime/credential-readiness-gates.ts';
import { injectListenerFaultHealthChecks } from '../../../src/application/gates/scaffold/runtime/prepare-readiness-fixture.ts';
import {
  assertConsumerConnectionStringsRedacted,
  assertDashboardApiHasNoSecrets,
  assertGeneratedHelpersHaveNoSecrets,
  assertHealthReportsHaveNoSecrets,
  assertMcpTranscriptHasNoSecrets,
  assertProcessDatabaseConnection,
} from '../../../src/application/gates/scaffold/runtime/credential-secret-surfaces.ts';
import {
  assertPrismaStudioDatabaseRead,
  verifyDashboardResourceDetailObservation,
} from '../../../src/application/gates/scaffold/runtime/dashboard-resource-masking.ts';
import {
  ASPIRE_WAIT_TIMEOUT_EXIT_CODE,
  assertBoundedWaitRejected,
  assertCredentialRejectionEvidence,
  assertCredentialResourceNotHealthy,
} from '../../../src/application/gates/scaffold/runtime/verify-credential-rejection.ts';

const REAL_PASSWORD = '5f0c2a9e8b7d4c3a1f6e5d4c3b2a1908';
const WRONG_PASSWORD = '0123456789abcdef0123456789abcdef';
const SECRETS = [REAL_PASSWORD, WRONG_PASSWORD];
const AUTH_DESCRIPTION =
  'postgres credential check failed: auth 28P01 (invalid_password) at localhost:54321 after 9 ms';

Deno.test('credential fault probe task stays alive for repeated Aspire health evaluations', async () => {
  const projectRoot = await Deno.makeTempDir();
  let probe: Deno.ChildProcess | undefined;
  let probeExited = false;
  try {
    await prepareCredentialFaultFixture(projectRoot, postgresInfrastructure());
    probe = new Deno.Command(Deno.execPath(), {
      args: ['task', 'start'],
      cwd: `${projectRoot}/${CREDENTIAL_FAULT_PROBE_DIR}`,
      stdin: 'null',
      stdout: 'null',
      stderr: 'null',
    }).spawn();
    const abort = new AbortController();
    try {
      const outcome = await Promise.race([
        probe.status.then((status) => {
          probeExited = true;
          return `exited ${status.code}`;
        }),
        delay(500, { signal: abort.signal }).then(() => 'running'),
      ]);
      assertEquals(outcome, 'running', 'the probe must keep active event-loop work');
    } finally {
      abort.abort();
    }
  } finally {
    if (probe) {
      if (!probeExited) probe.kill('SIGTERM');
      await probe.status;
    }
    await Deno.remove(projectRoot, { recursive: true });
  }
});

Deno.test('credential fault splice reuses the generated postgres_auth server binding', () => {
  const source = injectListenerFaultHealthChecks(postgresInfrastructure(), DATABASE.POSTGRES);
  const injected = injectCredentialFaultHealthCheck(source, WRONG_PASSWORD);
  const lines = injected.split('\n');
  const attachment = lines.findIndex((line) =>
    line.trim() === 'await db_0_server.withHealthCheck("postgres_auth");'
  );

  assertEquals(attachment > 0, true);
  assertStringIncludes(
    lines[attachment + 3],
    `builder.addHealthCheck('${TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY}', ` +
      `createPostgresCredentialReadinessCheck({ endpoint: () => db_0_server.getEndpoint('tcp'), ` +
      'password: credential_fault_password }));',
  );
  assertStringIncludes(
    lines[attachment + 4],
    `builder.addExecutable('${CREDENTIAL_FAULT_PROBE_RESOURCE}', 'deno', ` +
      '`${appHostDir}/.netscript/e2e/credential-fault-probe`',
  );
  assertStringIncludes(
    lines[attachment + 5],
    `await credential_fault_probe.withHealthCheck('${TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY}');`,
  );
  // The fault never touches the real database's checks.
  assertEquals(
    injected.split('\n').filter((line) =>
      line.includes('db_0_server.withHealthCheck') &&
      line.includes(TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY)
    ),
    [],
  );
  assertEquals(injected.includes(WRONG_PASSWORD), false);
  assertStringIncludes(injected, 'readCredentialFaultState');
  assertStringIncludes(injected, `builder.addExecutable('${CREDENTIAL_FAULT_DEPENDENT_RESOURCE}'`);
  assertStringIncludes(
    injected,
    'await credential_fault_dependent.waitFor(credential_fault_probe);',
  );
  assertStringIncludes(injected, 'appHostDir: string');
  assertStringIncludes(injected, 'createPostgresCredentialReadinessCheck,');
});

Deno.test('credential fault splice fails closed without exactly one postgres_auth marker', () => {
  const sqlite = generateRegisterInfrastructure({
    databases: {
      sqlite: { Enabled: true, Engine: 'Sqlite', DataPath: '.data/app.sqlite', Persistent: false },
    },
    caches: {},
  });
  assertThrows(
    () => injectCredentialFaultHealthCheck(sqlite, WRONG_PASSWORD),
    Error,
    'must attach postgres_auth once; found 0',
  );
  const injected = injectCredentialFaultHealthCheck(postgresInfrastructure(), WRONG_PASSWORD);
  assertThrows(
    () => injectCredentialFaultHealthCheck(injected, WRONG_PASSWORD),
    Error,
    'already registered',
  );
  assertThrows(
    () => injectCredentialFaultHealthCheck(postgresInfrastructure(), "x'); evil('"),
    Error,
    'lowercase hex token',
  );
  assertEquals(/^[0-9a-f]{32}$/.test(createCredentialFaultPassword()), true);
});

Deno.test('rejection evidence requires an auth-classified report beside a Healthy server', () => {
  const evidence = assertCredentialRejectionEvidence(snapshot(), SECRETS);

  assertEquals(evidence.rejected.status, 'Unhealthy');
  assertEquals(evidence.rejected.description, AUTH_DESCRIPTION);
  assertEquals(evidence.listener.status, 'Healthy');
  assertEquals(evidence.accepted.status, 'Healthy');
});

Deno.test('rejection evidence selects PostgreSQL beside its CLI tool and secret parameter', () => {
  const topology = JSON.parse(snapshot());
  topology.resources[0].name = 'postgres-f012abcd';
  topology.resources[0].displayName = 'postgres';
  topology.resources.unshift(
    { name: 'postgres-cli-command', displayName: 'postgres-cli', healthReports: {} },
    { name: 'postgres-password', displayName: 'postgres-password', healthReports: {} },
  );
  const evidence = assertCredentialRejectionEvidence(JSON.stringify(topology), SECRETS);
  assertEquals(evidence.listener.status, 'Healthy');
  assertEquals(evidence.accepted.status, 'Healthy');
});

Deno.test('rejection evidence does not borrow healthy reports from PostgreSQL sibling resources', () => {
  const topology = JSON.parse(snapshot());
  const postgres = topology.resources.find((resource: { name: string }) =>
    resource.name === 'postgres'
  );
  postgres.name = 'postgres-f012abcd';
  postgres.displayName = 'postgres';
  topology.resources.unshift({
    name: 'postgres-cli-command',
    displayName: 'postgres-cli',
    healthReports: postgres.healthReports,
  });
  postgres.healthReports = {};
  assertThrows(
    () => assertCredentialRejectionEvidence(JSON.stringify(topology), SECRETS),
    Error,
    'resource postgres health key postgres_listener was never published',
  );
});

Deno.test('rejection evidence requires PostgreSQL itself even if a sibling has healthy checks', () => {
  const topology = JSON.parse(snapshot());
  topology.resources[0].name = 'postgres-cli-command';
  topology.resources[0].displayName = 'postgres-cli';
  assertThrows(
    () => assertCredentialRejectionEvidence(JSON.stringify(topology), SECRETS),
    Error,
    'resource postgres was never published',
  );
});

Deno.test('rejection evidence refuses a non-auth failure or a degraded real server', () => {
  assertThrows(
    () =>
      assertCredentialRejectionEvidence(
        snapshot({
          rejectedDescription:
            'postgres credential check failed: listener ECONNREFUSED at localhost:54321 after 1 ms',
        }),
        SECRETS,
      ),
    Error,
    'not auth-classified',
  );
  assertThrows(
    () => assertCredentialRejectionEvidence(snapshot({ rejectedStatus: 'Healthy' }), SECRETS),
    Error,
    'expected Unhealthy',
  );
  assertThrows(
    () => assertCredentialRejectionEvidence(snapshot({ realAuthStatus: 'Unhealthy' }), SECRETS),
    Error,
    'postgres postgres_auth is Unhealthy',
  );
  assertThrows(
    () => assertCredentialRejectionEvidence(snapshot({ rejectedClass: 'listener' }), SECRETS),
    Error,
    'data.class is "listener"',
  );
});

Deno.test('#2259 raw aspire describe snapshot rejects secrets in environment, sibling, nested, and health fields', () => {
  for (const secret of SECRETS) {
    const envError = assertThrows(
      () =>
        assertCredentialRejectionEvidence(
          snapshot({ extraEnvironment: `Password=${secret}` }),
          SECRETS,
        ),
      Error,
      'aspire describe output contains credential',
    );
    assertEquals(envError.message.includes(secret), false);

    const healthError = assertThrows(
      () => assertCredentialRejectionEvidence(snapshot({ rejectedDescription: secret }), SECRETS),
      Error,
      'aspire describe output contains credential',
    );
    assertEquals(healthError.message.includes(secret), false);

    const nested = JSON.parse(snapshot());
    nested.resources.push({
      name: 'users',
      state: 'Running',
      properties: { connection: { uri: `postgres://postgres:${secret}@localhost:5432/app` } },
    });
    const siblingError = assertThrows(
      () => assertCredentialRejectionEvidence(JSON.stringify(nested), SECRETS),
      Error,
      'aspire describe output contains credential',
    );
    assertEquals(siblingError.message.includes(secret), false);
  }
});

Deno.test('scoped secret scan rejects each credential in helpers, all health evidence and MCP', async () => {
  const projectRoot = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${projectRoot}/aspire/.helpers/nested`, { recursive: true });
    for (const secret of SECRETS) {
      await Deno.writeTextFile(`${projectRoot}/aspire/.helpers/nested/probe.mts`, secret);
      const helperError = await assertRejects(
        () => assertGeneratedHelpersHaveNoSecrets(projectRoot, SECRETS),
        Error,
        'generated helper output contains credential',
      );
      assertEquals(helperError.message.includes(secret), false);
      for (const key of ['healthReports', 'healthChecks', 'healthCheckDescriptions']) {
        for (const field of ['description', 'data', 'exception']) {
          const healthError = assertThrows(
            () =>
              assertHealthReportsHaveNoSecrets({
                resources: [
                  { name: 'unselected-resource', [key]: { other_check: { [field]: secret } } },
                ],
              }, SECRETS),
            Error,
            'health evidence output contains credential',
          );
          assertEquals(healthError.message.includes(secret), false);
        }
      }
      const mcpError = assertThrows(
        () =>
          assertMcpTranscriptHasNoSecrets(
            [
              { direction: 'response', message: { result: { content: [{ text: secret }] } } },
            ],
            SECRETS,
          ),
        Error,
        'MCP list_resources output contains credential',
      );
      assertEquals(mcpError.message.includes(secret), false);
    }
    await Deno.writeTextFile(
      `${projectRoot}/aspire/.helpers/nested/probe.mts`,
      '// no literal secret',
    );
    await assertGeneratedHelpersHaveNoSecrets(projectRoot, SECRETS);
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
});

Deno.test('bounded wait maps Running Unhealthy to timeout 17, never resource failure 18', () => {
  assertEquals(ASPIRE_WAIT_TIMEOUT_EXIT_CODE, 17);
  assertBoundedWaitRejected(
    { code: 17, durationMs: 10_400, output: 'timed out' },
    SECRETS,
  );
  assertThrows(
    () => assertBoundedWaitRejected({ code: 0, durationMs: 50, output: '' }, SECRETS),
    Error,
    'exited 0, expected 17',
  );
  assertThrows(
    () =>
      assertBoundedWaitRejected(
        { code: 18, durationMs: 10_400, output: 'resource failed' },
        SECRETS,
      ),
    Error,
    'exited 18, expected 17',
  );
  assertThrows(
    () =>
      assertBoundedWaitRejected(
        { code: 17, durationMs: 10_000, output: `connection Password=${REAL_PASSWORD}` },
        SECRETS,
      ),
    Error,
    'aspire wait output contains credential #0',
  );
  assertBoundedWaitRejected({ code: 17, durationMs: 40_000, output: '' }, SECRETS);
  assertThrows(
    () => assertBoundedWaitRejected({ code: 17, durationMs: 40_001, output: '' }, SECRETS),
    Error,
    'for a 10s budget',
  );
});

Deno.test('wrong-credential probe and dependant reject even transient Healthy updates', () => {
  for (const name of [CREDENTIAL_FAULT_PROBE_RESOURCE, CREDENTIAL_FAULT_DEPENDENT_RESOURCE]) {
    const update = (
      healthStatus: string | null,
      healthReports = {},
      extra: Record<string, unknown> = {},
    ) => ({
      rawLine: '',
      resource: { name, healthStatus, healthReports, ...extra },
    });
    assertCredentialResourceNotHealthy(update(null), SECRETS);
    assertCredentialResourceNotHealthy(update('Unhealthy'), SECRETS);
    assertThrows(
      () => assertCredentialResourceNotHealthy(update('Healthy'), SECRETS),
      Error,
      'reported Healthy',
    );
    const error = assertThrows(
      () =>
        assertCredentialResourceNotHealthy(
          update('Unhealthy', {
            check: { description: WRONG_PASSWORD },
          }),
          SECRETS,
        ),
      Error,
      'aspire describe stream output contains credential',
    );
    assertEquals(error.message.includes(WRONG_PASSWORD), false);
    const envLeakError = assertThrows(
      () =>
        assertCredentialResourceNotHealthy(
          update('Unhealthy', {}, {
            environment: [`DATABASE_URL=postgres://postgres:${REAL_PASSWORD}@localhost:5432/app`],
          }),
          SECRETS,
        ),
      Error,
      'aspire describe stream output contains credential',
    );
    assertEquals(envLeakError.message.includes(REAL_PASSWORD), false);
  }
});

Deno.test('credential readiness gates wait on postgres_auth and run the rejection verifier', () => {
  const [accepted, rejected] = createCredentialReadinessGates();
  if (accepted.kind !== 'command' || rejected.kind !== 'command') {
    throw new Error('credential readiness gates must be command gates');
  }
  assertEquals(accepted.id, GATE.RUNTIME_HEALTH_CREDENTIAL_ACCEPTED);
  assertEquals(rejected.id, GATE.RUNTIME_HEALTH_CREDENTIAL_REJECTED);
  assertEquals(accepted.command(runContext()).slice(-4), [
    '/workspace/app/aspire/apphost.mts',
    'postgres',
    'postgres_auth',
    '300000',
  ]);
  assertEquals(rejected.command(runContext()).slice(-3), [
    '/repo/packages/cli/e2e/src/application/gates/scaffold/runtime/verify-credential-rejection.ts',
    '/workspace/app/aspire/apphost.mts',
    '/workspace/app',
  ]);
  assertEquals(rejected.command(runContext()).includes('--allow-all'), true);
  assertEquals(
    rejected.command(runContext()).includes('--unsafely-ignore-certificate-errors=localhost'),
    true,
  );
});

Deno.test('#2259 consumer connection masking checks users and prisma-studio in describe', () => {
  const validTopology = {
    resources: [
      {
        name: 'postgres-11111111',
        displayName: 'postgres',
        urls: [{ name: 'tcp', url: 'tcp://localhost:55432' }],
      },
      {
        name: 'users-22222222',
        displayName: 'users',
        state: 'Running',
        environment: {
          DATABASE_URL: null,
          POSTGRES_URI: null,
          ConnectionStrings__postgres: null,
        },
      },
      {
        name: 'prisma-studio-33333333',
        displayName: 'prisma-studio',
        state: 'Running',
        properties: { 'executable.pid': 4242 },
        environment: {
          DATABASE_URL: null,
          POSTGRES_URI: null,
          ConnectionStrings__postgres: null,
        },
      },
    ],
  };
  assertEquals(assertConsumerConnectionStringsRedacted(validTopology), {
    postgresPort: 55432,
    prismaStudioPid: 4242,
    usersResourceName: 'users-22222222',
    prismaStudioResourceName: 'prisma-studio-33333333',
    prismaStudioUrl: undefined,
  });

  const leakedUrl = structuredClone(validTopology);
  (leakedUrl.resources[1].environment as Record<string, string | null>).DATABASE_URL =
    'postgres://postgres:secret@localhost:55432/app';
  assertThrows(
    () => assertConsumerConnectionStringsRedacted(leakedUrl),
    Error,
    'users DATABASE_URL is not redacted',
  );

  const missingStudio = structuredClone(validTopology);
  missingStudio.resources.pop();
  assertThrows(
    () => assertConsumerConnectionStringsRedacted(missingStudio),
    Error,
    'omitted prisma-studio',
  );

  const stoppedStudio = structuredClone(validTopology);
  stoppedStudio.resources[2].state = 'Exited';
  assertThrows(
    () => assertConsumerConnectionStringsRedacted(stoppedStudio),
    Error,
    'expected "Running"',
  );
});

Deno.test('#2259 live process DB check supports URL and Npgsql dialects without echoing secrets', () => {
  const urlEnv = new Map([
    ['DATABASE_URL', `postgresql://postgres:${REAL_PASSWORD}@127.0.0.1:55432/app`],
    ['POSTGRES_URI', `postgresql://postgres:${REAL_PASSWORD}@127.0.0.1:55432/app`],
  ]);
  assertEquals(assertProcessDatabaseConnection(urlEnv, 55432, REAL_PASSWORD, 'prisma-studio'), {
    databaseName: 'app',
  });

  const npgsqlEnv = new Map([
    ['DATABASE_URL', `Host=127.0.0.1;Port=55432;Database=app;Password=${REAL_PASSWORD}`],
    ['POSTGRES_URI', `Host=127.0.0.1;Port=55432;Database=app;Password=${REAL_PASSWORD}`],
  ]);
  assertEquals(assertProcessDatabaseConnection(npgsqlEnv, 55432, REAL_PASSWORD, 'prisma-studio'), {
    databaseName: 'app',
  });

  assertThrows(
    () =>
      assertProcessDatabaseConnection(
        new Map([
          ['DATABASE_URL', `postgresql://postgres:${REAL_PASSWORD}@127.0.0.1:55432/app`],
          ['POSTGRES_URI', `postgresql://postgres:${REAL_PASSWORD}@127.0.0.1:55432/other_db`],
        ]),
        55432,
        REAL_PASSWORD,
        'prisma-studio',
      ),
    Error,
    'targeted different databases',
  );

  const wrongPortError = assertThrows(
    () => assertProcessDatabaseConnection(urlEnv, 5432, REAL_PASSWORD, 'prisma-studio'),
    Error,
    '55432',
  );
  assertEquals(wrongPortError.message.includes(REAL_PASSWORD), false);

  const wrongSecretError = assertThrows(
    () => assertProcessDatabaseConnection(urlEnv, 55432, WRONG_PASSWORD, 'prisma-studio'),
    Error,
    'did not match expected credential',
  );
  assertEquals(wrongSecretError.message.includes(REAL_PASSWORD), false);
  assertEquals(wrongSecretError.message.includes(WRONG_PASSWORD), false);
});

Deno.test('#2259 dashboard API scanner checks resources and logs contracts and rejects leaked secrets', async () => {
  const visited: string[] = [];
  const validResources = [{ name: 'users', instanceId: 'u1', hasLogs: true }];
  const validLogs = { data: { resourceLogs: [] }, totalCount: 0, returnedCount: 0 };
  const clean = await assertDashboardApiHasNoSecrets(
    'https://localhost:18888/?t=token',
    SECRETS,
    () => (path) => {
      visited.push(path);
      return Promise.resolve(
        new Response(JSON.stringify(path === 'resources' ? validResources : validLogs), {
          status: 200,
        }),
      );
    },
  );
  assertEquals(clean, ['resources', 'logs']);
  assertEquals(visited, ['resources', 'logs']);

  await assertRejects(
    () =>
      assertDashboardApiHasNoSecrets(
        'https://localhost:18888/?t=token',
        SECRETS,
        () => () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
      ),
    Error,
    'omitted target resource users',
  );
  await assertRejects(
    () =>
      assertDashboardApiHasNoSecrets(
        'https://localhost:18888/?t=token',
        SECRETS,
        () => (path) =>
          Promise.resolve(
            new Response(JSON.stringify(path === 'resources' ? [] : validLogs), { status: 200 }),
          ),
      ),
    Error,
    'omitted target resource users',
  );
  await assertRejects(
    () =>
      assertDashboardApiHasNoSecrets(
        'https://localhost:18888/?t=token',
        SECRETS,
        () => (path) =>
          Promise.resolve(
            new Response(JSON.stringify(path === 'resources' ? validResources : { ok: true }), {
              status: 200,
            }),
          ),
      ),
    Error,
    'omitted resourceLogs payload',
  );

  for (const leakPath of ['resources', 'logs'] as const) {
    const leakError = await assertRejects(
      () =>
        assertDashboardApiHasNoSecrets(
          'https://localhost:18888/?t=token',
          SECRETS,
          () => (path) =>
            Promise.resolve(
              new Response(
                path === leakPath
                  ? `postgres:${REAL_PASSWORD}`
                  : JSON.stringify(path === 'resources' ? validResources : validLogs),
                { status: 200 },
              ),
            ),
        ),
      Error,
      `aspire dashboard api (${leakPath}) output contains credential #0`,
    );
    assertEquals(leakError.message.includes(REAL_PASSWORD), false);
  }
});

Deno.test('#2259 Prisma Studio /bff read proves live DB query success and rejects failures or leaks', async () => {
  const receipt = await assertPrismaStudioDatabaseRead(
    'http://127.0.0.1:5555',
    SECRETS,
    {
      expectedDatabaseName: 'postgres',
      fetchImpl: () =>
        Promise.resolve(
          new Response(
            JSON.stringify([null, [{ database_name: 'postgres', name: 'Seed User' }]]),
            { status: 200 },
          ),
        ),
      timeoutMs: 0,
      delayMs: 0,
    },
  );
  assertEquals(receipt, {
    url: 'http://127.0.0.1:5555',
    databaseName: 'postgres',
    sampledRecordName: 'Seed User',
  });

  await assertRejects(
    () =>
      assertPrismaStudioDatabaseRead('http://127.0.0.1:5555', SECRETS, {
        expectedDatabaseName: 'postgres',
        fetchImpl: () =>
          Promise.resolve(
            new Response(
              JSON.stringify([null, [{
                database_name: 'unrelated-scaffold-db',
                name: 'Seed User',
              }]]),
              { status: 200 },
            ),
          ),
        timeoutMs: 0,
        delayMs: 0,
      }),
    Error,
    'unexpected database',
  );
  await assertRejects(
    () =>
      assertPrismaStudioDatabaseRead('http://127.0.0.1:5555', SECRETS, {
        expectedDatabaseName: 'postgres',
        fetchImpl: () => Promise.resolve(new Response(JSON.stringify([null, []]), { status: 200 })),
        timeoutMs: 0,
        delayMs: 0,
      }),
    Error,
    'zero rows',
  );
  await assertRejects(
    () =>
      assertPrismaStudioDatabaseRead('http://127.0.0.1:5555', SECRETS, {
        expectedDatabaseName: 'postgres',
        fetchImpl: () =>
          Promise.resolve(
            new Response(JSON.stringify([{ message: 'relation missing' }]), { status: 200 }),
          ),
        timeoutMs: 0,
        delayMs: 0,
      }),
    Error,
    'SQL error: relation missing',
  );
  const leakErr = await assertRejects(
    () =>
      assertPrismaStudioDatabaseRead('http://127.0.0.1:5555', SECRETS, {
        expectedDatabaseName: 'postgres',
        fetchImpl: () =>
          Promise.resolve(new Response(`postgres:${REAL_PASSWORD}`, { status: 200 })),
        timeoutMs: 0,
        delayMs: 0,
      }),
    Error,
    'prisma-studio bff output contains credential',
  );
  assertEquals(leakErr.message.includes(REAL_PASSWORD), false);
});

Deno.test('#2259 dashboard resource detail observation parameterizes target URI env key for main', () => {
  const mainRows = [
    { name: 'ConnectionStrings__main', valueText: '••••••••', masked: true },
    { name: 'DATABASE_URL', valueText: '••••••••', masked: true },
    { name: 'MAIN_URI', valueText: '••••••••', masked: true },
  ];
  assertEquals(
    verifyDashboardResourceDetailObservation(
      {
        resourceName: 'users-99999999',
        html: '<div>••••••••</div>',
        text: 'DATABASE_URL •••••••• MAIN_URI ••••••••',
        envRows: mainRows,
      },
      'users-99999999',
      SECRETS,
      { target: 'main' },
    ),
    ['DATABASE_URL', 'MAIN_URI', 'ConnectionStrings__main'],
  );
  assertThrows(
    () =>
      verifyDashboardResourceDetailObservation(
        {
          resourceName: 'users-99999999',
          html: '<div/>',
          text: 'x',
          envRows: mainRows.slice(0, 2),
        },
        'users-99999999',
        SECRETS,
        { target: 'main' },
      ),
    Error,
    'omitted MAIN_URI',
  );
});

Deno.test('#2259 dashboard resource detail observation requires exact target and masked connection rows', () => {
  const validRows = [
    { name: 'ConnectionStrings__postgres', valueText: '••••••••', masked: true },
    { name: 'DATABASE_URL', valueText: '••••••••', masked: true },
    { name: 'POSTGRES_URI', valueText: '••••••••', masked: true },
  ];
  assertEquals(
    verifyDashboardResourceDetailObservation(
      {
        resourceName: 'users-22222222',
        html: '<div>••••••••</div>',
        text: 'DATABASE_URL ••••••••',
        envRows: validRows,
      },
      'users-22222222',
      SECRETS,
    ),
    ['DATABASE_URL', 'POSTGRES_URI', 'ConnectionStrings__postgres'],
  );

  assertThrows(
    () =>
      verifyDashboardResourceDetailObservation(
        { resourceName: 'wrong-resource', html: '<div/>', text: 'x', envRows: validRows },
        'users-22222222',
        SECRETS,
      ),
    Error,
    'aspire dashboard detail resource',
  );
  assertThrows(
    () =>
      verifyDashboardResourceDetailObservation(
        {
          resourceName: 'prisma-studio-33333333',
          html: '<div/>',
          text: 'x',
          envRows: validRows.slice(0, 2),
        },
        'prisma-studio-33333333',
        SECRETS,
      ),
    Error,
    'omitted POSTGRES_URI',
  );
  assertThrows(
    () =>
      verifyDashboardResourceDetailObservation(
        {
          resourceName: 'prisma-studio-33333333',
          html: '<div/>',
          text: 'x',
          envRows: [
            validRows[0],
            { name: 'DATABASE_URL', valueText: '••••••••', masked: false },
            validRows[2],
          ],
        },
        'prisma-studio-33333333',
        SECRETS,
      ),
    Error,
    'did not mask DATABASE_URL',
  );
  const leakHtmlErr = assertThrows(
    () =>
      verifyDashboardResourceDetailObservation(
        {
          resourceName: 'users-22222222',
          html: `<span data-tooltip="postgres://postgres:${REAL_PASSWORD}@localhost/app"></span>`,
          text: 'ok',
          envRows: validRows,
        },
        'users-22222222',
        SECRETS,
      ),
    Error,
    'contains credential #0',
  );
  assertEquals(leakHtmlErr.message.includes(REAL_PASSWORD), false);
});

function postgresInfrastructure(): string {
  return generateRegisterInfrastructure({
    databases: {
      postgres: { Enabled: true, Engine: 'Postgres', Mode: 'Container', Persistent: false },
    },
    caches: { garnet: { Enabled: true, Engine: 'Garnet', Mode: 'Container' } },
    primaryDatabase: 'postgres',
    primaryCache: 'garnet',
  });
}

function snapshot(overrides: {
  readonly rejectedStatus?: string;
  readonly rejectedDescription?: string;
  readonly rejectedClass?: string;
  readonly realAuthStatus?: string;
  readonly extraEnvironment?: string;
} = {}): string {
  return JSON.stringify({
    resources: [
      {
        name: 'postgres',
        state: 'Running',
        healthStatus: 'Healthy',
        environment: overrides.extraEnvironment ? [overrides.extraEnvironment] : [],
        healthReports: {
          postgres_listener: { status: 'Healthy', description: 'postgres listener ready' },
          postgres_auth: {
            status: overrides.realAuthStatus ?? 'Healthy',
            description: 'postgres credentials accepted on localhost:54321',
          },
        },
      },
      {
        name: CREDENTIAL_FAULT_PROBE_RESOURCE,
        state: 'Running',
        healthStatus: 'Unhealthy',
        healthReports: {
          [TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY]: {
            status: overrides.rejectedStatus ?? 'Unhealthy',
            description: overrides.rejectedDescription ?? AUTH_DESCRIPTION,
            ...(overrides.rejectedClass ? { data: { class: overrides.rejectedClass } } : {}),
          },
        },
      },
    ],
  });
}

function runContext(): RunContext {
  return {
    request: {
      suiteId: SCAFFOLD.RUNTIME,
      options: {
        repoRoot: '/repo',
        cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
        smokeRoot: '/workspace',
        projectName: 'app',
        database: DATABASE.POSTGRES,
        packageSource: PACKAGE_SOURCE.LOCAL,
        plugins: [],
        samples: true,
        cache: true,
        cleanup: true,
        format: REPORT_FORMAT.PRETTY,
        commandTimeoutMs: 900_000,
        httpTimeoutMs: 30_000,
      },
    },
    project: {
      repoRoot: '/repo',
      cliEntrypoint: 'packages/cli/bin/netscript-dev.ts',
      smokeRoot: '/workspace',
      projectName: 'app',
      projectRoot: '/workspace/app',
      appHost: '/workspace/app/aspire/apphost.mts',
    },
  };
}

Deno.test('parameterized #1726 helpers support Drizzle target=main with RoleScoped and no prisma-studio', () => {
  const drizzleInfra = generateRegisterInfrastructure({
    databases: {
      main: {
        Enabled: true,
        Engine: 'Postgres',
        Mode: 'Container',
        DatabaseName: 'demo-db',
        Persistent: true,
        DataPath: '.data/main',
        AutoMigrate: 'on-start',
        AutoSeed: 'on-empty',
        RoleScoped: true,
      },
    },
    caches: {},
  });
  const injected = injectCredentialFaultHealthCheck(drizzleInfra, WRONG_PASSWORD, 'main');
  assertStringIncludes(injected, 'await db_0_server.withHealthCheck("main_auth");');
  assertStringIncludes(injected, TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY);

  const mainTopology = {
    resources: [
      {
        name: 'main',
        state: 'Running',
        urls: ['tcp://127.0.0.1:54399'],
        healthReports: {
          main_listener: { status: 'Healthy', description: 'postgres listener ready' },
          main_auth: { status: 'Healthy', description: 'postgres credentials accepted' },
        },
      },
      {
        name: CREDENTIAL_FAULT_PROBE_RESOURCE,
        state: 'Running',
        healthReports: {
          [TEST_ONLY_POSTGRES_AUTH_REJECTED_KEY]: {
            status: 'Unhealthy',
            description: AUTH_DESCRIPTION,
            data: { class: 'auth' },
          },
        },
      },
      {
        name: 'users',
        state: 'Running',
        properties: { 'executable.pid': 4242 },
        environment: {
          DATABASE_URL: null,
          MAIN_URI: null,
          ConnectionStrings__main: null,
        },
      },
    ],
  };

  const evidence = assertCredentialRejectionEvidence(JSON.stringify(mainTopology), SECRETS, 'main');
  assertEquals(evidence.accepted.healthCheckKey, 'main_auth');
  assertEquals(evidence.listener.healthCheckKey, 'main_listener');

  const redacted = assertConsumerConnectionStringsRedacted(mainTopology, {
    target: 'main',
    hasPrismaStudio: false,
  });
  assertEquals(redacted.postgresPort, 54399);
  assertEquals(redacted.usersPid, 4242);

  const runtimePwd = 'abcdef0123456789abcdef0123456789';
  const okEnv = new Map([
    ['DATABASE_URL', `postgresql://netscript_tenant_runtime:${runtimePwd}@127.0.0.1:54399/demo-db`],
    ['MAIN_URI', `postgresql://netscript_tenant_runtime:${runtimePwd}@127.0.0.1:54399/demo-db`],
  ]);
  const verified = assertProcessDatabaseConnection(okEnv, 54399, runtimePwd, 'users', {
    target: 'main',
    expectedRole: 'netscript_tenant_runtime',
    forbiddenRole: 'postgres',
  });
  assertEquals(verified.databaseName, 'demo-db');
  assertEquals(verified.username, 'netscript_tenant_runtime');

  const badSuperuserEnv = new Map([
    ['DATABASE_URL', `postgresql://postgres:${runtimePwd}@127.0.0.1:54399/demo-db`],
    ['MAIN_URI', `postgresql://postgres:${runtimePwd}@127.0.0.1:54399/demo-db`],
  ]);
  assertThrows(
    () =>
      assertProcessDatabaseConnection(badSuperuserEnv, 54399, runtimePwd, 'users', {
        target: 'main',
        expectedRole: 'netscript_tenant_runtime',
        forbiddenRole: 'postgres',
      }),
    Error,
    'did not match expected role "netscript_tenant_runtime"',
  );

  const gates = createCredentialReadinessGates({
    target: 'main',
    roleScoped: true,
    hasPrismaStudio: false,
  });
  assertEquals(gates.length, 2);
  assertEquals(gates[0].id, GATE.RUNTIME_HEALTH_CREDENTIAL_ACCEPTED);
  assertStringIncludes(gates[0].title, 'main_auth');
});
