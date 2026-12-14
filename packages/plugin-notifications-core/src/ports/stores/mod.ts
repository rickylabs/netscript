/**
 * Six narrow backend-agnostic Store Ports plus the transactional Unit-of-Work port.
 *
 * @module
 */

import type { NotificationChannel } from '../../contract/types.ts';
import type { DeliveryOutcome } from '../../domain/delivery/types.ts';
import type {
  DeliveryIntentRecord,
  DeliveryLedgerEntry,
  DeliveryLedgerOutcomeStatus,
  DeliveryRecoveryRecord,
  InboxCounts,
  InboxItemRecord,
  InboxPreferencesDocument,
  InboxPreferencesPatch,
  InboxTabId,
  NotificationBindingOwner,
  NotificationBindingRecord,
  NotificationPlatform,
  PushEndpointRecord,
  RevokeBindingResult,
} from '../../domain/target/types.ts';
import type {
  NotificationMessageCorrelationPort,
  NotificationProviderHoldPort,
  NotificationSuppressionStorePort,
  QuarantinedIntentSummary,
  WebhookEventDedupePort,
} from './channels.ts';

export type {
  NotificationMessageCorrelationPort,
  NotificationMessageCorrelationRecord,
  NotificationProviderHoldPort,
  NotificationProviderHoldRecord,
  NotificationSuppressionRecord,
  NotificationSuppressionScope,
  NotificationSuppressionStorePort,
  QuarantinedIntentSummary,
  WebhookEventDedupePort,
} from './channels.ts';

/** Scope identifying one principal inside one tenant. */
export interface PrincipalScope {
  readonly tenantKey: string;
  readonly principalId: string;
  readonly recipientKey: string;
}

/** Paginated inbox query result. */
export interface InboxListResult {
  readonly items: readonly InboxItemRecord[];
  readonly nextCursor?: string | null;
  readonly counts?: InboxCounts;
}

/** Claimed due snooze returned by `claimDueSnoozes`. */
export interface ClaimedSnoozeRecord {
  readonly tenantKey: string;
  readonly recipientKey: string;
  readonly id: string;
  readonly expectedVersion: number;
  readonly expectedSnoozedUntil: Temporal.Instant;
  readonly leaseToken: string;
}

/** Result of atomically claiming an inbox action invocation. */
export type ClaimActionResult =
  | { readonly status: 'claimed'; readonly item: InboxItemRecord; readonly claimToken: string }
  | {
    readonly status: 'replay_completed';
    readonly summary?: string;
    readonly item: InboxItemRecord;
  }
  | { readonly status: 'in_progress' }
  | { readonly status: 'conflict' }
  | { readonly status: 'not_found' }
  | { readonly status: 'unavailable' };

