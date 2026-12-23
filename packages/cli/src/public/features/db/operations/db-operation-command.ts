import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
/**
 * @module public/features/db/operations/db-operation-command
 */

import { resolve } from '@std/path';
import { Command } from '@cliffy/command';

import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { CliCommand } from '../../../../kernel/application/abstracts/cli-command.ts';
import {
  type DbExecutionMode,
  isOfflineDbOperation,
  selectDbOperationExecutor,
} from '../../../../kernel/adapters/database/operations/select-operation-executor.ts';
import { DbWorkspaceResolver } from '../../../../kernel/adapters/database/workspace-resolver.ts';
import { DbError } from '@netscript/database/contracts';
import {
  assertNoConflictingTargetFlags,
  readProcessEnv,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import type {
  DrizzleDbVerb,
  RunDrizzleDbOperationResult,
} from '../../../../kernel/application/database/run-drizzle-db-operation.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import { RemoteError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { DbOperation } from '../../../../kernel/domain/db-engine.ts';
import { emitStructuredResult, executeDrizzleCliVerb } from './drizzle-cli-runtime.ts';
import { assertGovernedDbPolicy, isGovernedDbPolicyActive } from './governed-db-policy.ts';

/** Common options for database operation commands. */
export interface DbOperationCommandOptions {
  /** Database target: config key, database name, or `all`. */
  readonly db?: string;

  /** Alias for `--db`. */
  readonly target?: string;

  /** Project root directory. */
  readonly projectRoot?: string;

  /** Execution routing mode (`auto`, `aspire`, or `direct`). */
  readonly mode?: DbExecutionMode | string;

  /** Explicit PostgreSQL URL override for direct Drizzle runs. */
  readonly url?: string;

  /** Emit a single machine-readable JSON document on stdout. */
  readonly json?: boolean;

  /** Studio tool override (`pgweb` default on Drizzle PG; `drizzle-studio` refused fail-closed). */
  readonly tool?: string;

  /** Run directly in the database workspace without starting or contacting Aspire (`validate`/`generate` only). */
  readonly offline?: boolean;

  /** Expected migration plan SHA-256 digest (`migrate` / `deploy`). */
  readonly expectedDigest?: string;

  /** Expected credential-free physical target fingerprint (`migrate` / `deploy` / `seed`). */
  readonly expectedTarget?: string;

  /** Resolve read-only credentials first and apply read-only session posture (`status`). */
  readonly readOnly?: boolean;

  /** Fail closed if no dedicated read-only connection URL is configured (`status`). */
  readonly requireReadOnly?: boolean;

  /** Migration name (`generate`). */
  readonly name?: string;

  /** Target Drizzle space id (`generate`). */
  readonly space?: string;
}

/** Host hooks required by DB operation presentation commands. */
export interface DbOperationCommandDependencies {
  /** Return the current working directory. */
  readonly cwd: () => string;
  /** Report whether stdin is attached to a terminal. */
  readonly isInteractive?: () => boolean;
}

/** Shared public database operation command owner. */
export class DbOperationCommand extends CliCommand<CliffyCommand> {
  readonly id: string;

  constructor(
    private readonly operation: DbOperation,
    private readonly descriptionText: string,
    private readonly dependencies: DbOperationCommandDependencies,
  ) {
    super();
    this.id = `public.db.${operation}`;
  }

  define(): CliffyCommand {
    const command = new Command()
      .name(this.operation)
      .description(this.descriptionText)
      .option(
        '--db <target:string>',
        'Database target (config key, database name, or "all")',
      )
      .option('--target <target:string>', 'Alias for --db')
      .option('--project-root <path:string>', 'Project root directory')
      .option(
        '--mode <mode:string>',
        'Execution routing mode (auto | aspire | direct)',
      )
      .option('--url <url:string>', 'Explicit database connection URL override')
      .option('--json', 'Emit a single machine-readable JSON document', {
        default: false,
      });
    if (isOfflineDbOperation(this.operation)) {
      command.option(
        '--offline',
        'Run directly in the database workspace without starting or contacting Aspire',
        { default: false },
      );
    }
    if (this.operation === 'generate') {
      command
        .option(
          '--name <name:string>',
          'Migration name for generated Drizzle artifacts',
        )
        .option(
          '--space <space:string>',
          'Target Drizzle space id (defaults to "app")',
        );
    }
    if (this.operation === 'deploy' || this.operation === 'migrate') {
      command
        .option(
          '--expected-digest <digest:string>',
          'Approved migration plan SHA-256 digest required before applying',
        )
        .option(
          '--expected-target <target:string>',
          'Approved credential-free physical target fingerprint',
        );
    }
    if (this.operation === 'seed') {
      command.option(
        '--expected-target <target:string>',
        'Approved credential-free physical target fingerprint',
      );
    }
    if (this.operation === 'status') {
      command
        .option(
          '--read-only',
          'Prefer read-only database credentials and read-only session posture',
          { default: false },
        )
        .option(
          '--require-read-only',
          'Fail closed unless a dedicated read-only database credential is configured',
          { default: false },
        );
    }
    return command.action(
      async (options: DbOperationCommandOptions): Promise<void> => {
        const code = await runDbOperation(
          this.operation,
          options,
          this.dependencies,
        );
        exitWithCode(code);
      },
    );
  }
}

/** Build an operation subcommand backed by the shared resolver and runner. */
export function createDbOperationCommand(
  operation: DbOperation,
  description: string,
  dependencies: DbOperationCommandDependencies,
): CliffyCommand {
  return new DbOperationCommand(operation, description, dependencies).define();
}

const DRIZZLE_DIRECT_VERBS = new Set<string>([
  'plan',
  'generate',
  'init',
  'migrate',
  'deploy',
  'push',
  'check',
  'validate',
  'status',
  'seed',
  'reset',
  'pull',
  'introspect',
  'sync',
  'dto-emit',
  'doctor',
  'studio',
]);

function mapDrizzleVerb(operation: DbOperation): DrizzleDbVerb {
  switch (operation) {
    case 'deploy':
    case 'init':
      return 'migrate';
    case 'validate':
      return 'check';
    case 'introspect':
      return 'pull';
    default:
      return operation as DrizzleDbVerb;
  }
}

function mapPolicyVerb(operation: DbOperation): string {
  if (operation === 'resolve-applied' || operation === 'resolve-rolled-back') return 'resolve';
  return operation;
}

function parseMode(raw: string | undefined): DbExecutionMode | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'auto' || raw === 'aspire' || raw === 'direct') return raw;
  throw new Error(`--mode must be one of: auto, aspire, direct`);
}

