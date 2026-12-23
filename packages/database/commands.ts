/**
 * Transaction-bound command persistence contracts and logical rows.
 *
 * Providers bind all delegates to the same callback-derived business client. This
 * subpath has no service, saga, worker or queue dependency and needs no permissions.
 *
 * @example
 * ```ts
 * import type { CommandStorePort } from '@netscript/database/commands';
 * type Business = { update(expectedVersion: string): Promise<number> };
 * declare const store: CommandStorePort<Business>;
 * await store.transaction({ receiptClaimWaitMs: 0 }, async ({ business }) => {
 *   return await business.update('initial');
 * });
 * ```
 * @module
 */
export { createCommandStoreCapabilities } from './ports/command-store-capabilities.ts';
export type {
  CommandReceiptRow,
  CommandStoreCapabilities,
  CommandStorePort,
  CommandTransaction,
  CommandTransactionRequest,
  ReceiptClaim,
  ReceiptClaimResult,
  ReceiptCompletion,
  StoredCommandAudit,
  StoredCommandOutbox,
  StoredCommandReceipt,
} from './ports/command-store.ts';
export type {
  DatabaseProvider,
  IsolationLevel,
  TransactionOptions,
} from './ports/transaction-options.ts';

export { CommandStoreError, type CommandStoreFailure } from './ports/command-store-error.ts';

export type { TransactionClientPort } from './ports/transaction-client.ts';

export { COMMAND_RELAY_FAILURE_CLASSES } from './ports/command-outbox-relay.ts';
export type {
  ClaimedCommandOutboxRow,
  CommandOutboxAcceptance,
  CommandOutboxClaim,
  CommandOutboxPublication,
  CommandOutboxRelayStore,
  CommandOutboxRelease,
  CommandRelayFailureClass,
} from './ports/command-outbox-relay.ts';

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
} from './ports/command-outbox-recovery.ts';
