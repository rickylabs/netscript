/**
 * The boundary between a database driver and NetScript, for the authors of a database adapter.
 *
 * An adapter catches each driver call with `createDriverErrors()`. The raw error stays below that
 * line, and the caller gets one `DbError` or an error of the application. `settleTransaction()`
 * decides what a transaction returns.
 *
 * @example
 * ```ts
 * import { DbError } from '@netscript/database/contracts';
 * import { createDriverErrors } from '@netscript/database/driver';
 * const errors = createDriverErrors({
 *   target: 'main',
 *   classify: () => new DbError('db.query.failed', { target: 'main' }),
 * });
 * const error = errors.translate(new Error('raw'), { phase: 'query' });
 * ```
 * @module
 */
export { classifySqlstate } from './classify-sqlstate.ts';
export {
  callbackError,
  type CommitResult,
  createDriverErrors,
  type DriverErrors,
  type DriverErrorSite,
  driverFailure,
} from './driver-errors.ts';
export {
  classifyPostgresError,
  isPostgresRefusal,
  type PostgresErrorContext,
} from './postgres-errors.ts';
export { settleTransaction, type TransactionSteps } from './settle-transaction.ts';
