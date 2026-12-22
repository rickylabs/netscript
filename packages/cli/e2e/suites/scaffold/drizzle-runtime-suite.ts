/**
 * Live generated-AppHost E2E suite for Drizzle PostgreSQL 18 (`scaffold.runtime.drizzle`).
 *
 * Scaffolds a fresh Drizzle PG 18 project from local monorepo sources, proves
 * generated typechecking, boots Aspire 17 with PostgreSQL 18 + logical WAL +
 * explicit-start PgWeb + RoleScoped refExpr + AutoMigrate + AutoSeed, runs the
 * parameterized #1726 `main_auth` wrong-credential rejection & `/proc/<pid>/environ`
 * `netscript_tenant_runtime` verification, validates warm `< 200ms` `db check`,
 * `db check --live`, `db doctor`, `plugin db emit --verify`, and all 4 `AutoMigrate`
 * policies, then tears down cleanly.
 */

import { join, resolve } from '@std/path';
import { defaultRunOptions } from '../../src/create-default-runner.ts';
import { GATE, GATE_PHASE, SCAFFOLD, SCAFFOLD_TITLE } from '../../src/domain/cli-surface.ts';
import { DATABASE, PACKAGE_SOURCE, REPORT_FORMAT } from '../../src/domain/extension-axes.ts';
import type { GateDefinition } from '../../src/domain/gate-definition.ts';
import type { RunOptions } from '../../src/domain/run-context.ts';
import type { SuiteDefinition } from '../../src/domain/suite-definition.ts';
import { cli, commandGate } from '../../src/application/gates/scaffold/gate-factory.ts';
import { createPreflightGates } from '../../src/application/gates/scaffold/scaffold-gates.ts';
import { createCredentialReadinessGates } from '../../src/application/gates/scaffold/runtime/credential-readiness-gates.ts';
import {
  ASPIRE_RESTORE_ATTEMPT_TIMEOUT_MS,
  ASPIRE_RESTORE_MAX_RETRIES,
  createCleanupGates,
} from '../../src/application/gates/scaffold/runtime-gates.ts';
import { generatedAppName } from '../../src/application/gates/scaffold/runtime/generated-app-name.ts';

