import { databaseGenerateEvidence } from './runtime/evidence/database-generate-diagnostic.ts';
import { join } from '@std/path';
import { GATE, GATE_PHASE } from '../../../domain/cli-surface.ts';
import type { GateDefinition } from '../../../domain/gate-definition.ts';
import type { RunContext } from '../../../domain/run-context.ts';
import { cli, commandGate } from './gate-factory.ts';
import { generatedAppName } from './runtime/generated-app-name.ts';

const STANDALONE_DATABASE_CODEGEN_SCRIPT = `
const [databaseUrl, providerEnvKey] = Deno.args;
if (!databaseUrl) throw new Error('database URL argument is required');
Deno.env.set('DATABASE_URL', databaseUrl);
if (providerEnvKey) Deno.env.set(providerEnvKey, databaseUrl);
const child = new Deno.Command('deno', {
  args: ['task', 'db:generate'],
  stdout: 'inherit',
  stderr: 'inherit',
}).spawn();
const status = await child.status;
Deno.exit(status.code);
`;

/** Create database workflow gates for a generated project. */
export function createDatabaseGates(): readonly GateDefinition[] {
  return [
    commandGate(
      GATE.DATABASE_LIST,
      'Enumerate generated database targets as JSON',
      GATE_PHASE.DATABASE,
      (context) =>
        cli(context, 'db', 'list', '--json', '--project-root', context.project.projectRoot),
    ),
    commandGate(
      GATE.DATABASE_VALIDATE,
      'Validate generated database schema',
      GATE_PHASE.DATABASE,
      (context) =>
        cli(
          context,
          'db',
          'validate',
          '--project-root',
          context.project.projectRoot,
          '--db',
          context.request.options.database,
        ),
    ),
    commandGate(
      GATE.DATABASE_INIT,
      'Initialize generated database',
      GATE_PHASE.DATABASE,
      (context) =>
        cli(
          context,
          'db',
          'init',
          '--project-root',
          context.project.projectRoot,
          '--db',
          context.request.options.database,
          '--name',
          'init',
        ),
    ),
    commandGate(
      GATE.DATABASE_MIGRATION_ARTIFACTS,
      'Create and verify headless and TTY migration artifacts',
      GATE_PHASE.DATABASE,
      (context) => [
        'deno',
        'run',
        '--allow-all',
        `${context.project.repoRoot}/packages/cli/e2e/src/application/gates/scaffold/verify-db-migration-artifacts.ts`,
        context.project.projectRoot,
        context.project.repoRoot,
        context.request.options.database,
      ],
      (context) => context.project.projectRoot,
    ),
    {
      ...commandGate(
        GATE.DATABASE_GENERATE,
        'Generate database clients',
        GATE_PHASE.DATABASE,
        (context) =>
          cli(
            context,
            'db',
            'generate',
            '--project-root',
            context.project.projectRoot,
            '--db',
            context.request.options.database,
          ),
      ),
      afterCommand: databaseGenerateEvidence(),
    },
    commandGate(
      GATE.DATABASE_DEPLOY,
      'Apply pending migrations without creating one',
      GATE_PHASE.DATABASE,
      (context) =>
        cli(
          context,
          'db',
          'deploy',
          '--project-root',
          context.project.projectRoot,
          '--db',
          context.request.options.database,
        ),
    ),
    commandGate(
      GATE.DATABASE_CODEGEN,
      'Generate database clients (standalone, no Aspire)',
      GATE_PHASE.DATABASE,
      standaloneDatabaseCodegenCommand,
      (context) => join(context.project.projectRoot, 'database', context.request.options.database),
    ),
    commandGate(
      GATE.DATABASE_SEED,
      'Seed generated database',
      GATE_PHASE.DATABASE,
      (context) =>
        cli(
          context,
          'db',
          'seed',
          '--project-root',
          context.project.projectRoot,
          '--db',
          context.request.options.database,
        ),
    ),
  ];
}

function standaloneDatabaseCodegenCommand(context: RunContext): readonly string[] {
  const offline = offlineGenerateDatabaseUrl(context.request.options.database);
  return [
    'deno',
    'eval',
    STANDALONE_DATABASE_CODEGEN_SCRIPT,
    offline.url,
    offline.envKey,
  ];
}

function offlineGenerateDatabaseUrl(
  database: string,
): { readonly url: string; readonly envKey: string } {
  switch (database) {
    case 'postgres':
      return {
        url: 'postgres://postgres:postgres@localhost:5432/postgres',
        envKey: 'POSTGRES_URI',
      };
    case 'mysql':
      return {
        url: 'mysql://root:password@localhost:3306/mysql',
        envKey: 'MYSQL_URI',
      };
    case 'mssql':
      return {
        url:
          'sqlserver://localhost:1433;database=master;user=sa;password=NetscriptE2e!Sql2026;trustServerCertificate=true',
        envKey: 'MSSQL_URI',
      };
    case 'sqlite':
      return { url: 'file:./sqlite.db', envKey: 'SQLITE_URI' };
    default:
      throw new Error(`Unsupported database for standalone codegen: ${database}`);
  }
}

/** Create type-check gates for generated project slices. */
export function createGeneratedCheckGates(): readonly GateDefinition[] {
  return [
    commandGate(
      GATE.GENERATED_SERVICE_CHECK,
      'Type-check generated service workspace',
      GATE_PHASE.DATABASE,
      () => ['deno', 'task', 'check', '--skip-apphost'],
      (context) => context.project.projectRoot,
    ),
    commandGate(
      GATE.GENERATED_CONTRACTS_CHECK,
      'Type-check generated contracts',
      GATE_PHASE.DATABASE,
      () => ['deno', 'task', 'check', '--skip-apphost'],
      (context) => context.project.projectRoot,
    ),
    commandGate(
      GATE.GENERATED_INFRASTRUCTURE_CHECK,
      'Type-check generated infrastructure workspace',
      GATE_PHASE.DATABASE,
      () => ['deno', 'task', 'check', '--skip-apphost'],
      (context) => context.project.projectRoot,
    ),
  ];
}

/**
 * Create the gate that runs each generated app's own `check` task (fmt, lint, type-check).
 *
 * The workspace quality runner lints app files under the workspace config, so it misses the app's
 * `fresh` lint tag. Running the app task is what a user does first (#2848).
 */
export function createGeneratedAppCheckGates(): readonly GateDefinition[] {
  return [
    commandGate(
      GATE.GENERATED_APP_CHECK,
      "Run each generated app's own check task",
      GATE_PHASE.DATABASE,
      (context) => [
        'deno',
        'run',
        '--allow-read',
        '--allow-run=deno',
        join(
          context.project.repoRoot,
          'packages/cli/e2e/src/application/gates/scaffold/check-generated-apps.ts',
        ),
        context.project.projectRoot,
      ],
      (context) => context.project.repoRoot,
    ),
  ];
}

/** Create generated-project boundary behavior gates. */
export function createProjectBoundaryGates(): readonly GateDefinition[] {
  return [
    commandGate(
      GATE.BEHAVIOR_PROJECT_BOUNDARY_DEV,
      'Start the generated Fresh dev server below a hostile parent tsconfig',
      GATE_PHASE.BEHAVIOR,
      (context) => [
        'deno',
        'run',
        '--allow-all',
        join(
          context.project.repoRoot,
          'packages/cli/e2e/src/application/gates/scaffold/probe-project-boundary-dev.ts',
        ),
        context.project.projectRoot,
        generatedAppName(context),
      ],
      (context) => context.project.repoRoot,
    ),
  ];
}
