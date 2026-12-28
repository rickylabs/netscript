/** How a worker delivery idempotency key was resolved. */
export type WorkerIdempotencySource = 'caller' | 'message-id' | 'payload-hash';

/**
 * Distinct operator-visible reason recorded when post-effect settlement is quarantined:
 * `post_effect_mark_applied_unconfirmed` when the applied mark could not be confirmed, and
 * `post_effect_execution_missing` when an applied effect's execution row no longer exists.
 */
export type WorkerSettlementQuarantineReason =
  | 'post_effect_mark_applied_unconfirmed'
  | 'post_effect_execution_missing';

/** Completion metadata linked to an applied marker so redelivery can finalize stranded rows. */
export type WorkerIdempotencyAppliedMetadata = Readonly<{
  /** Execution record identifier created for this applied delivery. */
  executionId?: string;
  /** Process-style exit code reported by the completed execution. */
  exitCode?: number;
  /** Bounded structured result payload reported by the completed execution. */
  result?: Record<string, unknown> | null;
  /** Optional error text carried on completion. */
  error?: string | null;
  /** Final status of the execution. Absent means `completed`. */
  status?: 'completed' | 'failed' | 'timeout' | 'cancelled' | 'quarantined';
  /**
   * ISO time until which the store has to keep the marker at least, when its own applied window
   * ends earlier. Set for a run whose id was given out before a worker took the message.
   */
  keepUntil?: string;
}>;

/** Durable quarantine record preventing auto-replay when post-effect markApplied is unconfirmed. */
export type WorkerIdempotencyQuarantineRecord = Readonly<{
  /** Namespaced idempotency key that was quarantined. */
  key: string;
  /** Runtime concept being applied. */
  concept: 'job' | 'task';
  /** Job or task identifier. */
  targetId: string;
  /** Execution record identifier stranded by the unconfirmed settlement, if created. */
  executionId?: string;
  /** Distinct operator-visible quarantine reason. */
  reason: WorkerSettlementQuarantineReason;
  /** Settlement failure classification that caused quarantine. */
  failureClass: string;
  /** Human-readable error detail from the failed settlement step. */
  errorMessage: string;
  /** ISO timestamp when quarantine was recorded. */
  quarantinedAt: string;
  /** Active claim owner token whose post-effect settlement failed, when known. */
  token?: string;
  /** Queue message identifier, when delivered via a queue. */
  messageId?: string;
}>;

/** Outcome returned when recording a durable post-effect quarantine entry. */
export type WorkerIdempotencyQuarantineResult =
  | Readonly<{
    status: 'quarantined';
    record: WorkerIdempotencyQuarantineRecord;
  }>
  | Readonly<{
    status: 'already_applied';
    appliedExecutionId?: string;
    appliedMetadata?: WorkerIdempotencyAppliedMetadata;
    /**
     * True when the proof is this delivery's own settled-receipt record: recovery already completed
     * its execution row, so the caller must not write that row again.
     */
    receiptSettled?: boolean;
  }>;

/** Input used to resolve and claim an applied key for one worker delivery. */
export type WorkerIdempotencyInput = Readonly<{
  /** Runtime concept being applied. */
  concept: 'job' | 'task';
  /** Job or task identifier. */
  targetId: string;
  /** Explicit caller-supplied idempotency key, if present. */
  idempotencyKey?: string;
  /** Queue message identifier, stable across redelivery for durable queue adapters. */
  messageId?: string;
  /** Broker delivery generation, increasing only after the previous visibility lease is lost. */
  deliveryCount?: number;
  /** Payload used for the hash fallback when no explicit key exists. */
  payload?: unknown;
  /** ISO time at which the trigger was accepted; a store may return it with the run of the key. */
  acceptedAt?: string;
}>;

/** Result returned when a worker delivery attempts to claim an applied key. */
export type WorkerIdempotencyClaim = Readonly<{
  /** Whether this delivery reserved the key and may run effects. */
  claimed: boolean;
  /** Namespaced key stored by the applied-keys backend. */
  key: string;
  /** Resolution source used before namespacing. */
  source: WorkerIdempotencySource;
  /** True only when a completed applied marker already exists. */
  alreadyApplied: boolean;
  /** Opaque owner token used to fence completion and release after queue redelivery. */
  token?: string;
  /** Execution identifier linked to an already-applied marker, when persisted. */
  appliedExecutionId?: string;
  /** Completion metadata linked to an already-applied marker, when persisted. */
  appliedMetadata?: WorkerIdempotencyAppliedMetadata;
  /** Queue message identifier that originally applied this marker, when known. */
  appliedMessageId?: string;
  /**
   * True when `alreadyApplied` came solely from the no-TTL pending-completion guard
   * (outside or without an active applied deduplication TTL).
   */
  pendingCompletionOnly?: boolean;
  /**
   * True when a durable settled-receipt record proves that this exact queue message already had
   * its provider effect applied and its execution row settled by another delivery or by
   * background recovery. The delivery must acknowledge without invoking the provider.
   */
  receiptSettled?: boolean;
  /** True when a durable quarantine marker blocks automatic provider replay. */
  quarantined?: boolean;
  /** Durable quarantine details when `quarantined` is true. */
  quarantine?: WorkerIdempotencyQuarantineRecord;
}>;

/**
 * At-least-once worker delivery with an applied-key guard window.
 * A crash after a remote effect and before markApplied can repeat that effect;
 * one effective application requires independently idempotent downstream persistence.
 */
export interface WorkerIdempotencyPort {
  /**
   * Identity shared by every port instance over the same durable namespace in this process.
   * In-process settlement recovery state (latches, admissions, pending completions) is scoped to
   * it, so two instances over one store coordinate. Without it, state is scoped to the port object.
   */
  readonly recoveryScope?: object;
  /** Atomically claim this delivery before running effects. */
  claim(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim>;
  /**
   * Mark a claimed key as applied: its run has a final result. The marker lives for `ttlMs` or the
   * store's own window, and at least until `metadata.keepUntil`.
   */
  markApplied(
    key: string,
    ttlMs?: number,
    token?: string,
    metadata?: WorkerIdempotencyAppliedMetadata,
  ): Promise<void>;
  /** Release an active claim after failed effects so retry can re-run. */
  release(key: string, token?: string): Promise<void>;
  /** Durably quarantine an unconfirmed post-effect delivery so redeliveries never auto-replay. */
  quarantine?(
    record: WorkerIdempotencyQuarantineRecord,
  ): Promise<WorkerIdempotencyQuarantineResult>;
  /** Read a durable quarantine record for an idempotency key, when present. */
  getQuarantined?(key: string): Promise<WorkerIdempotencyQuarantineRecord | null>;
  /**
   * Read-only lookup of existing durable settlement state (`quarantined`, pending completion,
   * or `alreadyApplied`) without acquiring a new active claim.
   */
  inspect?(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim | null>;
  /**
   * Clear the durable no-TTL pending-completion guard after `executionState.complete` commits.
   *
   * With `recordSettledReceipt`, the same atomic commit also stores a bounded settled-receipt
   * record for the queue message that applied the guarded effect, so that message's later
   * redelivery acknowledges without replaying the provider even after the guard is gone. The
   * message is named by the guard, else by a live applied marker for the same execution, else by
   * `settledMessageId`, which recovery passes when it already knows the applying message.
   */
  clearPendingCompletion?(
    key: string,
    executionId?: string,
    options?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
  ): Promise<void>;
}