/** Build the `scaffold.runtime.drizzle` live AppHost E2E suite. */
export function createDrizzleRuntimeSuite(
  overrides: Partial<RunOptions> = {},
): SuiteDefinition {
  const repoRoot = resolve(overrides.repoRoot ?? '.');
  const baseOptions = defaultRunOptions({ ...overrides, database: DATABASE.POSTGRES });
  const options: RunOptions = {
    ...baseOptions,
    ...overrides,
    repoRoot,
    database: DATABASE.POSTGRES,
    packageSource: PACKAGE_SOURCE.LOCAL,
    plugins: [],
    samples: false,
    cache: false,
    format: overrides.format ?? REPORT_FORMAT.NDJSON,
    logFile: overrides.logFile ??
      join(repoRoot, '.llm', 'tmp', 'cli-e2e', `${baseOptions.projectName}-drizzle.log`),
  };

  const initGate: GateDefinition = commandGate(
    GATE.SCAFFOLD_INIT,
    'Scaffold Drizzle PostgreSQL 18 project from local sources',
    GATE_PHASE.SCAFFOLD,
    (context) => [
      'deno',
      'run',
      '--allow-all',
      context.project.cliEntrypoint,
      'init',
      context.project.projectName,
      '--db',
      'postgres',
      '--database-driver',
      'drizzle',
      '--service',
      '--service-name',
      'users',
      '--model-name',
      'User',
      '--cache=false',
      '--ci',
      '--yes',
      '--no-git',
      '--path',
      context.project.smokeRoot,
    ],
  );

  const agentInitGate: GateDefinition = commandGate(
    GATE.SCAFFOLD_AGENT_INIT,
    'Install generated Claude agent integration (.mcp.json)',
    GATE_PHASE.SCAFFOLD,
    (context) => cli(context, 'agent', 'init', '--host', 'claude'),
    (context) => context.project.projectRoot,
  );

  const fixtureGate: GateDefinition = commandGate(
    GATE.DRIZZLE_RUNTIME_FIXTURE,
    'Enable logical WAL, PgWeb default, and #1726 main_auth wrong-credential probe',
    GATE_PHASE.RUNTIME,
    (context) => [
      'deno',
      'run',
      '--allow-all',
      `${context.project.repoRoot}/packages/cli/e2e/src/application/gates/drizzle/prepare-drizzle-fixture.ts`,
      context.project.projectRoot,
      `${context.project.repoRoot}/packages/cli/bin/netscript.ts`,
    ],
  );

  const restoreGate: GateDefinition = commandGate(
    GATE.RUNTIME_ASPIRE_RESTORE,
    'Restore Aspire 17 TypeScript SDK',
    GATE_PHASE.RUNTIME,
    (context) => [
      'aspire',
      'restore',
      '--apphost',
      context.project.appHost,
      '--non-interactive',
      '--nologo',
    ],
    undefined,
    undefined,
    undefined,
    { classes: ['timeout', 'canceled', 'infrastructure'], maxRetries: ASPIRE_RESTORE_MAX_RETRIES },
    ASPIRE_RESTORE_ATTEMPT_TIMEOUT_MS,
    'infrastructure',
  );

  const checkGate: GateDefinition = commandGate(
    GATE.GENERATED_DENO_CHECK,
    'Type-check generated Drizzle PostgreSQL 18 workspace',
    GATE_PHASE.DATABASE,
    () => ['deno', 'task', 'check'],
    (context) => context.project.projectRoot,
  );

  const startGate: GateDefinition = commandGate(
    GATE.RUNTIME_ASPIRE_START,
    'Start Drizzle PostgreSQL 18 Aspire AppHost (development AutoSeed)',
    GATE_PHASE.RUNTIME,
    (context) => [
      'deno',
      'run',
      `--env-file=${context.project.projectRoot}/.env`,
      '--allow-env',
      '--allow-read',
      '--allow-write',
      '--allow-run=git,deno',
      `${context.project.repoRoot}/.llm/tools/gates/run-gate.ts`,
      '--gate',
      'cli-e2e-aspire-start',
      '--id',
      `${context.request.suiteId}:runtime.aspire-start`,
      '--output',
      `${context.project.repoRoot}/.llm/tmp/gate-receipts/${context.request.suiteId}/runtime.aspire-start.receipt.json`,
      '--cwd',
      context.project.repoRoot,
      '--child-report',
      `${context.project.projectRoot}/.netscript/e2e/aspire-start.json`,
      '--',
      'capture',
      context.project.appHost,
      context.project.projectRoot,
      JSON.stringify(['main', 'users', generatedAppName(context)]),
      '300',
    ],
  );

  const verifyGate: GateDefinition = commandGate(
    GATE.DRIZZLE_RUNTIME_VERIFY,
    'Verify PG 18, logical WAL, RoleScoped, PgWeb, AutoSeed, 4 AutoMigrate policies, and CLI checks',
    GATE_PHASE.BEHAVIOR,
    (context) => [
      'deno',
      'run',
      '--allow-all',
      '--unstable-kv',
      `${context.project.repoRoot}/packages/cli/e2e/src/application/gates/drizzle/verify-drizzle-runtime.ts`,
      context.project.appHost,
      context.project.projectRoot,
      context.project.repoRoot,
    ],
  );

  return Object.freeze({
    id: SCAFFOLD.RUNTIME_DRIZZLE,
    title: SCAFFOLD_TITLE.RUNTIME_DRIZZLE,
    description:
      'Boots a generated Drizzle PostgreSQL 18 Aspire 17 AppHost and verifies PG 18, logical WAL, ' +
      'pure-TS main_auth readiness/rejection, RoleScoped credentials, PgWeb, AutoSeed, all 4 AutoMigrate policies, and CLI verbs.',
    defaultOptions: Object.freeze(options),
    gates: Object.freeze([
      ...createPreflightGates(),
      initGate,
      agentInitGate,
      fixtureGate,
      restoreGate,
      checkGate,
      startGate,
      ...createCredentialReadinessGates({
        target: 'main',
        roleScoped: true,
        hasPrismaStudio: false,
      }),
      verifyGate,
      ...createCleanupGates(),
    ]),
  });
}
