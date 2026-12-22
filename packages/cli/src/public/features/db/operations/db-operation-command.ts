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
import type { DrizzleDbVerb } from '../../../../kernel/application/database/run-drizzle-db-operation.ts';
import { RemoteError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { DbOperation } from '../../../../kernel/domain/db-engine.ts';
import { executeDrizzleCliVerb } from './drizzle-cli-runtime.ts';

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

const DRIZZLE_DIRECT_VERBS = new Set<DrizzleDbVerb>([
  'plan',
  'generate',
  'migrate',
  'push',
  'check',
  'status',
  'seed',
  'reset',
  'pull',
  'dto-emit',
  'doctor',
  'studio',
]);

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
  const projectRoot = resolve(options.projectRoot ?? dependencies.cwd());
  const mode = parseMode(options.mode);
  const targetArg = options.target ?? options.db;
  const fs = new DenoFileSystem();
  const resolver = new DbWorkspaceResolver(fs);
  const databases = await resolver.discoverDatabases(projectRoot);
  const target = resolver.resolveTarget(databases, targetArg);

  const selected = target.kind === 'single'
    ? target.database
    : target.databases[0];
  if (
    selected?.driver === 'drizzle' &&
    DRIZZLE_DIRECT_VERBS.has(operation as DrizzleDbVerb)
  ) {
    const res = await executeDrizzleCliVerb({
      verb: operation as DrizzleDbVerb,
      projectRoot,
      target: selected.configKey,
      migrationName: options.migrationName,
      mode,
      tool: options.tool,
      url: options.url,
      json: options.json,
    });
    return res.exitCode;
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
