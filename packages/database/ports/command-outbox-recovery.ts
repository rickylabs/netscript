import type {
  ClaimedCommandOutboxRow,
  CommandOutboxAcceptance,
  CommandRelayFailureClass,
} from './command-outbox-relay.ts';
import type { CommandOutboxRetentionStore } from './command-outbox-retention.ts';

/** Ownership of one generation. The store checks expiry on its own clock. */
export type CommandOutboxLease = Pick<ClaimedCommandOutboxRow, 'id' | 'claimToken' | 'claimUntil'>;

/** One fresh generation, bounded to the number of available publisher slots. */
export type CommandRecoveryClaim = Readonly<{
  /** One through 64. */ limit: number;
  /** Two seconds through one minute. */ leaseMs: number;
  /** Maximum replacements after lease expiry, independent of failures. */ maxRecoveries: number;
  /** Alert when the replacement budget is exhausted. */ onParked?: (id: string) => void;
  /** Fresh opaque generation. */ claimToken: string;
}>;

/** Store-relative lease budget and verified failures preceding this claim. */
export type CommandRecoveryRow =
  & ClaimedCommandOutboxRow
  & Readonly<{
    /** Verified delivery failures only. */ failureCount: number;
    /** Deduct elapsed claim time before dispatch. */ remainingMs: number;
  }>;

/** Original terminal delivery plus an independent notification generation. */
export type CommandPendingRow =
  & CommandRecoveryRow
  & Readonly<{
    /** Persisted terminal reason. */ failure: CommandRelayFailureClass;
    /** Includes this provisional claim. A fenced unstarted return refunds it. */
    notificationAttempts: number;
    /** This claim replaced an expired notification lease, counting one interruption. */
    replacedExpired?: boolean;
  }>;

/** Null delay denotes a permanent failure. Unstarted work consumes no failure budget. */
export type CommandOutboxSettlement =
  & CommandOutboxLease
  & (
    | { result: 'published'; acceptance?: CommandOutboxAcceptance }
    | { result: 'failed'; failure: CommandRelayFailureClass; retryDelayMs: number | null }
    | { result: 'unstarted' }
  );

/** Opt-in recovery protocol. Never mix with legacy claimers on the same outbox. */
export interface CommandOutboxRecoveryStore extends CommandOutboxRetentionStore {
  /** Relative delays including lease expiry. Reject incompatible pending policies. */
  nextDue(terminalPolicy: string | null, signal: AbortSignal): Promise<{
    deliveryInMs: number | null;
    pendingInMs: number | null;
  }>;
  /** Claim due deliveries or park exhausted interrupted leases under lock. */
  claimDue(
    options: CommandRecoveryClaim,
    signal: AbortSignal,
  ): Promise<readonly CommandRecoveryRow[]>;
  /** Return only the IDs whose live generations were changed in this transaction. */
  settle(
    rows: readonly CommandOutboxSettlement[],
    policy: { maxFailures: number; terminalPolicy: string | null },
    signal: AbortSignal,
  ): Promise<readonly string[]>;
  /** Claim durable terminal notifications without changing the original attempt number. */
  claimPending(
    options: Omit<CommandRecoveryClaim, 'maxRecoveries' | 'onParked'> & { terminalPolicy: string },
    signal: AbortSignal,
  ): Promise<readonly CommandPendingRow[]>;
  /** Acknowledge, retry, or refund a never-started callback under its live generation. */
  settlePending(
    lease: CommandOutboxLease,
    outcome: 'ack' | 'unstarted' | { retryDelayMs: number },
    signal: AbortSignal,
  ): Promise<boolean>;
}

/** A migration or terminal policy must be reconciled before restarting. */
export class CommandRecoveryConfigurationError extends Error {}
