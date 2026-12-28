import { assert, assertEquals, assertRejects } from '@std/assert';
import {
  ASPIRE_MCP_BASELINE_TOOLS,
  ASPIRE_MCP_DASHBOARD_GATED_CALLS,
  ASPIRE_MCP_DASHBOARD_TOOLS,
  ASPIRE_MCP_DOCUMENTED_UNOBSERVED,
  ASPIRE_MCP_EXPECTED_TOOLS,
  ASPIRE_MCP_SMOKE_OUTER_TIMEOUT_MS,
  ASPIRE_MCP_SMOKE_TIMEOUTS,
  type AspireMcpSmokeDependencies,
  type AspireMcpSmokeReceipt,
  type AspireMcpTransport,
  createAspireMcpSmokeGate,
  diffAspireMcpTools,
  runAspireMcpSmoke,
} from '../../../src/application/gates/scaffold/aspire-mcp-smoke.ts';
import { parseConsoleLogsText } from '../../../src/application/gates/scaffold/aspire-mcp/stdio-transport.ts';
import {
  emptyOrNotFound,
  logCount,
} from '../../../src/application/gates/scaffold/aspire-mcp/evidence.ts';

interface RecordedFixture {
  readonly initialize: { readonly serverInfo: { readonly name: string; readonly version: string } };
  readonly tools: readonly string[];
  readonly apphosts: unknown;
  readonly doctor: unknown;
  readonly resources: unknown;
  readonly usersConsole: unknown;
  readonly excludedConsole: unknown;
  readonly structuredLogs: unknown;
  readonly dashboardTools: readonly string[];
  readonly transcript: readonly unknown[];
}

interface PersistedEvidence {
  readonly receipt: AspireMcpSmokeReceipt;
  readonly transcriptEntries: readonly unknown[];
}

const fixture: RecordedFixture = JSON.parse(
  await Deno.readTextFile(
    new URL('../../fixtures/aspire-17.0.0-mcp-recorded.json', import.meta.url),
  ),
);

const DASHBOARD_UNAVAILABLE_MESSAGE =
  'The Aspire Dashboard is not available in the running AppHost. The dashboard must be enabled to use MCP tools. Ensure your AppHost is configured with the dashboard enabled (this is the default configuration).';

function toolCallError(code: number, message: string): Error {
  return new Error(`tools/call failed: ${JSON.stringify({ code, message })}`);
}

