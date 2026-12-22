/**
 * @module infra/database/select-operation-executor
 */

import { join } from '@std/path';

import { SCAFFOLD_DIRS } from '../../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../constants/scaffold/scaffold-files.ts';
import type { DbOperation, DbOperationExecutor } from '../../../domain/db-engine.ts';
import { ScaffoldValidationError } from '../../../domain/errors.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import { DbOperationRunner } from './operation-runner.ts';
import { DbWorkspaceTaskRunner } from './workspace-task-runner.ts';

/** Database operations that only touch local schemas/clients and can run offline. */
export const OFFLINE_DB_OPERATIONS = ['validate', 'generate', 'check', 'dto-emit'] as const;

/** Execution routing mode for database operations (`auto` default). */
export type DbExecutionMode = 'auto' | 'aspire' | 'direct';

/** Return whether the given database operation supports `--offline`. */
export function isOfflineDbOperation(operation: DbOperation): boolean {
  return (OFFLINE_DB_OPERATIONS as readonly string[]).includes(operation);
}

/** Options influencing database executor selection. */
export interface SelectDbOperationExecutorOptions {
  /** Bypass Aspire AppHost and run directly in the database workspace. */
  readonly offline?: boolean;
  /** Explicit execution mode override (`auto`, `aspire`, or `direct`). */
  readonly mode?: DbExecutionMode;
  /** Database operation being executed (validated when `offline` is set). */
  readonly operation?: DbOperation;
}

/**
 * Choose how database operations reach the database: through the project's
 * Aspire AppHost when it was scaffolded, otherwise directly through the
 * generated database workspace tasks. When `offline: true` is requested for
 * `validate` or `generate`, bypass the AppHost even when `aspire/apphost.mts`
 * exists so Prisma schema validation and client generation run offline.
 *
 * @param projectRoot - Absolute project root.
 * @param fs - Filesystem adapter.
 * @param options - Optional execution overrides.
 * @returns The executor for this project's layout.
 */
export async function selectDbOperationExecutor(
  projectRoot: string,
  fs: FileSystemPort,
  options: SelectDbOperationExecutorOptions = {},
): Promise<DbOperationExecutor> {
  if (options.offline) {
    if (options.operation && !isOfflineDbOperation(options.operation)) {
      throw new ScaffoldValidationError(
        `Cannot run 'db ${options.operation}' with --offline: only ${
          OFFLINE_DB_OPERATIONS.map((op) => `'db ${op}'`).join(' and ')
        } can run without a live database connection.`,
        { operation: options.operation },
      );
    }
    return new DbWorkspaceTaskRunner(fs, undefined, { offline: true });
  }
  if (options.mode === 'direct') {
    return new DbWorkspaceTaskRunner(fs);
  }
  const apphostPath = join(projectRoot, SCAFFOLD_DIRS.ASPIRE_TS, SCAFFOLD_FILES.APPHOST_MTS);
  if (options.mode === 'aspire') {
    if (!(await fs.exists(apphostPath))) {
      throw new ScaffoldValidationError(
        `Cannot execute with --mode aspire: Aspire AppHost (${apphostPath}) was not found.`,
        { apphostPath },
      );
    }
    return new DbOperationRunner();
  }
  return await fs.exists(apphostPath) ? new DbOperationRunner() : new DbWorkspaceTaskRunner(fs);
}
