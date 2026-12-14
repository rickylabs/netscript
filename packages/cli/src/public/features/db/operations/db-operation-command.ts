import type { CliffyCommand } from '../../../../kernel/presentation/command-types.ts';
/**
 * @module public/features/db/operations/db-operation-command
 */

import { resolve } from '@std/path';
import { Command } from '@cliffy/command';

import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { CliCommand } from '../../../../kernel/application/abstracts/cli-command.ts';
import {
  isOfflineDbOperation,
  selectDbOperationExecutor,
} from '../../../../kernel/adapters/database/operations/select-operation-executor.ts';
import { DbWorkspaceResolver } from '../../../../kernel/adapters/database/workspace-resolver.ts';
import { RemoteError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { DbOperation } from '../../../../kernel/domain/db-engine.ts';

/** Common options for database operation commands. */
export interface DbOperationCommandOptions {
  /** Database target: config key, database name, or `all`. */
  readonly db?: string;

  /** Project root directory. */
  readonly projectRoot?: string;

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
      .option('--db <target:string>', 'Database target (config key, database name, or "all")')
      .option('--project-root <path:string>', 'Project root directory');
    if (isOfflineDbOperation(this.operation)) {
      command.option(
        '--offline',
        'Run directly in the database workspace without starting or contacting Aspire',
        { default: false },
      );
    }
    return command.action(async (options: DbOperationCommandOptions): Promise<void> => {
      const code = await runDbOperation(this.operation, options, this.dependencies);
      exitWithCode(code);
    });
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

/** Execute a database operation from CLI options. */
export async function runDbOperation(
  operation: DbOperation,
  options: DbOperationCommandOptions & { readonly migrationName?: string },
  dependencies: DbOperationCommandDependencies,
): Promise<number> {
  const projectRoot = resolve(options.projectRoot ?? dependencies.cwd());
  const fs = new DenoFileSystem();
  const resolver = new DbWorkspaceResolver(fs);
  const databases = await resolver.discoverDatabases(projectRoot);
  const target = resolver.resolveTarget(databases, options.db);
  const executor = await selectDbOperationExecutor(projectRoot, fs, {
    offline: options.offline,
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
    throw new RemoteError(code, `Database operation failed with exit code ${code}`);
  }
}