/** Execute a database operation from CLI options. */
export async function runDbOperation(
  operation: DbOperation,
  options: DbOperationCommandOptions & { readonly migrationName?: string },
  dependencies: DbOperationCommandDependencies,
): Promise<number> {
  const env = readProcessEnv();
  assertGovernedDbPolicy({
    path: ['db', mapPolicyVerb(operation)],
    env,
    url: options.url,
    expectedDigest: options.expectedDigest,
    expectedTarget: options.expectedTarget,
  });

  const projectRoot = resolve(options.projectRoot ?? dependencies.cwd());
  const mode = parseMode(options.mode);
  const targetArg = assertNoConflictingTargetFlags(options.db, options.target);
  const fs = new DenoFileSystem();
  const resolver = new DbWorkspaceResolver(fs);
  const databases = await resolver.discoverDatabases(projectRoot);
  const target = resolver.resolveTarget(databases, targetArg);

  const selectedTargets = target.kind === 'single' ? [target.database] : target.databases;

  if (operation === 'resolve-applied' || operation === 'resolve-rolled-back') {
    throw new ScaffoldValidationError(
      '`netscript db resolve` was a Prisma migration-history command and is not used with Drizzle ORM v1. ' +
        'Use `netscript db status`, `netscript db check --live`, `netscript db plan`, or `netscript db migrate` instead.',
      {
        operation,
        target: selectedTargets[0]?.configKey ?? operation,
      },
    );
  }

  if (DRIZZLE_DIRECT_VERBS.has(operation)) {
    const drizzleVerb = mapDrizzleVerb(operation);
    const effectiveMode = options.offline ? 'direct' : mode;
    const targetsToRun = drizzleVerb === 'studio' ? selectedTargets.slice(0, 1) : selectedTargets;
    if (targetsToRun.length > 1 && options.url !== undefined) {
      throw new ScaffoldValidationError(
        'Cannot combine --url with a multi-target selection (--db all). ' +
          'Specify a single database target with --db <configKey>.',
        {
          operation,
          targets: targetsToRun.map((dbTarget) => dbTarget.configKey),
        },
      );
    }

    const aggregateJson = targetsToRun.length > 1 && options.json === true;
    const aggregatedResults: RunDrizzleDbOperationResult[] = [];
    for (const dbTarget of targetsToRun) {
      const res = await executeDrizzleCliVerb({
        verb: drizzleVerb,
        policyVerb: operation,
        projectRoot,
        target: dbTarget.configKey,
        spaceId: options.space,
        migrationName: drizzleVerb === 'generate'
          ? (options.migrationName ?? options.name)
          : undefined,
        mode: effectiveMode,
        live: operation === 'validate' ? false : undefined,
        tool: options.tool,
        url: options.url,
        json: options.json,
        suppressOutput: aggregateJson,
        expectedDigest: options.expectedDigest,
        expectedTarget: options.expectedTarget,
        readOnly: options.readOnly,
        requireReadOnly: options.requireReadOnly,
      });
      if (aggregateJson) {
        aggregatedResults.push(res);
      } else if (res.exitCode !== 0) {
        return res.exitCode;
      }
    }
    if (aggregateJson) {
      const firstFailure = aggregatedResults.find((res) => res.exitCode !== 0);
      const aggregate = {
        ok: firstFailure === undefined,
        exitCode: firstFailure?.exitCode ?? (0 as const),
        verb: drizzleVerb,
        targets: aggregatedResults,
      };
      emitStructuredResult(aggregate, true);
      return aggregate.exitCode;
    }
    return 0;
  }

  if (
    options.expectedDigest !== undefined ||
    options.expectedTarget !== undefined ||
    (isGovernedDbPolicyActive(env) &&
      (operation === 'migrate' || operation === 'deploy' || operation === 'seed'))
  ) {
    throw new DbError('db.policy.denied', { target: selectedTargets[0]?.configKey ?? operation });
  }

  const executor = await selectDbOperationExecutor(projectRoot, fs, {
    offline: options.offline,
    mode,
    operation,
  });
  return await executor.execute({
    operation,
    target,
    migrationName: options.migrationName,
    spaceId: options.space,
    interactive: dependencies.isInteractive?.() ?? Deno.stdin.isTerminal(),
    projectRoot,
  });
}

/** Raise a typed exit error when the operation fails. */
export function exitWithCode(code: number): void {
  if (code !== 0) {
    throw new RemoteError(
      code,
      `Database operation failed with exit code ${code}`,
    );
  }
}
