/**
 * Database failures and row selection for browsers and servers.
 *
 * @example
 * ```ts
 * import { requireRow } from '@netscript/database/contracts';
 * const order = requireRow([{ id: "123" }], { space: "orders" });
 * ```
 * @module
 */
export {
  type DbDriverErrorMapper,
  DbError,
  type DbErrorBoundaryContext,
  type DbErrorCode,
  type DbErrorDetails,
  type DbErrorPhase,
  type DbRpcCode,
  requireRow,
} from './error.ts';
