import { databaseGenerateEvidence } from './runtime/evidence/database-generate-diagnostic.ts';
import { join } from '@std/path';
import { ASPIRE_RESOURCE, GATE, GATE_PHASE } from '../../../domain/cli-surface.ts';
import type { GateDefinition } from '../../../domain/gate-definition.ts';
import type { RunContext } from '../../../domain/run-context.ts';
import { cli, commandGate } from './gate-factory.ts';

const STANDALONE_DRIZZLE_CODEGEN_SCRIPT = `
const [projectRoot, dbDir, ...checkCmd] = Deno.args;
if (!projectRoot || !dbDir || checkCmd.length === 0) {
  throw new Error('projectRoot, dbDir, and check command arguments are required');
}
const check = await new Deno.Command(checkCmd[0], {
  args: checkCmd.slice(1),
  cwd: projectRoot,
  stdout: 'inherit',
  stderr: 'inherit',
}).output();
if (!check.success) Deno.exit(check.code);
const dtoEmit = await new Deno.Command(Deno.execPath(), {
  args: ['task', 'db:dto-emit'],
  cwd: dbDir,
  stdout: 'inherit',
  stderr: 'inherit',
}).output();
Deno.exit(dtoEmit.code);
`;

function standaloneDrizzleCodegenCommand(context: RunContext): readonly string[] {
  const checkCmd = cli(
    context,
    'db',
    'check',
    '--project-root',
    context.project.projectRoot,
    '--db',
    ASPIRE_RESOURCE.MAIN,
  );
  const dbDir = join(context.project.projectRoot, 'database', context.request.options.database);
  return [
    Deno.execPath(),
    'eval',
    STANDALONE_DRIZZLE_CODEGEN_SCRIPT,
    context.project.projectRoot,
    dbDir,
    ...checkCmd,
  ];
}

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
          ASPIRE_RESOURCE.MAIN,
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
          ASPIRE_RESOURCE.MAIN,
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
        ASPIRE_RESOURCE.MAIN,
      ],
      (context) => context.project.projectRoot,
    ),
    {
      ...commandGate(
        GATE.DATABASE_GENERATE,
        'Generate database migration artifacts',
        GATE_PHASE.DATABASE,
        (context) =>
          cli(
            context,
            'db',
            'generate',
            '--project-root',
            context.project.projectRoot,
            '--db',
            ASPIRE_RESOURCE.MAIN,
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
          ASPIRE_RESOURCE.MAIN,
        ),
    ),
    commandGate(
      GATE.DATABASE_CODEGEN,
      'Check generated Drizzle database schema and verify offline DTO emit',
      GATE_PHASE.DATABASE,
      standaloneDrizzleCodegenCommand,
      (context) => context.project.projectRoot,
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
          ASPIRE_RESOURCE.MAIN,
        ),
    ),
  ];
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
      'Start the dev server from the project root below a hostile parent tsconfig',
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
      ],
      (context) => context.project.repoRoot,
    ),
  ];
}
