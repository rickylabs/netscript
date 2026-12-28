/**
 * PostgreSQL command-store adapter, first-party transaction bridge, outbox relay store,
 * and pool-allocation helpers.
 * Construction opens no resource; the consumer owns permissions and connection lifecycle.
 *
 * @example
 * ```ts
 * import {
 *   createPostgresCommandClient,
 *   createPostgresCommandStore,
 * } from '@netscript/database/commands/postgres';
 *
 * const client = createPostgresCommandClient({
 *   connectionString: 'postgres://postgres:postgres@127.0.0.1:5432/app',
 * });
 * const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
 * await client.close();
 * ```
 * @module
 */
export {
  createPostgresCommandClient,
  type PostgresCommandClientHandle,
  type PostgresCommandClientOptions,
} from './src/commands/adapters/create-postgres-command-client.ts';
export {
  createPostgresCommandStore,
  type PostgresCommandStoreOptions,
} from './src/commands/adapters/create-postgres-command-store.ts';
export type { PostgresCommandClient } from './src/commands/ports/postgres-command-client.ts';

export {
  allocateConnections,
  type Allocation,
  type ConnectionPlan,
} from './src/adapters/postgres-connection-allocation.ts';

export type {
  CommandReceiptRow,
  CommandStoreCapabilities,
  CommandStorePort,
  CommandTransaction,
  CommandTransactionRequest,
  DatabaseProvider,
  IsolationLevel,
  ReceiptClaim,
  ReceiptClaimResult,
  ReceiptCompletion,
  StoredCommandAudit,
  StoredCommandOutbox,
  StoredCommandReceipt,
  TransactionClientPort,
  TransactionOptions,
} from './commands.ts';

export { createPostgresCommandOutboxRelayStore } from './src/commands/adapters/create-postgres-command-outbox-relay-store.ts';
export type {
  ClaimedCommandOutboxRow,
  CommandOutboxAcceptance,
  CommandOutboxClaim,
  CommandOutboxPublication,
  CommandOutboxRelayStore,
  CommandOutboxRelease,
  CommandRelayFailureClass,
} from './commands.ts';
export { COMMAND_RELAY_FAILURE_CLASSES } from './commands.ts';

export {
  bindPostgresCommandOutbox,
  type PostgresCommandOutboxWriter,
} from './src/commands/adapters/bind-postgres-command-outbox.ts';

export {
  COMMAND_RETENTION_DEFAULT_DAYS,
  COMMAND_RETENTION_MAX_PAGE_SIZE,
} from './ports/command-outbox-retention.ts';
export type {
  CommandOutboxRetentionRequest,
  CommandOutboxRetentionResult,
  CommandOutboxRetentionStore,
} from './ports/command-outbox-retention.ts';

export {
  type CommandOutboxLease,
  type CommandOutboxRecoveryStore,
  type CommandOutboxSettlement,
  type CommandPendingRow,
  type CommandRecoveryClaim,
  CommandRecoveryConfigurationError,
  type CommandRecoveryRow,
} from './commands.ts';
export type { PostgresCommandRecoveryOptions } from './src/commands/adapters/postgres-relay-recovery.ts';
export {
  createPostgresOutboxNotifier,
  createPostgresRelayListener,
  type PostgresOutboxNotifier,
  type PostgresRelayListener,
} from './src/commands/adapters/postgres-relay-wakeup.ts';
