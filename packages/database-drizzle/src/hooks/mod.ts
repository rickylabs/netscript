/**
 * Order synchronous query policies and asynchronous database observers.
 *
 * @example
 * ```ts
 * import { createDbHooks } from '@netscript/database-drizzle/hooks';
 * const hooks = createDbHooks([]);
 * await hooks.observe('afterCommit', { target: 'app', space: 'store' });
 * ```
 * @module
 */
export {
  createDbHooks,
  type DbConnectionObserver,
  type DbHookContext,
  type DbHookRegistration,
  type DbHooks,
  type DbMigrationObserver,
  type DbQueryContext,
  type DbQueryInterceptor,
  type DbTransactionObserver,
} from './dispatch.ts';