function transport(
  tools: readonly string[],
  calls: Readonly<Record<string, unknown>>,
  transcript: readonly unknown[] = fixture.transcript,
): AspireMcpTransport {
  return {
    initialize: () => Promise.resolve(fixture.initialize.serverInfo),
    listTools: () => Promise.resolve(tools),
    callTool: (name, args = {}) => {
      const resourceName = Reflect.get(args, 'resourceName');
      const keyed = typeof resourceName === 'string' ? calls[`${name}:${resourceName}`] : undefined;
      const result = keyed ?? calls[name];
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
    close: () => Promise.resolve({ code: 0, signal: null, graceful: true }),
    transcript: () => transcript,
  };
}

function dependencies(
  primary: AspireMcpTransport,
  dashboard: AspireMcpTransport,
  persisted: PersistedEvidence[] = [],
): AspireMcpSmokeDependencies {
  let index = 0;
  return {
    createTransport: () => Promise.resolve(index++ === 0 ? primary : dashboard),
    describeResources: () => Promise.resolve(['postgres', 'fixture-web', 'users', 'postgres-cli']),
    persist: (receipt, transcriptEntries) => {
      persisted.push({ receipt, transcriptEntries });
      return Promise.resolve();
    },
    now: () => new Date('2026-08-30T00:00:00.000Z'),
    timeouts: {
      initializeMs: 30_000,
      toolsListMs: 10_000,
      toolCallMs: 30_000,
      wholeGateMs: 120_000,
    },
  };
}

function input(secret = 'fixture-secret-never-persist'): Parameters<typeof runAspireMcpSmoke>[0] {
  return {
    cliVersion: '17.0.0+2d325b13',
    scaffoldPin: '17.0.0',
    entryPoint: {
      source: '.mcp.json',
      command: 'aspire',
      args: ['agent', 'mcp'],
      cwd: '/workspace/fixture',
    },
    appHostPath: '/workspace/fixture/aspire/apphost.mts',
    dashboardUrl: 'https://localhost:18888/?t=raw-dashboard-token',
    database: 'postgres',
    appResource: 'fixture-web',
    serviceResource: 'users',
    secretValues: [secret],
    transcript: 'agent.aspire-mcp-smoke.transcript.jsonl',
  };
}

function passingPrimary(
  secret = 'fixture-secret-never-persist',
  doctor: unknown = fixture.doctor,
): AspireMcpTransport {
  return transport(
    fixture.tools,
    {
      list_apphosts: fixture.apphosts,
      doctor,
      list_resources: fixture.resources,
      'list_console_logs:postgres-cli': fixture.excludedConsole,
      'list_console_logs:users': fixture.usersConsole,
      list_structured_logs: fixture.structuredLogs,
    },
    [...fixture.transcript, { secretObserved: false, literal: secret.replaceAll(/./g, '*') }],
  );
}

function doctorResult(status: string, currentVersion = '17.0.0', failed = 0): unknown {
  return {
    checks: [{
      name: 'cli-version',
      status,
      metadata: { currentVersion, latestVersion: '17.1.0' },
    }],
    summary: { passed: 6, warnings: status === 'warning' ? 1 : 0, failed },
  };
}

Deno.test('doctor update advisory preserves the pinned CLI and the warning receipt', async () => {
  const receipt = await runAspireMcpSmoke(
    input(),
    dependencies(
      passingPrimary(undefined, doctorResult('warning')),
      transport(fixture.dashboardTools, {}),
    ),
  );
  assertEquals(receipt.doctor.cliVersion, 'warning');
  assertEquals(receipt.doctor.currentVersion, '17.0.0');
  assertEquals(receipt.doctor.summary.failed, 0);
});

for (
  const [name, status, version, failed, message] of [
    ['failed CLI', 'fail', '17.0.0', 0, 'cli-version'],
    ['unknown CLI status', 'unknown', '17.0.0', 0, 'cli-version'],
    ['wrong CLI pin', 'warning', '17.1.0', 0, 'doctor currentVersion'],
    ['failed environment check', 'warning', '17.0.0', 1, 'reported failed checks'],
  ] as const
) {
  Deno.test(`doctor rejects ${name} despite update-advisory handling`, async () => {
    await assertRejects(
      () =>
        runAspireMcpSmoke(
          input(),
          dependencies(
            passingPrimary(undefined, doctorResult(status, version, failed)),
            transport(fixture.dashboardTools, {}),
          ),
        ),
      Error,
      message,
    );
  });
}

Deno.test('Aspire MCP expected set is the ratified 15-tool 17.0.0 baseline', () => {
  assertEquals(ASPIRE_MCP_BASELINE_TOOLS.length, 15);
  assertEquals(ASPIRE_MCP_EXPECTED_TOOLS.length, 15);
  assert(ASPIRE_MCP_EXPECTED_TOOLS.includes('wait_for_resources'));
  assert(ASPIRE_MCP_EXPECTED_TOOLS.includes('refresh_tools'));
  assertEquals(ASPIRE_MCP_EXPECTED_TOOLS.includes('get_integration_docs'), false);
  assertEquals(ASPIRE_MCP_DOCUMENTED_UNOBSERVED, ['get_integration_docs']);
  assertEquals(ASPIRE_MCP_DASHBOARD_GATED_CALLS, [
    'list_resources',
    'list_console_logs',
    'list_structured_logs',
    'list_traces',
    'list_trace_structured_logs',
  ]);
  assertEquals(
    diffAspireMcpTools(ASPIRE_MCP_EXPECTED_TOOLS, ASPIRE_MCP_BASELINE_TOOLS),
    { added: [], removed: [] },
  );
});

Deno.test('Aspire MCP smoke records the exact baseline delta and both-tier visibility contract', async () => {
  const receipt = await runAspireMcpSmoke(
    input(),
    dependencies(
      passingPrimary(),
      transport(fixture.dashboardTools, {}),
    ),
  );
  assertEquals(receipt.toolsMissing, []);
  assertEquals(receipt.baselineDiff, { added: [], removed: [] });
  assertEquals(receipt.documentedUnobserved, ['get_integration_docs']);
  assertEquals(receipt.documentedUnobservedObserved, []);
  assertEquals(receipt.dashboardOnlyTools, ASPIRE_MCP_DASHBOARD_TOOLS);
  assertEquals(receipt.visibility.expectedVisible, ['postgres', 'fixture-web', 'users']);
  assertEquals(receipt.visibility.expectedMcpExcluded, ['postgres-cli']);
  assertEquals(receipt.visibility.observedMcpExcluded, ['postgres-cli']);
  assertEquals(receipt.visibility.describeListsExcluded, true);
  assertEquals(receipt.visibility.ok, true);
  assertEquals(receipt.structuredLogs, {
    entryCount: 0,
    isError: false,
    dashboardAvailable: true,
  });
});

Deno.test('Aspire MCP smoke documents the exact list_resources dashboard degradation', async () => {
  const persisted: PersistedEvidence[] = [];
  const receipt = await runAspireMcpSmoke(
    input(),
    dependencies(
      transport(fixture.tools, {
        list_apphosts: fixture.apphosts,
        doctor: fixture.doctor,
        list_resources: toolCallError(-32603, DASHBOARD_UNAVAILABLE_MESSAGE),
      }),
      transport(fixture.dashboardTools, {}),
      persisted,
    ),
  );
  assertEquals(persisted.length, 1);
  assertEquals(receipt.toolsMissing, []);
  assertEquals(receipt.baselineDiff, { added: [], removed: [] });
  assertEquals(receipt.dashboardOnlyTools, ASPIRE_MCP_DASHBOARD_TOOLS);
  assertEquals(receipt.redaction.plaintextLeak, false);
  assertEquals(receipt.dashboardDegradation, {
    documented: true,
    tool: 'list_resources',
  });
  assertEquals(receipt.structuredLogs, {
    entryCount: null,
    isError: true,
    dashboardAvailable: false,
  });
});

Deno.test('Aspire MCP smoke documents the exact structured-log dashboard degradation', async () => {
  const receipt = await runAspireMcpSmoke(
    input(),
    dependencies(
      transport(fixture.tools, {
        list_apphosts: fixture.apphosts,
        doctor: fixture.doctor,
        list_resources: fixture.resources,
        'list_console_logs:postgres-cli': fixture.excludedConsole,
        'list_console_logs:users': fixture.usersConsole,
        list_structured_logs: toolCallError(-32603, DASHBOARD_UNAVAILABLE_MESSAGE),
      }),
      transport(fixture.dashboardTools, {}),
    ),
  );
  assertEquals(receipt.visibility.ok, true);
  assertEquals(receipt.redaction, { secretParamsNull: true, plaintextLeak: false });
  assertEquals(receipt.structuredLogs.dashboardAvailable, false);
  assertEquals(receipt.dashboardDegradation, {
    documented: true,
    tool: 'list_structured_logs',
  });
});

for (
  const [name, error] of [
    [
      'truncated message',
      toolCallError(
        -32603,
        'The Aspire Dashboard is not available in the running AppHost. The dashboard must be enabled to use MCP tools.',
      ),
    ],
    [
      'changed suffix',
      toolCallError(
        -32603,
        `${DASHBOARD_UNAVAILABLE_MESSAGE} Retry later.`,
      ),
    ],
    ['wrong code', toolCallError(-32602, DASHBOARD_UNAVAILABLE_MESSAGE)],
  ] as const
) {
  Deno.test(`Aspire MCP smoke fails closed for dashboard ${name}`, async () => {
    const persisted: PersistedEvidence[] = [];
    await assertRejects(
      () =>
        runAspireMcpSmoke(
          input(),
          dependencies(
            transport(fixture.tools, {
              list_apphosts: fixture.apphosts,
              doctor: fixture.doctor,
              list_resources: error,
            }),
            transport(fixture.dashboardTools, {}),
            persisted,
          ),
        ),
      Error,
    );
    assertEquals(persisted.length, 1);
    assertEquals(persisted[0].receipt.dashboardDegradation, {
      documented: false,
      tool: null,
    });
  });
}

Deno.test('Aspire MCP smoke fails exact dashboard payload on a non-dashboard tool', async () => {
  const persisted: PersistedEvidence[] = [];
  await assertRejects(
    () =>
      runAspireMcpSmoke(
        input(),
        dependencies(
          transport(fixture.tools, {
            list_apphosts: fixture.apphosts,
            doctor: toolCallError(-32603, DASHBOARD_UNAVAILABLE_MESSAGE),
          }),
          transport(fixture.dashboardTools, {}),
          persisted,
        ),
      ),
    Error,
    DASHBOARD_UNAVAILABLE_MESSAGE,
  );
  assertEquals(persisted.length, 1);
  assertEquals(persisted[0].receipt.dashboardDegradation, {
    documented: false,
    tool: null,
  });
});

Deno.test('Aspire MCP smoke rejects a different structured-log error', async () => {
  await assertRejects(
    () =>
      runAspireMcpSmoke(
        input(),
        dependencies(
          transport(fixture.tools, {
            list_apphosts: fixture.apphosts,
            doctor: fixture.doctor,
            list_resources: fixture.resources,
            'list_console_logs:postgres-cli': fixture.excludedConsole,
            'list_console_logs:users': fixture.usersConsole,
            list_structured_logs: new Error(
              'tools/call failed: {"code":-32603,"message":"different internal error"}',
            ),
          }),
          transport(fixture.dashboardTools, {}),
        ),
      ),
    Error,
    'different internal error',
  );
});

Deno.test('Aspire MCP outer timeout leaves room to persist an inner-deadline receipt', () => {
  assert(ASPIRE_MCP_SMOKE_OUTER_TIMEOUT_MS > ASPIRE_MCP_SMOKE_TIMEOUTS.wholeGateMs);
  assert(
    ASPIRE_MCP_SMOKE_OUTER_TIMEOUT_MS >
      ASPIRE_MCP_SMOKE_TIMEOUTS.initializeMs + ASPIRE_MCP_SMOKE_TIMEOUTS.toolsListMs +
        ASPIRE_MCP_SMOKE_TIMEOUTS.toolCallMs,
  );
});

Deno.test('durable wrapper budget exceeds the inner whole-gate deadline', async () => {
  const wrapper = await Deno.readTextFile(
    new URL('../../../../../../.llm/tools/gates/run-aspire-mcp-smoke.ts', import.meta.url),
  );
  assert(wrapper.includes("'--timeout-ms',\n    '140000'"));
  assert(140_000 > ASPIRE_MCP_SMOKE_TIMEOUTS.wholeGateMs);
});

Deno.test('missing required baseline tool fails and preserves the observation', async () => {
  const persisted: PersistedEvidence[] = [];
  await assertRejects(
    () =>
      runAspireMcpSmoke(
        input(),
        dependencies(
          transport(fixture.tools.filter((name) => name !== 'refresh_tools'), {
            list_apphosts: fixture.apphosts,
            doctor: fixture.doctor,
          }),
          transport([], {}),
          persisted,
        ),
      ),
    Error,
    'refresh_tools',
  );
  assertEquals(persisted.length, 1);
  const receipt = persisted[0].receipt;
  assertEquals(receipt.toolsObserved.length, 14);
  assertEquals(receipt.toolsMissing, ['refresh_tools']);
  assertEquals(receipt.toolsExtra, []);
  assertEquals(receipt.baselineDiff, { added: [], removed: ['refresh_tools'] });
  assertEquals(receipt.serverInfo, fixture.initialize.serverInfo);
  assertEquals(receipt.doctor.summary, { passed: 6, warnings: 4, failed: 0 });
});

Deno.test('documented-unobserved tool appearance is informational', async () => {
  const receipt = await runAspireMcpSmoke(
    input(),
    dependencies(
      transport([...fixture.tools, 'get_integration_docs'], {
        list_apphosts: fixture.apphosts,
        doctor: fixture.doctor,
        list_resources: fixture.resources,
        'list_console_logs:postgres-cli': fixture.excludedConsole,
        'list_console_logs:users': fixture.usersConsole,
        list_structured_logs: fixture.structuredLogs,
      }),
      transport(fixture.dashboardTools, {}),
    ),
  );
  assertEquals(receipt.toolsMissing, []);
  assertEquals(receipt.toolsExtra, ['get_integration_docs']);
  assertEquals(receipt.documentedUnobservedObserved, ['get_integration_docs']);
});

Deno.test('Aspire MCP smoke proves parameter redaction across 17.0.0 omitted fields and rejects leaks', async () => {
  const receipt = await runAspireMcpSmoke(
    input(),
    dependencies(passingPrimary(), transport(fixture.dashboardTools, {})),
  );
  assertEquals(receipt.redaction, { secretParamsNull: true, plaintextLeak: false });
  assertEquals(JSON.stringify(receipt).includes('fixture-secret-never-persist'), false);
  assertEquals(receipt.entryPoint.cwd.includes('raw-dashboard-token'), false);

  const legacyNullResources = [
    { display_name: 'postgres' },
    { display_name: 'fixture-web' },
    { display_name: 'users' },
    {
      display_name: 'postgres-password',
      resource_type: 'Parameter',
      properties: { Value: null },
      environment: {},
    },
  ];
  const legacyReceipt = await runAspireMcpSmoke(
    input(),
    dependencies(
      transport(fixture.tools, {
        list_apphosts: fixture.apphosts,
        doctor: fixture.doctor,
        list_resources: legacyNullResources,
        'list_console_logs:postgres-cli': fixture.excludedConsole,
        'list_console_logs:users': fixture.usersConsole,
        list_structured_logs: fixture.structuredLogs,
      }),
      transport(fixture.dashboardTools, {}),
    ),
  );
  assertEquals(legacyReceipt.redaction, { secretParamsNull: true, plaintextLeak: false });

  for (
    const leakedParam of [
      {
        display_name: 'postgres-password',
        resource_type: 'Parameter',
        properties: { Value: 'leaked' },
      },
      {
        display_name: 'postgres-password',
        resource_type: 'Parameter',
        environment: { PASSWORD: 'leaked' },
      },
      { display_name: 'postgres-password', resource_type: 'Parameter', value: 'leaked' },
      { display_name: 'postgres-password', resource_type: 'Parameter', properties: 'leaked' },
    ]
  ) {
    await assertRejects(
      () =>
        runAspireMcpSmoke(
          input(),
          dependencies(
            transport(fixture.tools, {
              list_apphosts: fixture.apphosts,
              doctor: fixture.doctor,
              list_resources: [
                { display_name: 'postgres' },
                { display_name: 'fixture-web' },
                { display_name: 'users' },
                leakedParam,
              ],
            }),
            transport(fixture.dashboardTools, {}),
          ),
        ),
      Error,
    );
  }
});

Deno.test('Aspire MCP timeout rejects after persisting a partial receipt', async () => {
  const persisted: PersistedEvidence[] = [];
  const stalled: AspireMcpTransport = {
    initialize: () => new Promise(() => undefined),
    listTools: () => Promise.resolve([]),
    callTool: () => Promise.resolve({}),
    close: () => Promise.resolve({ code: null, signal: 'SIGKILL', graceful: false }),
    transcript: () => [],
  };
  const deps = dependencies(stalled, transport([], {}), persisted);
  deps.timeouts.initializeMs = 5;
  await assertRejects(() => runAspireMcpSmoke(input(), deps), Error, 'initialize timed out');
  assertEquals(persisted.length, 1);
  assertEquals(persisted[0].receipt.structuredLogs, {
    entryCount: null,
    isError: false,
    dashboardAvailable: null,
  });
  const encoded = JSON.stringify(persisted[0]);
  assert(encoded.includes('aspire-mcp-smoke'));
  assert(encoded.includes('SIGKILL'));
});

Deno.test('recorded 17.0.0 static fixture is the ratified 15-tool baseline', () => {
  assertEquals(
    diffAspireMcpTools(fixture.tools, ASPIRE_MCP_BASELINE_TOOLS),
    { added: [], removed: [] },
  );
  assert(fixture.tools.includes('wait_for_resources'));
  assertEquals(fixture.tools.includes('get_integration_docs'), false);
});

Deno.test('createAspireMcpSmokeGate targets main resource across both postgres and sqlite suites', () => {
  const gate = createAspireMcpSmokeGate();
  for (const database of ['postgres', 'sqlite'] as const) {
    const argv = gate.command({
      project: {
        repoRoot: '/repo',
        projectRoot: '/tmp/demo',
        appHost: '/tmp/demo/aspire/apphost.mts',
      },
      request: {
        suiteId: `scaffold.runtime.${database}`,
        options: { database, projectName: 'demo' },
      },
    } as never);
    assertEquals(argv[10], 'main');
  }
});

Deno.test('parseConsoleLogsText unwraps Aspire 17.0.2 fenced console log responses cleanly', () => {
  const empty = parseConsoleLogsText(
    'Returned 0 console logs.\n\n# CONSOLE LOGS\n\n```plaintext\n\n```',
    false,
  );
  assertEquals(empty.lines, []);
  assertEquals(emptyOrNotFound(empty), true);

  const nonEmpty = parseConsoleLogsText(
    'Returned 2 console logs.\n\n# CONSOLE LOGS\n\n```plaintext\nserver listening on :3000\nhealth ok\n```',
    false,
  );
  assertEquals(nonEmpty.lines, ['server listening on :3000', 'health ok']);
  assertEquals(logCount(nonEmpty), 2);
  assertEquals(emptyOrNotFound(nonEmpty), false);

  const missing = parseConsoleLogsText("Resource 'main-cli' was not found.", false);
  assertEquals(missing.notFound, true);
  assertEquals(emptyOrNotFound(missing), true);
});
