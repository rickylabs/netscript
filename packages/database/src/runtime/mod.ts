/**
 * Server-side request identity and transaction scopes for database adapters.
 *
 * @example
 * ```ts
 * import { createTransactionScope, withDbExecutionContext } from '@netscript/database/runtime';
 * const scope = createTransactionScope('main');
 * declare const connection: object;
 * await withDbExecutionContext({ tenantId: 'a', actorId: 'reader' }, () =>
 *   scope.run(connection, ['orders'], async (tx) => {
 *     scope.assertActive(tx, connection, 'orders');
 *     await Promise.resolve();
 *   }));
 * ```
 * @module
 */
export {
  currentDbExecutionContext,
  type DbExecutionContext,
  withDbExecutionContext,
} from './context.ts';
export { createTransactionScope, type DbTransactionScope } from './transaction.ts';

export type { DbTransactionHandle, TX_BRAND } from '../ports/kernel.ts';
