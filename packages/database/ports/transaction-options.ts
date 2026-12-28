/**
 * Shared database provider and transaction policy types.
 *
 * @module
 */

/** Database provider engines supported by NetScript ports. */
export type DatabaseProvider = 'postgres' | 'mssql' | 'mysql' | 'sqlite';

/** Transaction isolation levels supported across NetScript database ports. */
export type IsolationLevel =
  | 'ReadUncommitted'
  | 'ReadCommitted'
  | 'RepeatableRead'
  | 'Serializable'
  | 'Snapshot';

/** Options controlling interactive transaction execution. */
export interface TransactionOptions {
  /** Maximum time in milliseconds to wait for transaction admission. */
  maxWait?: number;
  /** Transaction statement timeout in milliseconds. */
  timeout?: number;
  /** Transaction isolation level. */
  isolationLevel?: IsolationLevel;
}