/** Store port for principal in-app inbox items, tabs, snoozing, and action states. */
export interface NotificationInboxStorePort {
  readonly append: (item: InboxItemRecord, signal?: AbortSignal) => Promise<InboxItemRecord>;
  readonly list: (
    query: {
      readonly scope: PrincipalScope;
      readonly tab: InboxTabId;
      readonly cursor?: string | null;
      readonly limit: number;
      readonly includeCounts?: boolean;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<InboxListResult>;
  readonly getCounts: (scope: PrincipalScope, signal?: AbortSignal) => Promise<InboxCounts>;
  readonly getById: (
    scope: PrincipalScope,
    id: string,
    signal?: AbortSignal,
  ) => Promise<InboxItemRecord | undefined>;
  readonly markSeen: (
    scope: PrincipalScope,
    ids: readonly string[],
    seenAt: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly markRead: (
    scope: PrincipalScope,
    ids: readonly string[],
    readAt: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly markUnread: (
    scope: PrincipalScope,
    ids: readonly string[],
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly markAllRead: (
    scope: PrincipalScope,
    readAt: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly archive: (
    scope: PrincipalScope,
    ids: readonly string[],
    archivedAt: Temporal.Instant,
    signal?: AbortSignal,
    options?: {
      /** Cancel pending and deferred push intents for archived notifications in the same commit (default `true`). */
      readonly cancelPendingPush?: boolean;
      /** Optional explicit list of channels whose pending/deferred intents are cancelled on archive (default `['push']` when `cancelPendingPush !== false`). */
      readonly cancelPendingChannels?: readonly NotificationChannel[];
    },
  ) => Promise<number>;
  readonly unarchive: (
    scope: PrincipalScope,
    ids: readonly string[],
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly snooze: (
    scope: PrincipalScope,
    id: string,
    snoozedUntil: Temporal.Instant,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<InboxItemRecord | undefined>;
  readonly unsnooze: (
    scope: PrincipalScope,
    id: string,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<InboxItemRecord | undefined>;
  readonly claimDueSnoozes: (
    now: Temporal.Instant,
    limit: number,
    leaseDurationMs: number,
    signal?: AbortSignal,
  ) => Promise<readonly ClaimedSnoozeRecord[]>;
  readonly resurfaceIfDue: (
    claim: ClaimedSnoozeRecord,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<{ readonly resurfaced: boolean; readonly item?: InboxItemRecord }>;
  readonly claimActionInvocation: (
    input: {
      readonly scope: PrincipalScope;
      readonly notificationId: string;
      readonly actionId: string;
      readonly actionIdempotencyKey: string;
      readonly requestFingerprint: string;
      readonly expectedContractVersion: number;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<ClaimActionResult>;
  readonly settleActionInvocation: (
    input: {
      readonly scope: PrincipalScope;
      readonly notificationId: string;
      readonly actionId: string;
      readonly actionIdempotencyKey: string;
      readonly claimToken: string;
      readonly state: 'completed' | 'failed';
      readonly summary?: string;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<InboxItemRecord | undefined>;
  readonly deleteByRetention: (
    olderThan: Temporal.Instant,
    limit: number,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly eraseRecipient: (scope: PrincipalScope, signal?: AbortSignal) => Promise<number>;
}

/** Input to register an endpoint + generation-pinned owner binding transactionally. */
export interface RegisterEndpointBindingInput {
  readonly tenantKey: string;
  readonly provider: string;
  readonly addressDigest: string;
  readonly credentialVersion: string;
  readonly address: unknown;
  readonly owner: NotificationBindingOwner;
  readonly deviceId: string;
  readonly deviceLabel?: string;
  readonly platform?: NotificationPlatform;
  /** Maximum active bindings allowed for this owner (default 20 principal / 5 capability). */
  readonly maxBindingsPerOwner: number;
  readonly now: Temporal.Instant;
}

/** Result of registering an endpoint + binding. */
export type RegisterEndpointBindingResult =
  | {
    readonly ok: true;
    readonly endpoint: PushEndpointRecord;
    readonly binding: NotificationBindingRecord;
  }
  | {
    readonly ok: false;
    readonly code: 'TARGET_CAP_EXCEEDED';
    readonly activeCount: number;
    readonly cap: number;
  };

/** Active binding paired with its live generation-matched endpoint. */
export interface ActiveBindingWithEndpoint {
  readonly binding: NotificationBindingRecord;
  readonly endpoint: PushEndpointRecord;
}

/** Store port for normalized push endpoints and generation-pinned owner bindings. */
export interface NotificationTargetStorePort {
  readonly registerEndpointAndBinding: (
    input: RegisterEndpointBindingInput,
    signal?: AbortSignal,
  ) => Promise<RegisterEndpointBindingResult>;
  readonly getEndpointById: (
    tenantKey: string,
    endpointId: string,
    signal?: AbortSignal,
  ) => Promise<PushEndpointRecord | undefined>;
  readonly getBindingById: (
    tenantKey: string,
    bindingId: string,
    signal?: AbortSignal,
  ) => Promise<NotificationBindingRecord | undefined>;
  readonly listActiveBindingsForOwner: (
    tenantKey: string,
    owner:
      | { readonly type: 'principal'; readonly principalId: string }
      | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string },
    signal?: AbortSignal,
  ) => Promise<readonly ActiveBindingWithEndpoint[]>;
  readonly refreshSessionBinding: (
    tenantKey: string,
    bindingId: string,
    newSessionExpiresAt: Temporal.Instant,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<NotificationBindingRecord | undefined>;
  readonly revokeBinding: (
    tenantKey: string,
    bindingId: string,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<RevokeBindingResult>;
  readonly revokeBindingsBySession: (
    tenantKey: string,
    sessionId: string,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  readonly applyEndpointOutcome: (
    input: {
      readonly tenantKey: string;
      readonly endpointId: string;
      readonly expectedGeneration: number;
      readonly event:
        | { readonly type: 'accepted'; readonly attemptStartedAt: Temporal.Instant }
        | { readonly type: 'unregistered' }
        | { readonly type: 'target_invalid' }
        | { readonly type: 'bare_404' };
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<{ readonly applied: boolean; readonly endpoint?: PushEndpointRecord }>;
  readonly restoreProbationEndpoints: (
    tenantKey: string,
    provider: string,
    credentialVersion: string,
    now: Temporal.Instant,
    signal?: AbortSignal,
    relayOrigin?: string,
  ) => Promise<number>;
  readonly countActiveEndpointsForCredential: (
    provider: string,
    credentialVersion: string,
    signal?: AbortSignal,
    tenantKey?: string,
  ) => Promise<number>;
  readonly eraseOwner: (
    tenantKey: string,
    owner:
      | { readonly type: 'principal'; readonly principalId: string }
      | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string },
    signal?: AbortSignal,
  ) => Promise<number>;
}

/** Topic membership subscriber reference. */
export interface TopicSubscriberRef {
  readonly type: 'principal';
  readonly principalId: string;
}

/** Store port for named topics and cursor-paginated memberships. */
export interface NotificationTopicStorePort {
  readonly upsertTopic: (
    topic: { readonly tenantKey: string; readonly topicKey: string; readonly label?: string },
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly deleteTopic: (
    tenantKey: string,
    topicKey: string,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly subscribe: (
    tenantKey: string,
    topicKey: string,
    subscriber: TopicSubscriberRef,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly unsubscribe: (
    tenantKey: string,
    topicKey: string,
    subscriber: TopicSubscriberRef,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly listSubscribers: (
    tenantKey: string,
    topicKey: string,
    cursor: string | null | undefined,
    limit: number,
    signal?: AbortSignal,
  ) => Promise<
    { readonly subscribers: readonly TopicSubscriberRef[]; readonly nextCursor?: string | null }
  >;
  readonly eraseSubscriber: (
    tenantKey: string,
    subscriber: TopicSubscriberRef,
    signal?: AbortSignal,
  ) => Promise<number>;
}

/** Store port for versioned per-principal notification preferences with optimistic CAS. */
export interface NotificationPreferenceStorePort {
  readonly getPreferences: (
    scope: PrincipalScope,
    signal?: AbortSignal,
  ) => Promise<InboxPreferencesDocument | undefined>;
  readonly updatePreferences: (
    scope: PrincipalScope,
    patch: InboxPreferencesPatch,
    expectedVersion: number | undefined,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly ok: true; readonly document: InboxPreferencesDocument }
    | {
      readonly ok: false;
      readonly code: 'PREFERENCES_VERSION_CONFLICT';
      readonly current: InboxPreferencesDocument;
    }
  >;
  readonly eraseRecipient: (scope: PrincipalScope, signal?: AbortSignal) => Promise<void>;
}

/** Queued topic fan-out expansion task processed in bounded chunks. */
export interface FanoutTaskRecord {
  readonly taskId: string;
  readonly tenantKey: string;
  readonly topicKey: string;
  readonly notificationId: string;
  readonly idempotencyKey: string;
  readonly payloadJson: string;
  readonly cursor?: string | null;
  readonly status: 'pending' | 'completed' | 'expired';
  readonly version?: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAt?: Temporal.Instant;
  readonly expiresAt?: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Store port for lease-fenced delivery intents, topic fan-out tasks, and erasure fences. */
export interface NotificationOutboxStorePort {
  readonly enqueueIntents: (
    intents: readonly DeliveryIntentRecord[],
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly claimDueIntents: (
    now: Temporal.Instant,
    limit: number,
    leaseDurationMs: number,
    signal?: AbortSignal,
  ) => Promise<readonly DeliveryIntentRecord[]>;
  readonly markIntentSending: (
    deliveryId: string,
    leaseToken: string,
    expectedVersion: number,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<{ readonly ok: boolean; readonly intent?: DeliveryIntentRecord }>;
  readonly settleIntent: (
    input: {
      readonly deliveryId: string;
      readonly leaseToken: string;
      readonly expectedVersion: number;
      readonly nextStatus: 'accepted' | 'terminal' | 'ambiguous' | 'deferred';
      readonly nextAttemptAt?: Temporal.Instant;
      readonly outcome: DeliveryOutcome;
      readonly recovery?: DeliveryRecoveryRecord;
      /** When `true` (default for `accepted` and `terminal`), scrub `channelPayload` on settle. */
      readonly scrubPayload?: boolean;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<{ readonly ok: boolean }>;
  /**
   * Dedicated fenced transition for distributed wallet/quota holds (`RFC 0021 §4.5.2`):
   * transitions `sending -> deferred`, increments `attemptCount` for audit monotonicity, and
   * leaves `retryBudgetUsed` unchanged so wallet outages never exhaust retry budgets.
   */
  readonly settleWalletHold?: (
    input: {
      readonly deliveryId: string;
      readonly leaseToken: string;
      readonly expectedVersion: number;
      readonly holdUntil: Temporal.Instant;
      readonly outcome: DeliveryOutcome;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<{ readonly ok: boolean }>;
  readonly reapAbandonedSendingIntents: (
    now: Temporal.Instant,
    limit: number,
    signal?: AbortSignal,
  ) => Promise<readonly DeliveryIntentRecord[]>;
  readonly enqueueFanoutTask: (task: FanoutTaskRecord, signal?: AbortSignal) => Promise<void>;
  readonly listPendingFanoutTasks: (
    limit: number,
    signal?: AbortSignal,
  ) => Promise<readonly FanoutTaskRecord[]>;
  readonly claimPendingFanoutTasks?: (
    now: Temporal.Instant,
    limit: number,
    leaseDurationMs: number,
    signal?: AbortSignal,
  ) => Promise<readonly FanoutTaskRecord[]>;
  readonly advanceFanoutTask: (
    taskId: string,
    nextCursor: string | null,
    completed: boolean,
    now: Temporal.Instant,
    signal?: AbortSignal,
    options?: {
      readonly leaseToken?: string;
      readonly expectedVersion?: number;
      readonly terminalStatus?: 'completed' | 'expired';
    },
  ) => Promise<void>;
  readonly recordErasureFence: (
    tenantKey: string,
    recipientKey: string,
    erasedAt: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly getErasureFence: (
    tenantKey: string,
    recipientKey: string,
    signal?: AbortSignal,
  ) => Promise<Temporal.Instant | undefined>;
  readonly cancelPendingForOwner: (
    tenantKey: string,
    bindingIds: readonly string[],
    signal?: AbortSignal,
  ) => Promise<number>;
  /** Cancel all pending and deferred intents belonging to one notification (`#2908`, RFC 0021 §4.5.2). */
  readonly cancelPendingForNotification?: (
    tenantKey: string,
    notificationId: string,
    signal?: AbortSignal,
    options?: { readonly channels?: readonly NotificationChannel[] },
  ) => Promise<number>;
  /**
   * Cancel all `pending` and `deferred` intents across all channels for `(tenantKey, recipientKey)`
   * and scrub `channelPayload` + `recipientOwner` for GDPR erasure (RFC 0021 §4.5.1).
   */
  readonly cancelAndScrubForRecipient?: (
    tenantKey: string,
    recipientKey: string,
    now: Temporal.Instant,
    signal?: AbortSignal,
  ) => Promise<number>;
  /** List quarantined `ambiguous` intents for operator resolution (`#2917`). */
  readonly listQuarantinedIntents?: (
    query: {
      readonly tenantKey: string;
      readonly channel?: 'push' | 'email' | 'sms';
      readonly limit: number;
    },
    signal?: AbortSignal,
  ) => Promise<readonly QuarantinedIntentSummary[]>;
  /** Release one quarantined `ambiguous` intent back to `pending` for retry (`#2917`). */
  readonly releaseQuarantinedIntent?: (
    input: {
      readonly tenantKey: string;
      readonly deliveryId: string;
      readonly now: Temporal.Instant;
      /** When `true`, clears `recovery` and rotates the idempotency key for a fresh send attempt. */
      readonly forceFreshAttempt?: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<{ readonly released: boolean; readonly summary?: QuarantinedIntentSummary }>;
  /** Permanently abandon one quarantined `ambiguous` intent (`ambiguous -> terminal` + scrub, `#2917`). */
  readonly abandonQuarantinedIntent?: (
    input: {
      readonly tenantKey: string;
      readonly deliveryId: string;
      readonly reason?: string;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<{ readonly abandoned: boolean; readonly summary?: QuarantinedIntentSummary }>;
}

/** Store port for redacted immutable delivery attempt audit entries. */
export interface NotificationLedgerStorePort {
  readonly appendAttempt: (entry: DeliveryLedgerEntry, signal?: AbortSignal) => Promise<void>;
  readonly listAttempts: (
    filter: {
      readonly tenantKey?: string;
      readonly notificationId?: string;
      readonly channel?: NotificationChannel;
      readonly provider?: string;
      readonly outcomeStatus?: DeliveryLedgerOutcomeStatus;
      readonly cursor?: string | null;
      readonly limit: number;
    },
    signal?: AbortSignal,
  ) => Promise<
    { readonly entries: readonly DeliveryLedgerEntry[]; readonly nextCursor?: string | null }
  >;
  readonly deleteByRetention: (
    olderThan: Temporal.Instant,
    limit: number,
    signal?: AbortSignal,
  ) => Promise<number>;
}

/** Input to {@linkcode NotificationUnitOfWorkPort.commitNotificationOperation}. */
export interface CommitNotificationOperationInput {
  readonly opId: string;
  readonly tenantKey: string;
  readonly recipientKey?: string;
  readonly namespace: 'send' | 'action' | 'register';
  readonly idempotencyKey: string;
  readonly requestFingerprint: string;
  readonly notificationId: string;
  readonly inboxItem?: InboxItemRecord;
  readonly deliveryIntents?: readonly DeliveryIntentRecord[];
  readonly fanoutTask?: FanoutTaskRecord;
  readonly now: Temporal.Instant;
}

/** Result of committing an idempotent notification operation. */
export type CommitNotificationOperationResult =
  | { readonly status: 'committed'; readonly notificationId: string }
  | { readonly status: 'duplicate_replay'; readonly notificationId: string }
  | { readonly status: 'idempotency_conflict'; readonly existingNotificationId: string };

/** Read-only idempotency lookup record returned by {@linkcode NotificationUnitOfWorkPort.lookupNotificationOperation}. */
export interface NotificationOperationLookup {
  readonly notificationId: string;
  readonly requestFingerprint: string;
  readonly status: 'journaled' | 'reconciling' | 'completed';
}

/** Atomic operation journal & recovery unit-of-work port (handles unconfirmed Redis commits). */
export interface NotificationUnitOfWorkPort {
  readonly commitNotificationOperation: (
    input: CommitNotificationOperationInput,
    signal?: AbortSignal,
  ) => Promise<CommitNotificationOperationResult>;
  readonly reconcilePendingOperations: (
    now: Temporal.Instant,
    limit: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly reconciled: number; readonly failed: number }>;
  /** Read-only lookup of a previously recorded operation by idempotency key without side effects (`#2908`). */
  readonly lookupNotificationOperation?: (
    tenantKey: string,
    namespace: 'send' | 'action' | 'register',
    idempotencyKey: string,
    signal?: AbortSignal,
  ) => Promise<NotificationOperationLookup | undefined>;
}

/** Complete bundle of all notification store ports plus optional channel stores and health check (`#2912`, RFC 0021). */
export interface NotificationStores {
  readonly inbox: NotificationInboxStorePort;
  readonly targets: NotificationTargetStorePort;
  readonly topics: NotificationTopicStorePort;
  readonly preferences: NotificationPreferenceStorePort;
  readonly outbox: NotificationOutboxStorePort;
  readonly ledger: NotificationLedgerStorePort;
  readonly unitOfWork: NotificationUnitOfWorkPort;
  /** Optional suppression store for address channels (`email`, `sms`). */
  readonly suppressions?: NotificationSuppressionStorePort;
  /** Optional distributed provider wallet/quota hold store. */
  readonly providerHolds?: NotificationProviderHoldPort;
  /** Optional tenant-bound provider message correlation store for signed webhooks. */
  readonly messageCorrelations?: NotificationMessageCorrelationPort;
  /** Optional idempotent webhook event deduplication store. */
  readonly webhookDedupe?: WebhookEventDedupePort;
  /** Optional backend health probe used by `/health` (e.g. `SELECT 1` for PostgreSQL, `#2912`). */
  readonly healthCheck?: (
    signal?: AbortSignal,
  ) => Promise<{ readonly ok: boolean; readonly details?: string }>;
}
