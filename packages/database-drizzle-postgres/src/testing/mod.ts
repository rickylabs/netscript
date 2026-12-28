/**
 * Real-engine PostgreSQL 18 test kit for template database isolation,
 * transactional rollbacks and three-principal test role provisioning.
 *
 * @example
 * ```ts
 * import { withDbExecutionContext } from '@netscript/database-drizzle-postgres/testing';
 * await withDbExecutionContext({ tenantId: 'tenant-a' }, () => Promise.resolve('ok'));
 * ```
 * @module
 */
import { withDbExecutionContext as runWithDbContext } from '@netscript/database/runtime';

/**
 * Bind verified tenant and actor identity for one test operation.
 *
 * @param context Verified tenant and actor identity.
 * @param work Async operation running inside this execution context.
 * @returns The operation's resolved value.
 * @example
 * ```ts
 * import { withDbExecutionContext } from '@netscript/database-drizzle-postgres/testing';
 * await withDbExecutionContext({ tenantId: 'tenant-a' }, () => Promise.resolve('ok'));
 * ```
 */
export function withDbExecutionContext<T>(
  context: Parameters<(typeof import('@netscript/database/runtime'))['withDbExecutionContext']>[0],
  work: () => Promise<T>,
): Promise<T> {
  return runWithDbContext(context, work);
}

export {
  createTestDatabase,
  type TestDatabaseHandle,
  type TestDatabaseOptions,
  withRollback,
} from './database.ts';
export {
  provisionTestPrincipals,
  type TestPrincipalsHandle,
  type TestPrincipalsOptions,
} from './principals.ts';
