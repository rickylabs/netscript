import type { TransactionOptions } from '../../ports/transaction-options.ts';
import type { DbOperations } from './operations.ts';

/** Engines recognized by the kernel. A dialect alone does not imply feature support. */
export type DbDialect = 'postgres' | 'mysql' | 'mssql' | 'turso' | 'sqlite' | 'pglite';

/** Capabilities verified by the adapter for a configured target. */
export interface DbCapabilities {
  /** Underlying SQL dialect. */
  readonly dialect: DbDialect;
  /** Separate database schemas. */
  readonly schemas: boolean;
  /** Enforced row-level security. */
  readonly rls: boolean;
  /** Durable change data capture. */
  readonly cdc: boolean;
  /** A single round trip for a statement batch. */
  readonly batchSingleRtt: boolean;
  /** Ordered protocol pipelining. */
  readonly pipeline: boolean;
  /** Parallel execution on independent connections. */
  readonly parallel: boolean;
  /** Native returning clause. */
  readonly returning: boolean;
  /** Lock rows while skipping existing locks. */
  readonly skipLocked: boolean;
  /** Dedicated Effect driver. */
  readonly effectDriver: boolean;
  /** Synchronization of an embedded replica. */
  readonly embeddedSync: boolean;
}

/** Type marker. Only the issuing adapter can verify the live handle's identity. */
export const TX_BRAND: unique symbol = Symbol('netscript.transaction');

/** Authority to use a set of spaces during one transaction callback. */
export interface DbTransactionHandle {
  /** Nominal marker for the transaction contract. */
  readonly [TX_BRAND]: true;
  /** Configured database target. */
  readonly target: string;
  /** Spaces granted to the callback. */
  readonly spaces: readonly string[];
  /** Savepoint depth, starting at zero. */
  readonly depth: number;
  /** Aborted on cancellation or callback exit. */
  readonly signal: AbortSignal;
}

/** Process-owned connection lifecycle. */
export interface DbConnectionPort extends AsyncDisposable {
  /** Configured database target. */
  readonly target: string;
  /** Features supported by this target. */
  readonly capabilities: DbCapabilities;
  /** Release the connection resources. Repeated calls must be safe. */
  close(): Promise<void>;
}

/** Run a single attempt on one physical connection. Nested calls use savepoints. */
export interface TransactionPort {
  /** Resolve after commit or reject after rollback. Never replay the callback. */
  transaction<T>(
    fn: (tx: DbTransactionHandle) => Promise<T>,
    options?: TransactionOptions & { readonly signal?: AbortSignal },
  ): Promise<T>;
}

/** Readiness probe independent of the connection lifecycle. */
export interface DbHealthPort {
  /** Check connectivity within the supplied deadline. */
  checkHealth(
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<DbOperations.DbHealthReport>;
}

/** Plan, verify and apply schema changes under an adapter-owned lock. */
export interface MigrationPort {
  /** Bind the requested spaces and observed baseline to a target. */
  plan(target: string, spaceIds?: readonly string[]): Promise<DbOperations.ExecutableMigrationPlan>;
  /** Revalidate the approved plan and baseline before applying it. */
  apply(
    plan: DbOperations.ExecutableMigrationPlan,
    options?: DbOperations.ApplyOptions,
  ): Promise<DbOperations.MigrationReceipt>;
  /** Compare the deployed schema with the expected state. */
  verifyNoDrift(target: string, spaceIds?: readonly string[]): Promise<DbOperations.DriftReport>;
}

/** Execute registered seed jobs for selected spaces. */
export interface SeedPort {
  /** Report the jobs that ran and those that were already applied. */
  seed(
    target: string,
    spaceIds?: readonly string[],
    options?: DbOperations.SeedOptions,
  ): Promise<DbOperations.SeedReceipt>;
}

/** Subscribe to committed changes with durable delivery before acknowledgement. */
export interface DbCdcPort {
  /** Start the subscription and return its shutdown handle. */
  start(
    spec: DbOperations.CdcSubscriptionSpec,
    handlers: DbOperations.CdcDeliveryHandlers,
  ): Promise<DbOperations.CdcRunnerHandle>;
}

/** Read aggregate counters without exporting queries or values. */
export interface DbTelemetryPort {
  /** Take a point-in-time snapshot. */
  snapshotMetrics(): DbOperations.QueryMetricsSnapshot;
}
