/**
 * Portable `@netscript/kv` store adapter implementing all six notification Store Ports plus the
 * transactional Unit-of-Work port (`commitNotificationOperation` + `reconcilePendingOperations`).
 *
 * Works identically across `MemoryKvAdapter`, `DenoKvAdapter`, and `@netscript/kv/redis` using
 * `_v: 1` versioned DTOs, colon-free non-numeric ASCII keys, atomic CAS checks, and explicit
 * recovery for `KvAtomicCommitUnconfirmedError`.
 *
 * @module
 */

import {
  type AtomicCheck,
  type AtomicMutation,
  KvAtomicCommitUnconfirmedError,
  type KvEntry,
  type KvKey,
  type KvStore,
} from '@netscript/kv';
import {
  type DeliveryLedgerEntry,
  evaluateEndpointOutcomeTransition,
  type InboxCounts,
  type InboxItemRecord,
  type InboxPreferencesDocument,
  type InboxTabId,
  type NotificationBindingRecord,
  type PushEndpointRecord,
} from '../../domain/target/mod.ts';
import { sha256Hex } from '../../ports/security/mod.ts';
import type {
  ActiveBindingWithEndpoint,
  ClaimedSnoozeRecord,
  CommitNotificationOperationInput,
  CommitNotificationOperationResult,
  FanoutTaskRecord,
  NotificationInboxStorePort,
  NotificationLedgerStorePort,
  NotificationOutboxStorePort,
  NotificationPreferenceStorePort,
  NotificationStores,
  NotificationTargetStorePort,
  NotificationTopicStorePort,
  NotificationUnitOfWorkPort,
  PrincipalScope,
  QuarantinedIntentSummary,
  TopicSubscriberRef,
} from '../../ports/stores/mod.ts';
import { createKvNotificationChannelStores } from './channel-stores.ts';
import {
  decodeInstant,
  encodeInstant,
  encodeKvSegment,
  formatSortableTimestamp,
  fromBindingDto,
  fromEndpointDto,
  fromFanoutDto,
  fromInboxItemDto,
  fromIntentDto,
  fromLedgerDto,
  fromPreferencesDto,
  type PersistedBindingDto,
  type PersistedEndpointDto,
  type PersistedFanoutDto,
  type PersistedInboxItemDto,
  type PersistedIntentDto,
  type PersistedLedgerDto,
  type PersistedPreferencesDto,
  toBindingDto,
  toEndpointDto,
  toFanoutDto,
  toInboxItemDto,
  toIntentDto,
  toLedgerDto,
  toPreferencesDto,
} from './codecs.ts';

/** Options for {@linkcode createKvNotificationStores}. */
export interface CreateKvNotificationStoresOptions {
  /** Root key namespace prefix (default `'ns_notif'`). */
  readonly namespace?: string;
}

interface PersistedIdempotencyDto {
  readonly _v: 1;
  readonly opId: string;
  readonly notificationId: string;
  readonly requestFingerprint: string;
  readonly status: 'journaled' | 'reconciling' | 'completed';
  readonly createdAtIso: string;
}

interface PersistedOpJournalDto {
  readonly _v: 1;
  readonly opId: string;
  readonly tenantKey: string;
  readonly recipientKey?: string;
  readonly namespace: 'send' | 'action' | 'register';
  readonly idempotencyHash: string;
  readonly requestFingerprint: string;
  readonly notificationId: string;
  readonly status: 'journaled' | 'reconciling' | 'completed';
  readonly inboxItem?: PersistedInboxItemDto;
  readonly deliveryIntents?: readonly PersistedIntentDto[];
  readonly intentChunkCount?: number;
  readonly fanoutTask?: PersistedFanoutDto;
  readonly createdAtIso: string;
}

interface PersistedActionClaimDto {
  readonly _v: 1;
  readonly notificationId: string;
  readonly actionId: string;
  readonly requestFingerprint: string;
  readonly claimToken?: string;
  readonly state: 'pending' | 'completed' | 'failed';
  readonly summary?: string;
  readonly leaseExpiresAtIso?: string;
  readonly updatedAtIso: string;
}

interface PersistedActionLockDto {
  readonly _v: 1;
  readonly claimToken: string;
  readonly actionIdempotencyKey: string;
  readonly leaseExpiresAtIso: string;
  readonly settled?: boolean;
}

function ownerKeyParts(
  owner:
    | { readonly type: 'principal'; readonly principalId: string }
    | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string },
): readonly string[] {
  return owner.type === 'principal'
    ? [encodeKvSegment('op', owner.principalId)]
    : ['oc', encodeKvSegment('sc', owner.capabilityScope), encodeKvSegment('gr', owner.grantId)];
}

function ownersMatch(
  stored:
    | { readonly type: 'principal'; readonly principalId: string }
    | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string },
  expected:
    | { readonly type: 'principal'; readonly principalId: string }
    | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string },
): boolean {
  if (stored.type !== expected.type) return false;
  if (stored.type === 'principal' && expected.type === 'principal') {
    return stored.principalId === expected.principalId;
  }
  if (stored.type === 'capability' && expected.type === 'capability') {
    return (
      stored.capabilityScope === expected.capabilityScope &&
      stored.grantId === expected.grantId
    );
  }
  return false;
}

function isBindingOwnerExpired(
  owner: PersistedBindingDto['owner'],
  now: Temporal.Instant,
): boolean {
  if (owner.type === 'principal' && owner.sessionExpiresAtIso) {
    return Temporal.Instant.compare(decodeInstant(owner.sessionExpiresAtIso), now) <= 0;
  }
  if (owner.type === 'capability' && owner.grantExpiresAtIso) {
    return Temporal.Instant.compare(decodeInstant(owner.grantExpiresAtIso), now) <= 0;
  }
  return false;
}

function extractRelayOriginFromAddress(provider: string, address: unknown): string | undefined {
  if (provider === 'fcm') return 'https://fcm.googleapis.com';
  if (typeof address === 'object' && address !== null && 'endpoint' in address) {
    const ep = (address as { readonly endpoint?: unknown }).endpoint;
    if (typeof ep === 'string') {
      try {
        return new URL(ep).origin;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function formatReverseSortableTimestamp(instant: Temporal.Instant): string {
  const maxMs = 9_999_999_999_999_999n;
  const epochMs = BigInt(Math.max(0, instant.epochMilliseconds));
  const inv = epochMs >= maxMs ? 0n : maxMs - epochMs;
  return `r_${inv.toString().padStart(16, '0')}`;
}

function formatLegacyReverseSortableTimestamp(instant: Temporal.Instant): string {
  const maxMs = 9_999_999_999_999_999;
  const inv = Math.max(0, maxMs - instant.epochMilliseconds);
  return `r_${String(inv).padStart(16, '0')}`;
}

function itemBelongsToTab(item: InboxItemRecord, tab: InboxTabId): boolean {
  if (tab === 'archived') return item.archivedAt !== null && item.archivedAt !== undefined;
  if (item.archivedAt !== null && item.archivedAt !== undefined) return false;
  if (tab === 'snoozed') return item.snoozedUntil !== null && item.snoozedUntil !== undefined;
  if (item.snoozedUntil !== null && item.snoozedUntil !== undefined) return false;
  if (tab === 'unread') return item.readAt === null || item.readAt === undefined;
  return true;
}

async function collectList<T>(
  kv: KvStore,
  prefix: KvKey,
  limit?: number,
): Promise<KvEntry<T>[]> {
  const out: KvEntry<T>[] = [];
  for await (const entry of kv.list<T>({ prefix, ...(limit !== undefined ? { limit } : {}) })) {
    out.push(entry);
    if (limit !== undefined && out.length >= limit) break;
  }
  return out;
}

/**
 * Create the complete {@linkcode NotificationStores} bundle backed by an atomic-capable
 * `@netscript/kv` store.
 */
export function createKvNotificationStores(
  kv: KvStore,
  options: CreateKvNotificationStoresOptions = {},
): NotificationStores {
  if (typeof kv.atomic !== 'function') {
    throw new TypeError(
      'createKvNotificationStores requires an atomic-capable KvStore (kv.atomic must be a function).',
    );
  }
  const atomicCommit = (
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ) => kv.atomic!(checks, mutations);

  const ns = options.namespace ?? 'ns_notif';

  const tSeg = (tenantKey: string) => encodeKvSegment('t', tenantKey);
  const rSeg = (recipientKey: string) => encodeKvSegment('r', recipientKey);

  const recipientIntentIndexKey = (
    tenantKey: string,
    recipientKey: string,
    deliveryId: string,
  ): KvKey => [
    ns,
    'outbox_rcpt',
    tSeg(tenantKey),
    rSeg(recipientKey),
    encodeKvSegment('d', deliveryId),
  ];

  const quarantinedIntentIndexKey = (tenantKey: string, deliveryId: string): KvKey => [
    ns,
    'outbox_quarantined',
    tSeg(tenantKey),
    encodeKvSegment('d', deliveryId),
  ];

  const toQuarantinedSummary = (dto: PersistedIntentDto): QuarantinedIntentSummary => {
    const rec = fromIntentDto(dto);
    return {
      deliveryId: rec.deliveryId,
      notificationId: rec.notificationId,
      tenantKey: rec.tenantKey,
      channel: rec.channel ?? 'push',
      provider: rec.provider,
      auditRecipientDigest: rec.auditRecipientDigest ??
        (rec.recipientKey ? rec.recipientKey.slice(0, 16) : ''),
      attemptCount: rec.attemptCount,
      ...(dto.lastOutcomeReasonCode ? { reasonCode: dto.lastOutcomeReasonCode } : {}),
      ...(rec.recovery ? { recovery: rec.recovery } : {}),
      expiresAt: rec.expiresAt,
      updatedAt: rec.updatedAt,
    };
  };

  const inboxPrimaryKey = (tenantKey: string, recipientKey: string, id: string): KvKey => [
    ns,
    'inbox',
    tSeg(tenantKey),
    rSeg(recipientKey),
    encodeKvSegment('i', id),
  ];

  const actionClaimKey = (
    tenantKey: string,
    recipientKey: string,
    notificationId: string,
    actionId: string,
    actionIdempotencyKey: string,
  ): KvKey => [
    ns,
    'act',
    tSeg(tenantKey),
    rSeg(recipientKey),
    encodeKvSegment('i', notificationId),
    encodeKvSegment('a', actionId),
    encodeKvSegment('k', actionIdempotencyKey),
  ];

  const actionLockKey = (
    tenantKey: string,
    recipientKey: string,
    notificationId: string,
    actionId: string,
  ): KvKey => [
    ns,
    'act_lock',
    tSeg(tenantKey),
    rSeg(recipientKey),
    encodeKvSegment('i', notificationId),
    encodeKvSegment('a', actionId),
  ];

  const snoozeDueKey = (
    snoozedUntil: Temporal.Instant,
    tenantKey: string,
    recipientKey: string,
    id: string,
  ): KvKey => [
    ns,
    'snooze_due',
    formatSortableTimestamp(snoozedUntil),
    tSeg(tenantKey),
    rSeg(recipientKey),
    encodeKvSegment('i', id),
  ];

  const snoozeActiveKey = (tenantKey: string, recipientKey: string, id: string): KvKey => [
    ns,
    'snooze_active',
    tSeg(tenantKey),
    rSeg(recipientKey),
    encodeKvSegment('i', id),
  ];

  const endpointKey = (tenantKey: string, endpointId: string): KvKey => [
    ns,
    'ep',
    tSeg(tenantKey),
    encodeKvSegment('e', endpointId),
  ];

  const endpointByDigestKey = (
    tenantKey: string,
    provider: string,
    addressDigest: string,
  ): KvKey => [
    ns,
    'ep_dig',
    tSeg(tenantKey),
    encodeKvSegment('p', provider),
    encodeKvSegment('h', addressDigest),
  ];

  const bindingKey = (tenantKey: string, bindingId: string): KvKey => [
    ns,
    'bind',
    tSeg(tenantKey),
    encodeKvSegment('b', bindingId),
  ];

  const bindingByOwnerKey = (
    tenantKey: string,
    owner:
      | { readonly type: 'principal'; readonly principalId: string }
      | { readonly type: 'capability'; readonly capabilityScope: string; readonly grantId: string },
    bindingId: string,
  ): KvKey => [
    ns,
    'bind_own',
    tSeg(tenantKey),
    ...ownerKeyParts(owner),
    encodeKvSegment('b', bindingId),
  ];

  const bindingByEndpointKey = (
    tenantKey: string,
    endpointId: string,
    bindingId: string,
  ): KvKey => [
    ns,
    'bind_ep',
    tSeg(tenantKey),
    encodeKvSegment('e', endpointId),
    encodeKvSegment('b', bindingId),
  ];

  const intentKey = (deliveryId: string): KvKey => [ns, 'outbox', encodeKvSegment('d', deliveryId)];
  const activeIntentIndexKey = (deliveryId: string): KvKey => [
    ns,
    'outbox_active',
    encodeKvSegment('d', deliveryId),
  ];
  const dueIntentIndexKey = (nextAttemptAt: Temporal.Instant, deliveryId: string): KvKey => [
    ns,
    'outbox_due',
    formatSortableTimestamp(nextAttemptAt),
    encodeKvSegment('d', deliveryId),
  ];
  const notificationIntentIndexKey = (
    tenantKey: string,
    notificationId: string,
    deliveryId: string,
  ): KvKey => [
    ns,
    'outbox_ntf',
    tSeg(tenantKey),
    encodeKvSegment('n', notificationId),
    encodeKvSegment('d', deliveryId),
  ];
  const fanoutKey = (taskId: string): KvKey => [ns, 'fanout', encodeKvSegment('f', taskId)];
  const pendingFanoutIndexKey = (taskId: string): KvKey => [
    ns,
    'fanout_pending',
    encodeKvSegment('f', taskId),
  ];
  const erasureFenceKey = (tenantKey: string, recipientKey: string): KvKey => [
    ns,
    'erased',
    tSeg(tenantKey),
    rSeg(recipientKey),
  ];
  const prefsKey = (tenantKey: string, recipientKey: string): KvKey => [
    ns,
    'prefs',
    tSeg(tenantKey),
    rSeg(recipientKey),
  ];
  const ledgerKey = (recordedAt: Temporal.Instant, id: string): KvKey => [
    ns,
    'ledger',
    formatSortableTimestamp(recordedAt),
    encodeKvSegment('l', id),
  ];
  const ledgerDescKey = (recordedAt: Temporal.Instant, id: string): KvKey => [
    ns,
    'ledger_desc',
    formatReverseSortableTimestamp(recordedAt),
    encodeKvSegment('l', id),
  ];
  const ledgerTenantKey = (tenantKey: string, recordedAt: Temporal.Instant, id: string): KvKey => [
    ns,
    'ledger_t',
    tSeg(tenantKey),
    formatReverseSortableTimestamp(recordedAt),
    encodeKvSegment('l', id),
  ];
  const journalChunkKey = (tenantKey: string, opId: string, index: number): KvKey => [
    ns,
    'op_chunk',
    tSeg(tenantKey),
    encodeKvSegment('op', opId),
    index,
  ];

  async function listScopeItems(scope: PrincipalScope): Promise<InboxItemRecord[]> {
    const rows = await collectList<PersistedInboxItemDto>(kv, [
      ns,
      'inbox',
      tSeg(scope.tenantKey),
      rSeg(scope.recipientKey),
    ]);
    return rows
      .map((r) => fromInboxItemDto(r.value))
      .sort((a, b) => {
        const cmp = Temporal.Instant.compare(b.createdAt, a.createdAt);
        return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
      });
  }

  function computeCounts(items: readonly InboxItemRecord[]): InboxCounts {
    let all = 0;
    let unread = 0;
    let snoozed = 0;
    let archived = 0;
    for (const item of items) {
      if (item.archivedAt) {
        archived++;
      } else if (item.snoozedUntil) {
        snoozed++;
      } else {
        all++;
        if (!item.readAt) unread++;
      }
    }
    return { all, unread, snoozed, archived };
  }

  const inbox: NotificationInboxStorePort = {
    append: async (item) => {
      const key = inboxPrimaryKey(item.tenantKey, item.recipientKey, item.id);
      const dto = toInboxItemDto(item);
      const muts: AtomicMutation[] = [{ type: 'set', key, value: dto }];
      if (dto.snoozedUntilIso !== null && dto.archivedAtIso === null && item.snoozedUntil) {
        const ptr = {
          tenantKey: item.tenantKey,
          recipientKey: item.recipientKey,
          id: item.id,
          snoozedUntilIso: dto.snoozedUntilIso,
        };
        muts.push({
          type: 'set',
          key: snoozeActiveKey(item.tenantKey, item.recipientKey, item.id),
          value: ptr,
        });
        muts.push({
          type: 'set',
          key: snoozeDueKey(item.snoozedUntil, item.tenantKey, item.recipientKey, item.id),
          value: ptr,
        });
      }
      await atomicCommit([], muts);
      return item;
    },

    list: async ({ scope, tab, cursor, limit, includeCounts }) => {
      const allItems = await listScopeItems(scope);
      const filtered = allItems.filter((item) => itemBelongsToTab(item, tab));
      let startIdx = 0;
      if (cursor) {
        const idx = filtered.findIndex(
          (item) => `${item.createdAt.epochMilliseconds}_${item.id}` === cursor,
        );
        if (idx >= 0) startIdx = idx + 1;
      }
      const bounded = Math.max(1, Math.min(limit, 100));
      const slice = filtered.slice(startIdx, startIdx + bounded);
      const last = slice[slice.length - 1];
      const hasMore = startIdx + bounded < filtered.length;
      const nextCursor = hasMore && last ? `${last.createdAt.epochMilliseconds}_${last.id}` : null;
      return {
        items: slice,
        nextCursor,
        ...(includeCounts ? { counts: computeCounts(allItems) } : {}),
      };
    },

    getCounts: async (scope) => {
      const allItems = await listScopeItems(scope);
      return computeCounts(allItems);
    },

    getById: async (scope, id) => {
      const entry = await kv.get<PersistedInboxItemDto>(
        inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id),
      );
      return entry ? fromInboxItemDto(entry.value) : undefined;
    },

    markSeen: async (scope, ids, seenAt) => {
      let updated = 0;
      for (const id of ids) {
        const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
        const entry = await kv.get<PersistedInboxItemDto>(key);
        if (!entry || entry.value.seenAtIso !== null) continue;
        const next: PersistedInboxItemDto = {
          ...entry.value,
          version: entry.value.version + 1,
          seenAtIso: encodeInstant(seenAt),
          updatedAtIso: encodeInstant(seenAt),
        };
        const res = await atomicCommit(
          [{ key, versionstamp: entry.versionstamp ?? null }],
          [{ type: 'set', key, value: next }],
        );
        if (res.ok) updated++;
      }
      return updated;
    },

    markRead: async (scope, ids, readAt) => {
      let updated = 0;
      for (const id of ids) {
        const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
        const entry = await kv.get<PersistedInboxItemDto>(key);
        if (!entry || entry.value.readAtIso !== null) continue;
        const next: PersistedInboxItemDto = {
          ...entry.value,
          version: entry.value.version + 1,
          seenAtIso: entry.value.seenAtIso ?? encodeInstant(readAt),
          readAtIso: encodeInstant(readAt),
          updatedAtIso: encodeInstant(readAt),
        };
        const res = await atomicCommit(
          [{ key, versionstamp: entry.versionstamp ?? null }],
          [{ type: 'set', key, value: next }],
        );
        if (res.ok) updated++;
      }
      return updated;
    },

    markUnread: async (scope, ids, now) => {
      let updated = 0;
      for (const id of ids) {
        const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
        const entry = await kv.get<PersistedInboxItemDto>(key);
        if (!entry || entry.value.readAtIso === null) continue;
        const next: PersistedInboxItemDto = {
          ...entry.value,
          version: entry.value.version + 1,
          readAtIso: null,
          updatedAtIso: encodeInstant(now),
        };
        const res = await atomicCommit(
          [{ key, versionstamp: entry.versionstamp ?? null }],
          [{ type: 'set', key, value: next }],
        );
        if (res.ok) updated++;
      }
      return updated;
    },

    markAllRead: async (scope, readAt) => {
      const items = await listScopeItems(scope);
      const unreadIds = items
        .filter((item) => !item.archivedAt && !item.snoozedUntil && !item.readAt)
        .map((item) => item.id);
      return await inbox.markRead(scope, unreadIds, readAt);
    },

    archive: async (scope, ids, archivedAt, _signal, options) => {
      const cancelChannels = options?.cancelPendingChannels ??
        (options?.cancelPendingPush !== false ? ['push'] : []);
      const cancelChannelSet = new Set(cancelChannels);
      let updated = 0;
      for (const id of ids) {
        for (let attempt = 0; attempt < 5; attempt++) {
          const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
          const entry = await kv.get<PersistedInboxItemDto>(key);
          if (!entry || entry.value.archivedAtIso !== null) break;
          const next: PersistedInboxItemDto = {
            ...entry.value,
            version: entry.value.version + 1,
            archivedAtIso: encodeInstant(archivedAt),
            snoozedUntilIso: null,
            snoozeLeaseToken: undefined,
            snoozeLeaseUntilMs: undefined,
            updatedAtIso: encodeInstant(archivedAt),
          };
          const checks: AtomicCheck[] = [{ key, versionstamp: entry.versionstamp ?? null }];
          const muts: AtomicMutation[] = [
            { type: 'set', key, value: next },
            { type: 'delete', key: snoozeActiveKey(scope.tenantKey, scope.recipientKey, id) },
          ];
          if (entry.value.snoozedUntilIso) {
            muts.push({
              type: 'delete',
              key: snoozeDueKey(
                decodeInstant(entry.value.snoozedUntilIso),
                scope.tenantKey,
                scope.recipientKey,
                id,
              ),
            });
          }
          if (cancelChannelSet.size > 0) {
            const ntfPtrs = await collectList<{ readonly deliveryId: string }>(kv, [
              ns,
              'outbox_ntf',
              tSeg(scope.tenantKey),
              encodeKvSegment('n', id),
            ]);
            for (const ptr of ntfPtrs) {
              const iKey = intentKey(ptr.value.deliveryId);
              const iRow = await kv.get<PersistedIntentDto>(iKey);
              if (!iRow) {
                muts.push({ type: 'delete', key: ptr.key });
                continue;
              }
              const intentChannel = iRow.value.channel ?? 'push';
              if (
                cancelChannelSet.has(intentChannel) &&
                (iRow.value.status === 'pending' || iRow.value.status === 'deferred')
              ) {
                checks.push({ key: iKey, versionstamp: iRow.versionstamp ?? null });
                muts.push({
                  type: 'set',
                  key: iKey,
                  value: {
                    ...iRow.value,
                    status: 'terminal',
                    attemptVersion: iRow.value.attemptVersion + 1,
                    lastOutcomeStatus: 'suppressed',
                    lastOutcomeReasonCode: 'notification_archived',
                    channelPayload: undefined,
                    updatedAtIso: encodeInstant(archivedAt),
                  } satisfies PersistedIntentDto,
                });
                muts.push({ type: 'delete', key: activeIntentIndexKey(iRow.value.deliveryId) });
                muts.push({
                  type: 'delete',
                  key: dueIntentIndexKey(
                    decodeInstant(iRow.value.nextAttemptAtIso),
                    iRow.value.deliveryId,
                  ),
                });
                muts.push({ type: 'delete', key: ptr.key });
                if (iRow.value.recipientKey) {
                  muts.push({
                    type: 'delete',
                    key: recipientIntentIndexKey(
                      iRow.value.tenantKey,
                      iRow.value.recipientKey,
                      iRow.value.deliveryId,
                    ),
                  });
                }
              }
            }
          }
          const res = await atomicCommit(checks, muts);
          if (res.ok) {
            updated++;
            break;
          }
        }
      }
      return updated;
    },

    unarchive: async (scope, ids, now) => {
      let updated = 0;
      for (const id of ids) {
        const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
        const entry = await kv.get<PersistedInboxItemDto>(key);
        if (!entry || entry.value.archivedAtIso === null) continue;
        const next: PersistedInboxItemDto = {
          ...entry.value,
          version: entry.value.version + 1,
          archivedAtIso: null,
          updatedAtIso: encodeInstant(now),
        };
        const res = await atomicCommit(
          [{ key, versionstamp: entry.versionstamp ?? null }],
          [{ type: 'set', key, value: next }],
        );
        if (res.ok) updated++;
      }
      return updated;
    },

    snooze: async (scope, id, snoozedUntil, now) => {
      const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
      const entry = await kv.get<PersistedInboxItemDto>(key);
      if (!entry) return undefined;
      const snoozedUntilIso = encodeInstant(snoozedUntil);
      const next: PersistedInboxItemDto = {
        ...entry.value,
        version: entry.value.version + 1,
        archivedAtIso: null,
        snoozedUntilIso,
        snoozeLeaseToken: undefined,
        snoozeLeaseUntilMs: undefined,
        updatedAtIso: encodeInstant(now),
      };
      const ptr = {
        tenantKey: scope.tenantKey,
        recipientKey: scope.recipientKey,
        id,
        snoozedUntilIso,
      };
      const muts: AtomicMutation[] = [
        { type: 'set', key, value: next },
        { type: 'set', key: snoozeActiveKey(scope.tenantKey, scope.recipientKey, id), value: ptr },
        {
          type: 'set',
          key: snoozeDueKey(snoozedUntil, scope.tenantKey, scope.recipientKey, id),
          value: ptr,
        },
      ];
      if (entry.value.snoozedUntilIso) {
        muts.push({
          type: 'delete',
          key: snoozeDueKey(
            decodeInstant(entry.value.snoozedUntilIso),
            scope.tenantKey,
            scope.recipientKey,
            id,
          ),
        });
      }
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        muts,
      );
      return res.ok ? fromInboxItemDto(next) : undefined;
    },

    unsnooze: async (scope, id, now) => {
      const key = inboxPrimaryKey(scope.tenantKey, scope.recipientKey, id);
      const entry = await kv.get<PersistedInboxItemDto>(key);
      if (!entry) return undefined;
      const next: PersistedInboxItemDto = {
        ...entry.value,
        version: entry.value.version + 1,
        snoozedUntilIso: null,
        snoozeLeaseToken: undefined,
        snoozeLeaseUntilMs: undefined,
        updatedAtIso: encodeInstant(now),
      };
      const muts: AtomicMutation[] = [
        { type: 'set', key, value: next },
        { type: 'delete', key: snoozeActiveKey(scope.tenantKey, scope.recipientKey, id) },
      ];
      if (entry.value.snoozedUntilIso) {
        muts.push({
          type: 'delete',
          key: snoozeDueKey(
            decodeInstant(entry.value.snoozedUntilIso),
            scope.tenantKey,
            scope.recipientKey,
            id,
          ),
        });
      }
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        muts,
      );
      return res.ok ? fromInboxItemDto(next) : undefined;
    },

    claimDueSnoozes: async (now, limit, leaseDurationMs) => {
      // Chronologically ordered due-time index: a due snooze behind 1,000 future snoozes is ALWAYS first!
      const claims: ClaimedSnoozeRecord[] = [];
      const claimedKeys = new Set<string>();
      const nowMs = now.epochMilliseconds;

      const tryClaimSnooze = async (
        ptr: {
          readonly tenantKey: string;
          readonly recipientKey: string;
          readonly id: string;
          readonly snoozedUntilIso?: string;
        },
        ptrKey: KvKey,
        strictDueMatch: boolean,
      ): Promise<void> => {
        const dedupId = `${ptr.tenantKey}\0${ptr.recipientKey}\0${ptr.id}`;
        if (claimedKeys.has(dedupId)) return;
        const primaryKey = inboxPrimaryKey(ptr.tenantKey, ptr.recipientKey, ptr.id);
        const row = await kv.get<PersistedInboxItemDto>(primaryKey);
        const dto = row?.value;
        if (
          !row ||
          !dto ||
          dto.archivedAtIso !== null ||
          dto.snoozedUntilIso === null ||
          (strictDueMatch && ptr.snoozedUntilIso && dto.snoozedUntilIso !== ptr.snoozedUntilIso)
        ) {
          await kv.delete(ptrKey);
          return;
        }
        const dueAt = decodeInstant(dto.snoozedUntilIso);
        if (Temporal.Instant.compare(dueAt, now) > 0) return;
        if (dto.snoozeLeaseUntilMs !== undefined && dto.snoozeLeaseUntilMs > nowMs) return;

        const leaseToken = crypto.randomUUID();
        const next: PersistedInboxItemDto = {
          ...dto,
          snoozeLeaseToken: leaseToken,
          snoozeLeaseUntilMs: nowMs + leaseDurationMs,
        };
        const res = await atomicCommit(
          [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
          [{ type: 'set', key: primaryKey, value: next }],
        );
        if (res.ok) {
          claimedKeys.add(dedupId);
          claims.push({
            tenantKey: dto.tenantKey,
            recipientKey: dto.recipientKey,
            id: dto.id,
            expectedVersion: dto.version,
            expectedSnoozedUntil: dueAt,
            leaseToken,
          });
        }
      };

      for await (
        const ptr of kv.list<{
          readonly tenantKey: string;
          readonly recipientKey: string;
          readonly id: string;
          readonly snoozedUntilIso: string;
        }>({ prefix: [ns, 'snooze_due'] })
      ) {
        if (claims.length >= limit) break;
        const indexedDue = decodeInstant(ptr.value.snoozedUntilIso);
        if (Temporal.Instant.compare(indexedDue, now) > 0) {
          break;
        }
        await tryClaimSnooze(ptr.value, ptr.key, true);
      }

      // Backward-compatible fallback for records written under prior KV layout (snooze_active only)
      if (claims.length < limit) {
        for await (
          const ptr of kv.list<{
            readonly tenantKey: string;
            readonly recipientKey: string;
            readonly id: string;
            readonly snoozedUntilIso?: string;
          }>({ prefix: [ns, 'snooze_active'] })
        ) {
          if (claims.length >= limit) break;
          if (
            ptr.value.snoozedUntilIso &&
            Temporal.Instant.compare(decodeInstant(ptr.value.snoozedUntilIso), now) > 0
          ) {
            continue;
          }
          await tryClaimSnooze(ptr.value, ptr.key, false);
        }
      }

      return claims;
    },

    resurfaceIfDue: async (claim, now) => {
      const key = inboxPrimaryKey(claim.tenantKey, claim.recipientKey, claim.id);
      const entry = await kv.get<PersistedInboxItemDto>(key);
      const dto = entry?.value;
      if (
        !entry ||
        !dto ||
        dto.version !== claim.expectedVersion ||
        dto.archivedAtIso !== null ||
        dto.snoozedUntilIso === null ||
        dto.snoozeLeaseToken !== claim.leaseToken
      ) {
        return { resurfaced: false };
      }
      const currentDue = decodeInstant(dto.snoozedUntilIso);
      if (Temporal.Instant.compare(currentDue, claim.expectedSnoozedUntil) !== 0) {
        return { resurfaced: false };
      }
      const next: PersistedInboxItemDto = {
        ...dto,
        version: dto.version + 1,
        snoozedUntilIso: null,
        readAtIso: null,
        snoozeLeaseToken: undefined,
        snoozeLeaseUntilMs: undefined,
        updatedAtIso: encodeInstant(now),
      };
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        [
          { type: 'set', key, value: next },
          { type: 'delete', key: snoozeActiveKey(claim.tenantKey, claim.recipientKey, claim.id) },
          {
            type: 'delete',
            key: snoozeDueKey(currentDue, claim.tenantKey, claim.recipientKey, claim.id),
          },
        ],
      );
      return res.ok ? { resurfaced: true, item: fromInboxItemDto(next) } : { resurfaced: false };
    },

    claimActionInvocation: async (input) => {
      const itemKey = inboxPrimaryKey(
        input.scope.tenantKey,
        input.scope.recipientKey,
        input.notificationId,
      );
      const claimKey = actionClaimKey(
        input.scope.tenantKey,
        input.scope.recipientKey,
        input.notificationId,
        input.actionId,
        input.actionIdempotencyKey,
      );
      const lockKey = actionLockKey(
        input.scope.tenantKey,
        input.scope.recipientKey,
        input.notificationId,
        input.actionId,
      );
      const [itemEntry, claimEntry, lockEntry] = await Promise.all([
        kv.get<PersistedInboxItemDto>(itemKey),
        kv.get<PersistedActionClaimDto>(claimKey),
        kv.get<PersistedActionLockDto>(lockKey),
      ]);
      if (!itemEntry) return { status: 'not_found' };
      if (itemEntry.value.contractVersion !== input.expectedContractVersion) {
        return { status: 'unavailable' };
      }
      const actionExists = itemEntry.value.actions?.some((a) => a.id === input.actionId);
      if (!actionExists) return { status: 'unavailable' };

      if (claimEntry) {
        if (claimEntry.value.requestFingerprint !== input.requestFingerprint) {
          return { status: 'conflict' };
        }
        if (claimEntry.value.state === 'completed') {
          return {
            status: 'replay_completed',
            summary: claimEntry.value.summary,
            item: fromInboxItemDto(itemEntry.value),
          };
        }
        if (claimEntry.value.state === 'pending') {
          const leaseExpired = claimEntry.value.leaseExpiresAtIso !== undefined &&
            Temporal.Instant.compare(
                decodeInstant(claimEntry.value.leaseExpiresAtIso),
                input.now,
              ) <= 0;
          if (!leaseExpired) {
            return { status: 'in_progress' };
          }
        }
      }

      // S-H5: Enforce per-(item, action) exclusivity even across distinct idempotency keys
      if (lockEntry && lockEntry.value.settled !== true) {
        const lockExpired = Temporal.Instant.compare(
          decodeInstant(lockEntry.value.leaseExpiresAtIso),
          input.now,
        ) <= 0;
        if (!lockExpired) {
          return { status: 'in_progress' };
        }
      }

      const nowIso = encodeInstant(input.now);
      const leaseExpiresAtIso = encodeInstant(input.now.add({ seconds: 30 }));
      const claimToken = crypto.randomUUID();
      const nextClaim: PersistedActionClaimDto = {
        _v: 1,
        notificationId: input.notificationId,
        actionId: input.actionId,
        requestFingerprint: input.requestFingerprint,
        claimToken,
        state: 'pending',
        leaseExpiresAtIso,
        updatedAtIso: nowIso,
      };
      const nextLock: PersistedActionLockDto = {
        _v: 1,
        claimToken,
        actionIdempotencyKey: input.actionIdempotencyKey,
        leaseExpiresAtIso,
      };
      const nextItem: PersistedInboxItemDto = {
        ...itemEntry.value,
        version: itemEntry.value.version + 1,
        actions: itemEntry.value.actions?.map((a) =>
          a.id === input.actionId ? { ...a, state: 'pending', updatedAtIso: nowIso } : a
        ),
        updatedAtIso: nowIso,
      };
      const res = await atomicCommit(
        [
          { key: itemKey, versionstamp: itemEntry.versionstamp ?? null },
          { key: claimKey, versionstamp: claimEntry?.versionstamp ?? null },
          { key: lockKey, versionstamp: lockEntry?.versionstamp ?? null },
        ],
        [
          { type: 'set', key: itemKey, value: nextItem },
          { type: 'set', key: claimKey, value: nextClaim },
          { type: 'set', key: lockKey, value: nextLock },
        ],
      );
      if (!res.ok) return { status: 'in_progress' };
      return { status: 'claimed', item: fromInboxItemDto(nextItem), claimToken };
    },

    settleActionInvocation: async (input) => {
      // Item 9: Reject empty/missing claimToken immediately BEFORE touching any KV keys!
      if (!input.claimToken) return undefined;
      const itemKey = inboxPrimaryKey(
        input.scope.tenantKey,
        input.scope.recipientKey,
        input.notificationId,
      );
      const claimKey = actionClaimKey(
        input.scope.tenantKey,
        input.scope.recipientKey,
        input.notificationId,
        input.actionId,
        input.actionIdempotencyKey,
      );
      const lockKey = actionLockKey(
        input.scope.tenantKey,
        input.scope.recipientKey,
        input.notificationId,
        input.actionId,
      );
      const nowIso = encodeInstant(input.now);

      // S-H5: Fence settlement with BOTH claimEntry AND per-(item,action) lockEntry `claimToken`
      // so an expired invocation under ANY idempotency key can NEVER overwrite a successor's state!
      for (let attempt = 0; attempt < 6; attempt++) {
        const [itemEntry, claimEntry, lockEntry] = await Promise.all([
          kv.get<PersistedInboxItemDto>(itemKey),
          kv.get<PersistedActionClaimDto>(claimKey),
          kv.get<PersistedActionLockDto>(lockKey),
        ]);
        if (!claimEntry || !input.claimToken) return undefined;
        if (claimEntry.value.claimToken !== input.claimToken) {
          return undefined;
        }
        if (
          !lockEntry ||
          lockEntry.value.claimToken !== input.claimToken ||
          lockEntry.value.settled === true
        ) {
          return undefined;
        }

        const nextClaim: PersistedActionClaimDto = {
          ...claimEntry.value,
          state: input.state,
          leaseExpiresAtIso: undefined,
          ...(input.summary !== undefined ? { summary: input.summary } : {}),
          updatedAtIso: nowIso,
        };
        const settledLock: PersistedActionLockDto | undefined = lockEntry
          ? { ...lockEntry.value, settled: true, leaseExpiresAtIso: nowIso }
          : undefined;

        if (!itemEntry) {
          const checks: AtomicCheck[] = [
            { key: claimKey, versionstamp: claimEntry.versionstamp ?? null },
            ...(lockEntry ? [{ key: lockKey, versionstamp: lockEntry.versionstamp ?? null }] : []),
          ];
          const muts: AtomicMutation[] = [
            { type: 'set', key: claimKey, value: nextClaim },
            ...(settledLock ? [{ type: 'set' as const, key: lockKey, value: settledLock }] : []),
          ];
          await atomicCommit(checks, muts);
          return undefined;
        }

        const nextItem: PersistedInboxItemDto = {
          ...itemEntry.value,
          version: itemEntry.value.version + 1,
          actions: itemEntry.value.actions?.map((a) =>
            a.id === input.actionId
              ? {
                ...a,
                state: input.state,
                ...(input.summary !== undefined ? { resultSummary: input.summary } : {}),
                updatedAtIso: nowIso,
              }
              : a
          ),
          updatedAtIso: nowIso,
        };
        const checks: AtomicCheck[] = [
          { key: itemKey, versionstamp: itemEntry.versionstamp ?? null },
          { key: claimKey, versionstamp: claimEntry.versionstamp ?? null },
          ...(lockEntry ? [{ key: lockKey, versionstamp: lockEntry.versionstamp ?? null }] : []),
        ];
        const muts: AtomicMutation[] = [
          { type: 'set', key: itemKey, value: nextItem },
          { type: 'set', key: claimKey, value: nextClaim },
          ...(settledLock ? [{ type: 'set' as const, key: lockKey, value: settledLock }] : []),
        ];
        const res = await atomicCommit(checks, muts);
        if (res.ok) return fromInboxItemDto(nextItem);
      }

      return undefined;
    },

    deleteByRetention: async (olderThan, limit) => {
      let deleted = 0;
      for await (const row of kv.list<PersistedInboxItemDto>({ prefix: [ns, 'inbox'] })) {
        if (deleted >= limit) break;
        const created = decodeInstant(row.value.createdAtIso);
        if (Temporal.Instant.compare(created, olderThan) < 0) {
          await kv.delete(row.key);
          await kv.delete(
            snoozeActiveKey(row.value.tenantKey, row.value.recipientKey, row.value.id),
          );
          if (row.value.snoozedUntilIso) {
            await kv.delete(
              snoozeDueKey(
                decodeInstant(row.value.snoozedUntilIso),
                row.value.tenantKey,
                row.value.recipientKey,
                row.value.id,
              ),
            );
          }
          deleted++;
        }
      }
      let actDeleted = 0;
      for await (const row of kv.list<PersistedActionClaimDto>({ prefix: [ns, 'act'] })) {
        if (actDeleted >= limit) break;
        if (Temporal.Instant.compare(decodeInstant(row.value.updatedAtIso), olderThan) < 0) {
          await kv.delete(row.key);
          actDeleted++;
        }
      }
      let jDeleted = 0;
      for await (const row of kv.list<PersistedOpJournalDto>({ prefix: [ns, 'op_journal'] })) {
        if (jDeleted >= limit) break;
        if (
          row.value.status === 'completed' &&
          Temporal.Instant.compare(decodeInstant(row.value.createdAtIso), olderThan) < 0
        ) {
          const chunkCount = row.value.intentChunkCount ?? 0;
          for (let c = 0; c < chunkCount; c++) {
            await kv.delete(journalChunkKey(row.value.tenantKey, row.value.opId, c));
          }
          await kv.delete(row.key);
          jDeleted++;
        }
      }
      let idempDeleted = 0;
      for await (const row of kv.list<PersistedIdempotencyDto>({ prefix: [ns, 'idemp'] })) {
        if (idempDeleted >= limit) break;
        if (
          row.value.status === 'completed' &&
          Temporal.Instant.compare(decodeInstant(row.value.createdAtIso), olderThan) < 0
        ) {
          await kv.delete(row.key);
          idempDeleted++;
        }
      }
      let iDeleted = 0;
      for await (const row of kv.list<PersistedIntentDto>({ prefix: [ns, 'outbox'] })) {
        if (iDeleted >= limit) break;
        if (
          (row.value.status === 'accepted' ||
            row.value.status === 'terminal' ||
            row.value.status === 'ambiguous') &&
          Temporal.Instant.compare(decodeInstant(row.value.updatedAtIso), olderThan) < 0
        ) {
          await kv.delete(row.key);
          await kv.delete(activeIntentIndexKey(row.value.deliveryId));
          await kv.delete(
            dueIntentIndexKey(decodeInstant(row.value.nextAttemptAtIso), row.value.deliveryId),
          );
          await kv.delete(
            notificationIntentIndexKey(
              row.value.tenantKey,
              row.value.notificationId,
              row.value.deliveryId,
            ),
          );
          iDeleted++;
        }
      }
      let fDeleted = 0;
      for await (const row of kv.list<PersistedFanoutDto>({ prefix: [ns, 'fanout'] })) {
        if (fDeleted >= limit) break;
        if (
          (row.value.status === 'completed' || row.value.status === 'expired') &&
          Temporal.Instant.compare(decodeInstant(row.value.updatedAtIso), olderThan) < 0
        ) {
          await kv.delete(row.key);
          await kv.delete(pendingFanoutIndexKey(row.value.taskId));
          fDeleted++;
        }
      }
      let epRefDeleted = 0;
      for await (
        const ref of kv.list<{ readonly bindingId: string }>({ prefix: [ns, 'bind_ep'] })
      ) {
        if (epRefDeleted >= limit) break;
        const tenantSeg = ref.key[2];
        const epSeg = ref.key[3];
        if (typeof tenantSeg !== 'string' || typeof epSeg !== 'string') continue;
        const bEntry = await kv.get<PersistedBindingDto>([
          ns,
          'bind',
          tenantSeg,
          encodeKvSegment('b', ref.value.bindingId),
        ]);
        if (
          !bEntry ||
          bEntry.value.status !== 'active' ||
          encodeKvSegment('e', bEntry.value.endpointId) !== epSeg
        ) {
          await kv.delete(ref.key);
          epRefDeleted++;
        }
      }
      return deleted;
    },

    eraseRecipient: async (scope) => {
      const [items, actions, locks, snoozes] = await Promise.all([
        collectList<PersistedInboxItemDto>(kv, [
          ns,
          'inbox',
          tSeg(scope.tenantKey),
          rSeg(scope.recipientKey),
        ]),
        collectList<PersistedActionClaimDto>(kv, [
          ns,
          'act',
          tSeg(scope.tenantKey),
          rSeg(scope.recipientKey),
        ]),
        collectList<PersistedActionLockDto>(kv, [
          ns,
          'act_lock',
          tSeg(scope.tenantKey),
          rSeg(scope.recipientKey),
        ]),
        collectList<unknown>(kv, [
          ns,
          'snooze_active',
          tSeg(scope.tenantKey),
          rSeg(scope.recipientKey),
        ]),
      ]);
      for (const row of items) {
        await kv.delete(row.key);
        if (row.value.snoozedUntilIso) {
          await kv.delete(
            snoozeDueKey(
              decodeInstant(row.value.snoozedUntilIso),
              row.value.tenantKey,
              row.value.recipientKey,
              row.value.id,
            ),
          );
        }
      }
      for (const row of actions) await kv.delete(row.key);
      for (const row of locks) await kv.delete(row.key);
      for (const row of snoozes) await kv.delete(row.key);
      return items.length;
    },
  };

  const targets: NotificationTargetStorePort = {
    registerEndpointAndBinding: async (input) => {
      const digKey = endpointByDigestKey(input.tenantKey, input.provider, input.addressDigest);
      const ownerGuardKey: KvKey = [
        ns,
        'own_guard',
        tSeg(input.tenantKey),
        ...ownerKeyParts(input.owner),
      ];

      // Optimistic CAS retry loop fencing endpoint digest/generation, per-owner binding cap,
      // matched binding versionstamp, and bounded old-generation cleanup (B6/B7/S-H1/S-H3).
      for (let attempt = 0; attempt < 8; attempt++) {
        const [digEntry, ownerGuardEntry] = await Promise.all([
          kv.get<{ readonly endpointId: string }>(digKey),
          kv.get<{ readonly seq: number }>(ownerGuardKey),
        ]);

        let endpoint: PushEndpointRecord;
        const existingEpEntry = digEntry
          ? await kv.get<PersistedEndpointDto>(
            endpointKey(input.tenantKey, digEntry.value.endpointId),
          )
          : null;
        let generationChanged = false;

        if (existingEpEntry) {
          const prev = fromEndpointDto(existingEpEntry.value);
          const samePayload = JSON.stringify(prev.address) === JSON.stringify(input.address) &&
            prev.credentialVersion === input.credentialVersion;
          if ((prev.status === 'active' || prev.status === 'probation') && samePayload) {
            endpoint = { ...prev, updatedAt: input.now };
          } else {
            generationChanged = true;
            endpoint = {
              ...prev,
              generation: prev.generation + 1,
              credentialVersion: input.credentialVersion,
              address: input.address,
              status: 'active',
              generationActivatedAt: input.now,
              consecutive404Count: 0,
              first404At: undefined,
              last404At: undefined,
              updatedAt: input.now,
            };
          }
        } else {
          const endpointId = `ep_${crypto.randomUUID().replaceAll('-', '')}`;
          endpoint = {
            id: endpointId,
            tenantKey: input.tenantKey,
            provider: input.provider,
            addressDigest: input.addressDigest,
            generation: 1,
            credentialVersion: input.credentialVersion,
            address: input.address,
            status: 'active',
            generationActivatedAt: input.now,
            consecutive404Count: 0,
            createdAt: input.now,
            updatedAt: input.now,
          };
        }

        const ownerPrefix: KvKey = [
          ns,
          'bind_own',
          tSeg(input.tenantKey),
          ...ownerKeyParts(input.owner),
        ];
        const ownerRefs = await collectList<{ readonly bindingId: string }>(kv, ownerPrefix);
        const activeBindings: NotificationBindingRecord[] = [];
        let matchingDeviceBinding: NotificationBindingRecord | undefined;
        let matchingDeviceEntry: KvEntry<PersistedBindingDto> | undefined;

        for (const ref of ownerRefs) {
          const bEntry = await kv.get<PersistedBindingDto>(
            bindingKey(input.tenantKey, ref.value.bindingId),
          );
          if (!bEntry) continue;
          if (!ownersMatch(bEntry.value.owner, input.owner)) continue;
          // S-H1: Expired session/grant bindings do NOT count against active per-owner caps
          if (isBindingOwnerExpired(bEntry.value.owner, input.now)) continue;
          const b = fromBindingDto(bEntry.value);
          if (b.status !== 'active') continue;
          const epEntry = await kv.get<PersistedEndpointDto>(
            endpointKey(input.tenantKey, b.endpointId),
          );
          if (!epEntry) continue;
          const ep = fromEndpointDto(epEntry.value);
          if (
            ep.generation !== b.endpointGeneration ||
            (ep.status !== 'active' && ep.status !== 'probation')
          ) {
            continue;
          }
          activeBindings.push(b);
          if (b.deviceId === input.deviceId) {
            matchingDeviceBinding = b;
            matchingDeviceEntry = bEntry;
          }
        }

        if (!matchingDeviceBinding && activeBindings.length >= input.maxBindingsPerOwner) {
          return {
            ok: false,
            code: 'TARGET_CAP_EXCEEDED',
            activeCount: activeBindings.length,
            cap: input.maxBindingsPerOwner,
          };
        }

        const binding: NotificationBindingRecord = matchingDeviceBinding
          ? {
            ...matchingDeviceBinding,
            version: matchingDeviceBinding.version + 1,
            endpointId: endpoint.id,
            endpointGeneration: endpoint.generation,
            owner: input.owner,
            ...(input.deviceLabel ? { deviceLabel: input.deviceLabel } : {}),
            ...(input.platform ? { platform: input.platform } : {}),
            status: 'active',
            updatedAt: input.now,
          }
          : {
            id: `bnd_${crypto.randomUUID().replaceAll('-', '')}`,
            version: 1,
            tenantKey: input.tenantKey,
            endpointId: endpoint.id,
            endpointGeneration: endpoint.generation,
            owner: input.owner,
            deviceId: input.deviceId,
            ...(input.deviceLabel ? { deviceLabel: input.deviceLabel } : {}),
            ...(input.platform ? { platform: input.platform } : {}),
            status: 'active',
            createdAt: input.now,
            updatedAt: input.now,
          };

        const checks: AtomicCheck[] = [
          existingEpEntry
            ? {
              key: endpointKey(input.tenantKey, endpoint.id),
              versionstamp: existingEpEntry.versionstamp ?? null,
            }
            : { key: digKey, versionstamp: digEntry?.versionstamp ?? null },
          { key: ownerGuardKey, versionstamp: ownerGuardEntry?.versionstamp ?? null },
          // S-H1: Fence the matched binding's versionstamp so concurrent updates cannot be clobbered
          ...(matchingDeviceEntry
            ? [{
              key: bindingKey(input.tenantKey, matchingDeviceEntry.value.id),
              versionstamp: matchingDeviceEntry.versionstamp ?? null,
            }]
            : []),
        ];

        const mutations: AtomicMutation[] = [
          {
            type: 'set',
            key: endpointKey(input.tenantKey, endpoint.id),
            value: toEndpointDto(endpoint),
          },
          { type: 'set', key: digKey, value: { endpointId: endpoint.id } },
          {
            type: 'set',
            key: bindingKey(input.tenantKey, binding.id),
            value: toBindingDto(binding),
          },
          {
            type: 'set',
            key: bindingByOwnerKey(input.tenantKey, input.owner, binding.id),
            value: { bindingId: binding.id },
          },
          {
            type: 'set',
            key: bindingByEndpointKey(input.tenantKey, endpoint.id, binding.id),
            value: { bindingId: binding.id },
          },
          {
            type: 'set',
            key: ownerGuardKey,
            value: { seq: (ownerGuardEntry?.value.seq ?? 0) + 1 },
          },
        ];

        // S-H1: When a device binding moves to a new endpoint, remove its old reverse-index row atomically
        if (matchingDeviceBinding && matchingDeviceBinding.endpointId !== endpoint.id) {
          mutations.push({
            type: 'delete',
            key: bindingByEndpointKey(
              input.tenantKey,
              matchingDeviceBinding.endpointId,
              matchingDeviceBinding.id,
            ),
          });
        }

        // S-H1/B7: The atomic generation bump is the authorization fence; clean up a bounded batch
        // (<= 20, well inside Deno KV's 100-check budget) of strictly matching old-generation bindings
        // inline, and clean any remainder in bounded post-commit CAS batches!
        const overflowInvalidations: { readonly bindingId: string; readonly refKey: KvKey }[] = [];
        if (generationChanged) {
          const epRefs = await collectList<{ readonly bindingId: string }>(kv, [
            ns,
            'bind_ep',
            tSeg(input.tenantKey),
            encodeKvSegment('e', endpoint.id),
          ]);
          let inlineCount = 0;
          for (const ref of epRefs) {
            if (ref.value.bindingId === binding.id) continue;
            const bKey = bindingKey(input.tenantKey, ref.value.bindingId);
            const oldEntry = await kv.get<PersistedBindingDto>(bKey);
            if (!oldEntry) {
              mutations.push({ type: 'delete', key: ref.key });
              continue;
            }
            // S-H1: NEVER invalidate a binding that moved to another endpoint or is already at new gen!
            if (oldEntry.value.endpointId !== endpoint.id) {
              mutations.push({ type: 'delete', key: ref.key });
              continue;
            }
            if (
              oldEntry.value.status === 'active' &&
              oldEntry.value.endpointGeneration < endpoint.generation
            ) {
              if (inlineCount < 20) {
                checks.push({ key: bKey, versionstamp: oldEntry.versionstamp ?? null });
                mutations.push({
                  type: 'set',
                  key: bKey,
                  value: {
                    ...oldEntry.value,
                    version: oldEntry.value.version + 1,
                    status: 'invalidated',
                    updatedAtIso: encodeInstant(input.now),
                  } satisfies PersistedBindingDto,
                });
                mutations.push({ type: 'delete', key: ref.key });
                inlineCount++;
              } else {
                overflowInvalidations.push({ bindingId: ref.value.bindingId, refKey: ref.key });
              }
            }
          }
        }

        const commitRes = await atomicCommit(checks, mutations);
        if (commitRes.ok) {
          // Item 5: Bounded CAS cleanup with retry for any >20 overflow old-generation bindings
          for (let i = 0; i < overflowInvalidations.length; i += 20) {
            const batch = overflowInvalidations.slice(i, i + 20);
            for (let retry = 0; retry < 4; retry++) {
              const cChecks: AtomicCheck[] = [];
              const cMuts: AtomicMutation[] = [];
              for (const item of batch) {
                const bKey = bindingKey(input.tenantKey, item.bindingId);
                const oldEntry = await kv.get<PersistedBindingDto>(bKey);
                if (
                  oldEntry &&
                  oldEntry.value.status === 'active' &&
                  oldEntry.value.endpointId === endpoint.id &&
                  oldEntry.value.endpointGeneration < endpoint.generation
                ) {
                  cChecks.push({ key: bKey, versionstamp: oldEntry.versionstamp ?? null });
                  cMuts.push({
                    type: 'set',
                    key: bKey,
                    value: {
                      ...oldEntry.value,
                      version: oldEntry.value.version + 1,
                      status: 'invalidated',
                      updatedAtIso: encodeInstant(input.now),
                    } satisfies PersistedBindingDto,
                  });
                  cMuts.push({ type: 'delete', key: item.refKey });
                }
              }
              if (cMuts.length === 0) break;
              const overflowRes = await atomicCommit(cChecks, cMuts);
              if (overflowRes.ok) break;
            }
          }
          return { ok: true, endpoint, binding };
        }
      }

      throw new Error('registerEndpointAndBinding failed after CAS retries due to contention.');
    },

    getEndpointById: async (tenantKey, endpointId) => {
      const entry = await kv.get<PersistedEndpointDto>(endpointKey(tenantKey, endpointId));
      return entry ? fromEndpointDto(entry.value) : undefined;
    },

    getBindingById: async (tenantKey, bindingId) => {
      const entry = await kv.get<PersistedBindingDto>(bindingKey(tenantKey, bindingId));
      return entry ? fromBindingDto(entry.value) : undefined;
    },

    listActiveBindingsForOwner: async (tenantKey, owner) => {
      const refs = await collectList<{ readonly bindingId: string }>(kv, [
        ns,
        'bind_own',
        tSeg(tenantKey),
        ...ownerKeyParts(owner),
      ]);
      const result: ActiveBindingWithEndpoint[] = [];
      for (const ref of refs) {
        const bEntry = await kv.get<PersistedBindingDto>(
          bindingKey(tenantKey, ref.value.bindingId),
        );
        if (!bEntry) continue;
        // S-H3: Always verify stored owner equality even after index lookup
        if (!ownersMatch(bEntry.value.owner, owner)) continue;
        const b = fromBindingDto(bEntry.value);
        if (b.status !== 'active') continue;
        const epEntry = await kv.get<PersistedEndpointDto>(endpointKey(tenantKey, b.endpointId));
        if (!epEntry) continue;
        const ep = fromEndpointDto(epEntry.value);
        if (
          ep.generation === b.endpointGeneration &&
          (ep.status === 'active' || ep.status === 'probation')
        ) {
          result.push({ binding: b, endpoint: ep });
        }
      }
      return result;
    },

    refreshSessionBinding: async (tenantKey, bindingId, newSessionExpiresAt, now) => {
      const key = bindingKey(tenantKey, bindingId);
      const entry = await kv.get<PersistedBindingDto>(key);
      if (!entry || entry.value.status !== 'active' || entry.value.owner.type !== 'principal') {
        return undefined;
      }
      const next: PersistedBindingDto = {
        ...entry.value,
        version: entry.value.version + 1,
        owner: {
          ...entry.value.owner,
          sessionExpiresAtIso: encodeInstant(newSessionExpiresAt),
        },
        updatedAtIso: encodeInstant(now),
      };
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        [{ type: 'set', key, value: next }],
      );
      return res.ok ? fromBindingDto(next) : undefined;
    },

    revokeBinding: async (tenantKey, bindingId, now) => {
      const key = bindingKey(tenantKey, bindingId);
      const entry = await kv.get<PersistedBindingDto>(key);
      if (!entry || entry.value.status !== 'active') {
        return { revoked: false };
      }
      const next: PersistedBindingDto = {
        ...entry.value,
        version: entry.value.version + 1,
        status: 'revoked',
        updatedAtIso: encodeInstant(now),
      };
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        [{ type: 'set', key, value: next }],
      );
      return { revoked: res.ok };
    },

    revokeBindingsBySession: async (tenantKey, sessionId, now) => {
      const rows = await collectList<PersistedBindingDto>(kv, [ns, 'bind', tSeg(tenantKey)]);
      let count = 0;
      for (const row of rows) {
        if (
          row.value.status === 'active' &&
          row.value.owner.type === 'principal' &&
          row.value.owner.sessionId === sessionId
        ) {
          const next: PersistedBindingDto = {
            ...row.value,
            version: row.value.version + 1,
            status: 'revoked',
            updatedAtIso: encodeInstant(now),
          };
          const res = await atomicCommit(
            [{ key: row.key, versionstamp: row.versionstamp ?? null }],
            [{ type: 'set', key: row.key, value: next }],
          );
          if (res.ok) count++;
        }
      }
      return count;
    },

    applyEndpointOutcome: async ({ tenantKey, endpointId, expectedGeneration, event, now }) => {
      const key = endpointKey(tenantKey, endpointId);
      const entry = await kv.get<PersistedEndpointDto>(key);
      if (!entry) return { applied: false };
      const ep = fromEndpointDto(entry.value);
      if (ep.generation !== expectedGeneration) {
        return { applied: false };
      }
      const transition = evaluateEndpointOutcomeTransition(
        ep,
        event.type === 'accepted'
          ? { type: 'accepted', attemptStartedAt: event.attemptStartedAt, now }
          : { type: event.type, now },
      );
      const nextEp: PushEndpointRecord = {
        ...ep,
        status: transition.nextStatus,
        consecutive404Count: transition.consecutive404Count,
        first404At: transition.first404At,
        last404At: transition.last404At,
        lastAcceptedAt: transition.lastAcceptedAt,
        updatedAt: now,
      };
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        [{ type: 'set', key, value: toEndpointDto(nextEp) }],
      );
      if (!res.ok) return { applied: false };

      if (transition.invalidateGenerationBindings) {
        const refs = await collectList<{ readonly bindingId: string }>(kv, [
          ns,
          'bind_ep',
          tSeg(tenantKey),
          encodeKvSegment('e', endpointId),
        ]);
        for (const ref of refs) {
          const bKey = bindingKey(tenantKey, ref.value.bindingId);
          const bEntry = await kv.get<PersistedBindingDto>(bKey);
          if (
            bEntry &&
            bEntry.value.status === 'active' &&
            bEntry.value.endpointId === endpointId &&
            bEntry.value.endpointGeneration === expectedGeneration
          ) {
            await atomicCommit(
              [{ key: bKey, versionstamp: bEntry.versionstamp ?? null }],
              [
                {
                  type: 'set',
                  key: bKey,
                  value: {
                    ...bEntry.value,
                    version: bEntry.value.version + 1,
                    status: 'invalidated',
                    updatedAtIso: encodeInstant(now),
                  } satisfies PersistedBindingDto,
                },
                { type: 'delete', key: ref.key },
              ],
            );
          }
        }
      }

      return { applied: true, endpoint: nextEp };
    },

    restoreProbationEndpoints: async (
      tenantKey,
      provider,
      credentialVersion,
      now,
      _signal,
      relayOrigin,
    ) => {
      const prefix: KvKey = tenantKey === '*' ? [ns, 'ep'] : [ns, 'ep', tSeg(tenantKey)];
      const rows = await collectList<PersistedEndpointDto>(kv, prefix);
      let restored = 0;
      for (const row of rows) {
        const dto = row.value;
        if (
          dto.provider === provider &&
          dto.credentialVersion === credentialVersion &&
          dto.status === 'probation'
        ) {
          if (relayOrigin !== undefined) {
            const epOrigin = extractRelayOriginFromAddress(dto.provider, dto.address);
            if (epOrigin !== relayOrigin) continue;
          }
          const next: PersistedEndpointDto = {
            ...dto,
            status: 'active',
            consecutive404Count: 0,
            first404AtIso: undefined,
            last404AtIso: undefined,
            updatedAtIso: encodeInstant(now),
          };
          const res = await atomicCommit(
            [{ key: row.key, versionstamp: row.versionstamp ?? null }],
            [{ type: 'set', key: row.key, value: next }],
          );
          if (res.ok) restored++;
        }
      }
      return restored;
    },

    countActiveEndpointsForCredential: async (provider, credentialVersion, _signal, tenantKey) => {
      const prefix: KvKey = tenantKey !== undefined ? [ns, 'ep', tSeg(tenantKey)] : [ns, 'ep'];
      let count = 0;
      for await (const row of kv.list<PersistedEndpointDto>({ prefix })) {
        if (
          row.value.provider === provider &&
          row.value.credentialVersion === credentialVersion &&
          (row.value.status === 'active' || row.value.status === 'probation')
        ) {
          count++;
        }
      }
      return count;
    },

    eraseOwner: async (tenantKey, owner) => {
      const refs = await collectList<{ readonly bindingId: string }>(kv, [
        ns,
        'bind_own',
        tSeg(tenantKey),
        ...ownerKeyParts(owner),
      ]);
      const touchedEndpoints = new Set<string>();
      let erased = 0;
      for (const ref of refs) {
        const bKey = bindingKey(tenantKey, ref.value.bindingId);
        const bEntry = await kv.get<PersistedBindingDto>(bKey);
        // Item 7: Delete binding ONLY when stored owner matches (never delete another owner's binding!)
        if (bEntry && ownersMatch(bEntry.value.owner, owner)) {
          touchedEndpoints.add(bEntry.value.endpointId);
          await kv.delete(
            bindingByEndpointKey(tenantKey, bEntry.value.endpointId, bEntry.value.id),
          );
          await kv.delete(bKey);
          await kv.delete(ref.key);
          erased++;
        } else if (!bEntry) {
          await kv.delete(ref.key);
        }
      }
      for (const epId of touchedEndpoints) {
        const remaining = await collectList<{ readonly bindingId: string }>(kv, [
          ns,
          'bind_ep',
          tSeg(tenantKey),
          encodeKvSegment('e', epId),
        ]);
        if (remaining.length === 0) {
          const epEntry = await kv.get<PersistedEndpointDto>(endpointKey(tenantKey, epId));
          if (epEntry) {
            await kv.delete(
              endpointByDigestKey(tenantKey, epEntry.value.provider, epEntry.value.addressDigest),
            );
          }
          await kv.delete(endpointKey(tenantKey, epId));
        }
      }
      return erased;
    },
  };

  const topics: NotificationTopicStorePort = {
    upsertTopic: async (topic, now) => {
      await kv.set([ns, 'topic', tSeg(topic.tenantKey), encodeKvSegment('tp', topic.topicKey)], {
        _v: 1,
        ...topic,
        updatedAtIso: encodeInstant(now),
      });
    },

    deleteTopic: async (tenantKey, topicKey) => {
      await kv.delete([ns, 'topic', tSeg(tenantKey), encodeKvSegment('tp', topicKey)]);
      const subs = await collectList(kv, [
        ns,
        'topic_sub',
        tSeg(tenantKey),
        encodeKvSegment('tp', topicKey),
      ]);
      for (const sub of subs) await kv.delete(sub.key);
    },

    subscribe: async (tenantKey, topicKey, subscriber, now) => {
      await kv.set(
        [
          ns,
          'topic_sub',
          tSeg(tenantKey),
          encodeKvSegment('tp', topicKey),
          encodeKvSegment('p', subscriber.principalId),
        ],
        { _v: 1, subscriber, subscribedAtIso: encodeInstant(now) },
      );
    },

    unsubscribe: async (tenantKey, topicKey, subscriber) => {
      await kv.delete([
        ns,
        'topic_sub',
        tSeg(tenantKey),
        encodeKvSegment('tp', topicKey),
        encodeKvSegment('p', subscriber.principalId),
      ]);
    },

    listSubscribers: async (tenantKey, topicKey, cursor, limit) => {
      const rows = await collectList<{ readonly subscriber: TopicSubscriberRef }>(kv, [
        ns,
        'topic_sub',
        tSeg(tenantKey),
        encodeKvSegment('tp', topicKey),
      ]);
      const all = rows
        .map((r) => r.value.subscriber)
        .sort((a, b) => a.principalId.localeCompare(b.principalId));
      let start = 0;
      if (cursor) {
        const idx = all.findIndex((s: TopicSubscriberRef) => s.principalId === cursor);
        if (idx >= 0) start = idx + 1;
      }
      const slice = all.slice(start, start + limit);
      const last = slice[slice.length - 1];
      const nextCursor = start + limit < all.length && last ? last.principalId : null;
      return { subscribers: slice, nextCursor };
    },

    eraseSubscriber: async (tenantKey, subscriber) => {
      const rows = await collectList<{ readonly subscriber: TopicSubscriberRef }>(kv, [
        ns,
        'topic_sub',
        tSeg(tenantKey),
      ]);
      let removed = 0;
      for (const row of rows) {
        if (row.value.subscriber.principalId === subscriber.principalId) {
          await kv.delete(row.key);
          removed++;
        }
      }
      return removed;
    },
  };

  const preferences: NotificationPreferenceStorePort = {
    getPreferences: async (scope) => {
      const entry = await kv.get<PersistedPreferencesDto>(
        prefsKey(scope.tenantKey, scope.recipientKey),
      );
      return entry ? fromPreferencesDto(entry.value) : undefined;
    },

    updatePreferences: async (scope, patch, expectedVersion, now) => {
      const key = prefsKey(scope.tenantKey, scope.recipientKey);
      const entry = await kv.get<PersistedPreferencesDto>(key);
      const current: InboxPreferencesDocument = entry ? fromPreferencesDto(entry.value) : {
        schemaVersion: 1,
        version: 0,
        globalMuted: false,
        channels: { in_app: true, push: true },
        categories: {},
        updatedAt: now,
      };
      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        return { ok: false, code: 'PREFERENCES_VERSION_CONFLICT', current };
      }
      // Deep-merge per-channel flags inside each category so updating one channel (e.g. email)
      // never erases another channel's saved preference (RFC 0021 §4.5.5).
      const mergedCategories: Record<
        string,
        {
          readonly in_app: boolean;
          readonly push: boolean;
          readonly email?: boolean;
          readonly sms?: boolean;
        }
      > = { ...current.categories };
      if (patch.categories) {
        for (const [catKey, catPatch] of Object.entries(patch.categories)) {
          const prevCat = current.categories[catKey] ?? { in_app: true, push: true };
          mergedCategories[catKey] = {
            in_app: catPatch.in_app ?? prevCat.in_app,
            push: catPatch.push ?? prevCat.push,
            ...(catPatch.email !== undefined
              ? { email: catPatch.email }
              : prevCat.email !== undefined
              ? { email: prevCat.email }
              : {}),
            ...(catPatch.sms !== undefined
              ? { sms: catPatch.sms }
              : prevCat.sms !== undefined
              ? { sms: prevCat.sms }
              : {}),
          };
        }
      }
      const nextChannels = patch.channels
        ? {
          in_app: patch.channels.in_app ?? current.channels.in_app,
          push: patch.channels.push ?? current.channels.push,
          ...(patch.channels.email !== undefined
            ? { email: patch.channels.email }
            : current.channels.email !== undefined
            ? { email: current.channels.email }
            : {}),
          ...(patch.channels.sms !== undefined
            ? { sms: patch.channels.sms }
            : current.channels.sms !== undefined
            ? { sms: current.channels.sms }
            : {}),
        }
        : current.channels;
      const next: InboxPreferencesDocument = {
        schemaVersion: 1,
        version: current.version + 1,
        locale: patch.locale !== undefined ? patch.locale : current.locale,
        globalMuted: patch.globalMuted ?? current.globalMuted,
        channels: nextChannels,
        categories: mergedCategories,
        quietHours: patch.quietHours !== undefined ? patch.quietHours : current.quietHours,
        updatedAt: now,
      };
      const res = await atomicCommit(
        [{ key, versionstamp: entry?.versionstamp ?? null }],
        [{ type: 'set', key, value: toPreferencesDto(next) }],
      );
      if (!res.ok) {
        const latest = await preferences.getPreferences(scope);
        return { ok: false, code: 'PREFERENCES_VERSION_CONFLICT', current: latest ?? current };
      }
      return { ok: true, document: next };
    },

    eraseRecipient: async (scope) => {
      await kv.delete(prefsKey(scope.tenantKey, scope.recipientKey));
    },
  };

  const outbox: NotificationOutboxStorePort = {
    enqueueIntents: async (intents) => {
      for (const intent of intents) {
        const dto = toIntentDto(intent);
        await atomicCommit(
          [],
          [
            { type: 'set', key: intentKey(intent.deliveryId), value: dto },
            {
              type: 'set',
              key: activeIntentIndexKey(intent.deliveryId),
              value: { deliveryId: intent.deliveryId },
            },
            {
              type: 'set',
              key: dueIntentIndexKey(intent.nextAttemptAt, intent.deliveryId),
              value: { deliveryId: intent.deliveryId, dueAtIso: dto.nextAttemptAtIso },
            },
            {
              type: 'set',
              key: notificationIntentIndexKey(
                intent.tenantKey,
                intent.notificationId,
                intent.deliveryId,
              ),
              value: { deliveryId: intent.deliveryId },
            },
            ...(dto.recipientKey
              ? [{
                type: 'set' as const,
                key: recipientIntentIndexKey(intent.tenantKey, dto.recipientKey, intent.deliveryId),
                value: { deliveryId: intent.deliveryId },
              }]
              : []),
          ],
        );
      }
    },

    claimDueIntents: async (now, limit, leaseDurationMs) => {
      // Item 13: Chronological due-time index guarantees due intents are NEVER starved behind future ones!
      const claimed: PersistedIntentDto[] = [];
      const seenIds = new Set<string>();
      const leaseUntil = now.add({ milliseconds: leaseDurationMs });

      const tryClaimRow = async (
        primaryKey: KvKey,
        row: KvEntry<PersistedIntentDto>,
        staleIndexKey?: KvKey,
      ): Promise<void> => {
        const dto = row.value;
        if (seenIds.has(dto.deliveryId)) return;
        if (dto.status === 'accepted' || dto.status === 'terminal' || dto.status === 'ambiguous') {
          if (staleIndexKey) await kv.delete(staleIndexKey);
          await kv.delete(activeIntentIndexKey(dto.deliveryId));
          return;
        }
        const isPendingOrDeferred = dto.status === 'pending' || dto.status === 'deferred';
        const isExpiredLease = dto.status === 'leased' &&
          dto.leaseExpiresAtIso !== undefined &&
          Temporal.Instant.compare(decodeInstant(dto.leaseExpiresAtIso), now) <= 0;
        if (!isPendingOrDeferred && !isExpiredLease) return;
        if (
          isPendingOrDeferred &&
          Temporal.Instant.compare(decodeInstant(dto.nextAttemptAtIso), now) > 0
        ) {
          return;
        }
        const next: PersistedIntentDto = {
          ...dto,
          status: 'leased',
          attemptVersion: dto.attemptVersion + 1,
          leaseToken: crypto.randomUUID(),
          leaseExpiresAtIso: encodeInstant(leaseUntil),
          updatedAtIso: encodeInstant(now),
        };
        const muts: AtomicMutation[] = [
          { type: 'set', key: primaryKey, value: next },
          {
            type: 'set',
            key: dueIntentIndexKey(leaseUntil, dto.deliveryId),
            value: { deliveryId: dto.deliveryId, dueAtIso: encodeInstant(leaseUntil) },
          },
        ];
        if (staleIndexKey) {
          muts.push({ type: 'delete', key: staleIndexKey });
        }
        const res = await atomicCommit(
          [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
          muts,
        );
        if (res.ok) {
          seenIds.add(dto.deliveryId);
          claimed.push(next);
        }
      };

      for await (
        const ptr of kv.list<{ readonly deliveryId: string; readonly dueAtIso: string }>({
          prefix: [ns, 'outbox_due'],
        })
      ) {
        if (claimed.length >= limit) break;
        if (Temporal.Instant.compare(decodeInstant(ptr.value.dueAtIso), now) > 0) {
          break;
        }
        const primaryKey = intentKey(ptr.value.deliveryId);
        const row = await kv.get<PersistedIntentDto>(primaryKey);
        if (!row) {
          await kv.delete(ptr.key);
          continue;
        }
        await tryClaimRow(primaryKey, row, ptr.key);
      }

      // Backward-compatible fallback for pending/deferred/expired-lease intents written under prior KV layout
      if (claimed.length < limit) {
        for await (
          const ptr of kv.list<{ readonly deliveryId: string }>({ prefix: [ns, 'outbox_active'] })
        ) {
          if (claimed.length >= limit) break;
          if (seenIds.has(ptr.value.deliveryId)) continue;
          const primaryKey = intentKey(ptr.value.deliveryId);
          const row = await kv.get<PersistedIntentDto>(primaryKey);
          if (!row) {
            await kv.delete(ptr.key);
            continue;
          }
          await tryClaimRow(primaryKey, row);
        }
      }

      return claimed.map(fromIntentDto);
    },

    markIntentSending: async (deliveryId, leaseToken, expectedVersion, now) => {
      const key = intentKey(deliveryId);
      const entry = await kv.get<PersistedIntentDto>(key);
      const dto = entry?.value;
      if (
        !entry ||
        !dto ||
        dto.status !== 'leased' ||
        dto.leaseToken !== leaseToken ||
        dto.attemptVersion !== expectedVersion
      ) {
        return { ok: false };
      }
      const checks: AtomicCheck[] = [{ key, versionstamp: entry.versionstamp ?? null }];
      // RFC 0021 §4.5.1: Atomic erasure fence verification inside markIntentSending CAS
      if (dto.recipientKey) {
        const fKey = erasureFenceKey(dto.tenantKey, dto.recipientKey);
        const fence = await kv.get<{ readonly erasedAtIso: string }>(fKey);
        checks.push({ key: fKey, versionstamp: fence?.versionstamp ?? null });
        if (
          fence &&
          Temporal.Instant.compare(
              decodeInstant(dto.createdAtIso),
              decodeInstant(fence.value.erasedAtIso),
            ) <= 0
        ) {
          return { ok: false };
        }
      }
      const next: PersistedIntentDto = {
        ...dto,
        status: 'sending',
        attemptVersion: dto.attemptVersion + 1,
        attemptCount: dto.attemptCount + 1,
        updatedAtIso: encodeInstant(now),
      };
      const res = await atomicCommit(
        checks,
        [{ type: 'set', key, value: next }],
      );
      return res.ok ? { ok: true, intent: fromIntentDto(next) } : { ok: false };
    },

    settleIntent: async ({
      deliveryId,
      leaseToken,
      expectedVersion,
      nextStatus,
      nextAttemptAt,
      outcome,
      recovery,
      scrubPayload,
      now,
    }) => {
      const key = intentKey(deliveryId);
      const entry = await kv.get<PersistedIntentDto>(key);
      const dto = entry?.value;
      if (
        !entry ||
        !dto ||
        dto.leaseToken !== leaseToken ||
        dto.attemptVersion !== expectedVersion
      ) {
        return { ok: false };
      }
      const shouldScrub = scrubPayload ?? (nextStatus === 'accepted' || nextStatus === 'terminal');
      const reasonCode = 'reasonCode' in outcome && outcome.reasonCode
        ? outcome.reasonCode
        : 'reason' in outcome
        ? outcome.reason
        : undefined;
      const holdScope = outcome.status === 'transient_error' ? outcome.holdScope : undefined;
      const encodedRecovery = recovery
        ? toIntentDto({ ...fromIntentDto(dto), recovery }).recovery
        : dto.recovery;
      const prevBudget = dto.retryBudgetUsed ?? Math.max(0, dto.attemptCount - 1);
      const nextBudget = dto.status === 'sending' ? prevBudget + 1 : prevBudget;
      const next: PersistedIntentDto = {
        ...dto,
        status: nextStatus,
        attemptVersion: dto.attemptVersion + 1,
        retryBudgetUsed: nextBudget,
        leaseToken: undefined,
        leaseExpiresAtIso: undefined,
        ...(nextAttemptAt ? { nextAttemptAtIso: encodeInstant(nextAttemptAt) } : {}),
        lastOutcomeStatus: outcome.status,
        ...(reasonCode ? { lastOutcomeReasonCode: reasonCode } : {}),
        ...(holdScope ? { lastOutcomeHoldScope: holdScope } : {}),
        ...(encodedRecovery ? { recovery: encodedRecovery } : {}),
        ...(shouldScrub ? { channelPayload: undefined } : {}),
        updatedAtIso: encodeInstant(now),
      };
      const mutations: AtomicMutation[] = [{ type: 'set', key, value: next }];
      if (dto.leaseExpiresAtIso) {
        mutations.push({
          type: 'delete',
          key: dueIntentIndexKey(decodeInstant(dto.leaseExpiresAtIso), deliveryId),
        });
      }
      if (nextStatus === 'accepted' || nextStatus === 'terminal' || nextStatus === 'ambiguous') {
        mutations.push({ type: 'delete', key: activeIntentIndexKey(deliveryId) });
        mutations.push({
          type: 'delete',
          key: dueIntentIndexKey(decodeInstant(dto.nextAttemptAtIso), deliveryId),
        });
        mutations.push({
          type: 'delete',
          key: notificationIntentIndexKey(dto.tenantKey, dto.notificationId, deliveryId),
        });
        if (nextStatus === 'ambiguous') {
          mutations.push({
            type: 'set',
            key: quarantinedIntentIndexKey(dto.tenantKey, deliveryId),
            value: { deliveryId },
          });
        } else {
          mutations.push({
            type: 'delete',
            key: quarantinedIntentIndexKey(dto.tenantKey, deliveryId),
          });
          if (dto.recipientKey) {
            mutations.push({
              type: 'delete',
              key: recipientIntentIndexKey(dto.tenantKey, dto.recipientKey, deliveryId),
            });
          }
        }
      } else if (nextStatus === 'deferred') {
        const nextDue = nextAttemptAt ?? decodeInstant(dto.nextAttemptAtIso);
        mutations.push({
          type: 'set',
          key: dueIntentIndexKey(nextDue, deliveryId),
          value: { deliveryId, dueAtIso: encodeInstant(nextDue) },
        });
      }
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        mutations,
      );
      return { ok: res.ok };
    },

    settleWalletHold: async ({
      deliveryId,
      leaseToken,
      expectedVersion,
      holdUntil,
      outcome,
      now,
    }) => {
      const key = intentKey(deliveryId);
      const entry = await kv.get<PersistedIntentDto>(key);
      const dto = entry?.value;
      if (
        !entry ||
        !dto ||
        dto.leaseToken !== leaseToken ||
        dto.attemptVersion !== expectedVersion
      ) {
        return { ok: false };
      }
      const reasonCode = 'reasonCode' in outcome && outcome.reasonCode
        ? outcome.reasonCode
        : 'reason' in outcome
        ? outcome.reason
        : 'wallet_exhausted';
      const next: PersistedIntentDto = {
        ...dto,
        status: 'deferred',
        attemptVersion: dto.attemptVersion + 1,
        // Preserve retryBudgetUsed unchanged so wallet holds never exhaust retry budget!
        retryBudgetUsed: dto.retryBudgetUsed ?? 0,
        leaseToken: undefined,
        leaseExpiresAtIso: undefined,
        nextAttemptAtIso: encodeInstant(holdUntil),
        lastOutcomeStatus: outcome.status,
        lastOutcomeReasonCode: reasonCode,
        ...(outcome.status === 'transient_error' && outcome.holdScope
          ? { lastOutcomeHoldScope: outcome.holdScope }
          : {}),
        updatedAtIso: encodeInstant(now),
      };
      const mutations: AtomicMutation[] = [{ type: 'set', key, value: next }];
      if (dto.leaseExpiresAtIso) {
        mutations.push({
          type: 'delete',
          key: dueIntentIndexKey(decodeInstant(dto.leaseExpiresAtIso), deliveryId),
        });
      }
      mutations.push({
        type: 'set',
        key: dueIntentIndexKey(holdUntil, deliveryId),
        value: { deliveryId, dueAtIso: encodeInstant(holdUntil) },
      });
      const res = await atomicCommit(
        [{ key, versionstamp: entry.versionstamp ?? null }],
        mutations,
      );
      return { ok: res.ok };
    },

    reapAbandonedSendingIntents: async (now, limit) => {
      // Chronologically ordered outbox_due index guarantees abandoned sending intents are never starved
      const reaped: PersistedIntentDto[] = [];
      const seenIds = new Set<string>();

      const tryReap = async (
        primaryKey: KvKey,
        row: KvEntry<PersistedIntentDto>,
        duePtrKey?: KvKey,
      ): Promise<void> => {
        const dto = row.value;
        if (seenIds.has(dto.deliveryId)) return;
        if (
          dto.status !== 'sending' ||
          !dto.leaseExpiresAtIso ||
          Temporal.Instant.compare(decodeInstant(dto.leaseExpiresAtIso), now) > 0
        ) {
          return;
        }
        const next: PersistedIntentDto = {
          ...dto,
          status: 'ambiguous',
          attemptVersion: dto.attemptVersion + 1,
          leaseToken: undefined,
          leaseExpiresAtIso: undefined,
          lastOutcomeStatus: 'ambiguous_outcome',
          updatedAtIso: encodeInstant(now),
        };
        const muts: AtomicMutation[] = [
          { type: 'set', key: primaryKey, value: next },
          { type: 'delete', key: activeIntentIndexKey(dto.deliveryId) },
          {
            type: 'set',
            key: quarantinedIntentIndexKey(dto.tenantKey, dto.deliveryId),
            value: { deliveryId: dto.deliveryId },
          },
          {
            type: 'delete',
            key: dueIntentIndexKey(decodeInstant(dto.nextAttemptAtIso), dto.deliveryId),
          },
          {
            type: 'delete',
            key: dueIntentIndexKey(decodeInstant(dto.leaseExpiresAtIso), dto.deliveryId),
          },
          {
            type: 'delete',
            key: notificationIntentIndexKey(dto.tenantKey, dto.notificationId, dto.deliveryId),
          },
        ];
        if (duePtrKey) muts.push({ type: 'delete', key: duePtrKey });
        const res = await atomicCommit(
          [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
          muts,
        );
        if (res.ok) {
          seenIds.add(dto.deliveryId);
          reaped.push(next);
        }
      };

      for await (
        const ptr of kv.list<{ readonly deliveryId: string; readonly dueAtIso: string }>({
          prefix: [ns, 'outbox_due'],
        })
      ) {
        if (reaped.length >= limit) break;
        if (Temporal.Instant.compare(decodeInstant(ptr.value.dueAtIso), now) > 0) {
          break;
        }
        const primaryKey = intentKey(ptr.value.deliveryId);
        const row = await kv.get<PersistedIntentDto>(primaryKey);
        if (!row) {
          await kv.delete(ptr.key);
          continue;
        }
        await tryReap(primaryKey, row, ptr.key);
      }

      // Backward-compatible fallback for expired sending intents written under prior KV layout
      if (reaped.length < limit) {
        for await (
          const ptr of kv.list<{ readonly deliveryId: string }>({ prefix: [ns, 'outbox_active'] })
        ) {
          if (reaped.length >= limit) break;
          if (seenIds.has(ptr.value.deliveryId)) continue;
          const primaryKey = intentKey(ptr.value.deliveryId);
          const row = await kv.get<PersistedIntentDto>(primaryKey);
          if (!row) {
            await kv.delete(ptr.key);
            continue;
          }
          await tryReap(primaryKey, row);
        }
      }

      return reaped.map(fromIntentDto);
    },

    enqueueFanoutTask: async (task) => {
      const dto = toFanoutDto(task);
      const muts: AtomicMutation[] = [{ type: 'set', key: fanoutKey(task.taskId), value: dto }];
      if (dto.status === 'pending') {
        muts.push({
          type: 'set',
          key: pendingFanoutIndexKey(task.taskId),
          value: { taskId: task.taskId },
        });
      }
      await atomicCommit([], muts);
    },

    listPendingFanoutTasks: async (limit) => {
      const ptrs = await collectList<{ readonly taskId: string }>(
        kv,
        [ns, 'fanout_pending'],
        Math.max(limit * 2, 32),
      );
      const out: FanoutTaskRecord[] = [];
      for (const ptr of ptrs) {
        if (out.length >= limit) break;
        const row = await kv.get<PersistedFanoutDto>(fanoutKey(ptr.value.taskId));
        if (!row || row.value.status !== 'pending') {
          await kv.delete(ptr.key);
          continue;
        }
        out.push(fromFanoutDto(row.value));
      }
      return out;
    },

    claimPendingFanoutTasks: async (now, limit, leaseDurationMs) => {
      const ptrs = await collectList<{ readonly taskId: string }>(
        kv,
        [ns, 'fanout_pending'],
        Math.max(limit * 4, 32),
      );
      const claimed: FanoutTaskRecord[] = [];
      const leaseUntil = now.add({ milliseconds: leaseDurationMs });
      for (const ptr of ptrs) {
        if (claimed.length >= limit) break;
        const key = fanoutKey(ptr.value.taskId);
        const row = await kv.get<PersistedFanoutDto>(key);
        if (!row || row.value.status !== 'pending') {
          await kv.delete(ptr.key);
          continue;
        }
        if (
          row.value.leaseExpiresAtIso !== undefined &&
          Temporal.Instant.compare(decodeInstant(row.value.leaseExpiresAtIso), now) > 0
        ) {
          continue;
        }
        const next: PersistedFanoutDto = {
          ...row.value,
          version: (row.value.version ?? 1) + 1,
          leaseToken: crypto.randomUUID(),
          leaseExpiresAtIso: encodeInstant(leaseUntil),
          updatedAtIso: encodeInstant(now),
        };
        const res = await atomicCommit(
          [{ key, versionstamp: row.versionstamp ?? null }],
          [{ type: 'set', key, value: next }],
        );
        if (res.ok) claimed.push(fromFanoutDto(next));
      }
      return claimed;
    },

    advanceFanoutTask: async (taskId, nextCursor, completed, now, _signal, options) => {
      const key = fanoutKey(taskId);
      const entry = await kv.get<PersistedFanoutDto>(key);
      if (!entry) return;
      if (options?.leaseToken !== undefined && entry.value.leaseToken !== options.leaseToken) {
        return;
      }
      if (
        options?.expectedVersion !== undefined &&
        (entry.value.version ?? 1) !== options.expectedVersion
      ) {
        return;
      }
      const nextStatus: PersistedFanoutDto['status'] = options?.terminalStatus ??
        (completed ? 'completed' : 'pending');
      const next: PersistedFanoutDto = {
        ...entry.value,
        cursor: nextCursor,
        status: nextStatus,
        version: (entry.value.version ?? 1) + 1,
        leaseToken: undefined,
        leaseExpiresAtIso: undefined,
        updatedAtIso: encodeInstant(now),
      };
      const muts: AtomicMutation[] = [{ type: 'set', key, value: next }];
      if (nextStatus !== 'pending') {
        muts.push({ type: 'delete', key: pendingFanoutIndexKey(taskId) });
      }
      await atomicCommit([{ key, versionstamp: entry.versionstamp ?? null }], muts);
    },

    recordErasureFence: async (tenantKey, recipientKey, erasedAt) => {
      await kv.set(erasureFenceKey(tenantKey, recipientKey), {
        _v: 1,
        erasedAtIso: encodeInstant(erasedAt),
      });
    },

    getErasureFence: async (tenantKey, recipientKey) => {
      const entry = await kv.get<{ readonly erasedAtIso: string }>(
        erasureFenceKey(tenantKey, recipientKey),
      );
      return entry ? decodeInstant(entry.value.erasedAtIso) : undefined;
    },

    cancelPendingForOwner: async (tenantKey, bindingIds) => {
      const set = new Set(bindingIds);
      const ptrs = await collectList<{ readonly deliveryId: string }>(kv, [ns, 'outbox_active']);
      let cancelled = 0;
      for (const ptr of ptrs) {
        const primaryKey = intentKey(ptr.value.deliveryId);
        const row = await kv.get<PersistedIntentDto>(primaryKey);
        if (!row) {
          await kv.delete(ptr.key);
          continue;
        }
        if (
          row.value.tenantKey === tenantKey &&
          row.value.bindingId !== undefined &&
          set.has(row.value.bindingId) &&
          (row.value.status === 'pending' || row.value.status === 'deferred')
        ) {
          const res = await atomicCommit(
            [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
            [
              {
                type: 'set',
                key: primaryKey,
                value: {
                  ...row.value,
                  status: 'terminal',
                  attemptVersion: row.value.attemptVersion + 1,
                  lastOutcomeStatus: 'suppressed',
                } satisfies PersistedIntentDto,
              },
              { type: 'delete', key: ptr.key },
              {
                type: 'delete',
                key: dueIntentIndexKey(
                  decodeInstant(row.value.nextAttemptAtIso),
                  row.value.deliveryId,
                ),
              },
              {
                type: 'delete',
                key: notificationIntentIndexKey(
                  row.value.tenantKey,
                  row.value.notificationId,
                  row.value.deliveryId,
                ),
              },
            ],
          );
          if (res.ok) cancelled++;
        }
      }
      return cancelled;
    },

    cancelPendingForNotification: async (tenantKey, notificationId, _signal, options) => {
      const channelFilter = options?.channels ? new Set(options.channels) : undefined;
      const ptrs = await collectList<{ readonly deliveryId: string }>(kv, [
        ns,
        'outbox_ntf',
        tSeg(tenantKey),
        encodeKvSegment('n', notificationId),
      ]);
      const seen = new Set<string>();
      let cancelled = 0;

      const tryCancel = async (deliveryId: string, ptrKey?: KvKey): Promise<void> => {
        if (seen.has(deliveryId)) return;
        seen.add(deliveryId);
        const primaryKey = intentKey(deliveryId);
        const row = await kv.get<PersistedIntentDto>(primaryKey);
        if (!row) {
          if (ptrKey) await kv.delete(ptrKey);
          return;
        }
        const intentChannel = row.value.channel ?? 'push';
        if (
          row.value.tenantKey === tenantKey &&
          row.value.notificationId === notificationId &&
          (!channelFilter || channelFilter.has(intentChannel)) &&
          (row.value.status === 'pending' || row.value.status === 'deferred')
        ) {
          const muts: AtomicMutation[] = [
            {
              type: 'set',
              key: primaryKey,
              value: {
                ...row.value,
                status: 'terminal',
                attemptVersion: row.value.attemptVersion + 1,
                lastOutcomeStatus: 'suppressed',
                lastOutcomeReasonCode: 'cancelled',
                channelPayload: undefined,
              } satisfies PersistedIntentDto,
            },
            { type: 'delete', key: activeIntentIndexKey(deliveryId) },
            {
              type: 'delete',
              key: dueIntentIndexKey(decodeInstant(row.value.nextAttemptAtIso), deliveryId),
            },
            {
              type: 'delete',
              key: notificationIntentIndexKey(tenantKey, notificationId, deliveryId),
            },
          ];
          if (row.value.recipientKey) {
            muts.push({
              type: 'delete',
              key: recipientIntentIndexKey(tenantKey, row.value.recipientKey, deliveryId),
            });
          }
          if (ptrKey) muts.push({ type: 'delete', key: ptrKey });
          const res = await atomicCommit(
            [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
            muts,
          );
          if (res.ok) cancelled++;
        }
      };

      for (const ptr of ptrs) {
        await tryCancel(ptr.value.deliveryId, ptr.key);
      }
      if (ptrs.length === 0) {
        const activePtrs = await collectList<{ readonly deliveryId: string }>(kv, [
          ns,
          'outbox_active',
        ]);
        for (const ptr of activePtrs) {
          await tryCancel(ptr.value.deliveryId);
        }
      }
      return cancelled;
    },

    cancelAndScrubForRecipient: async (tenantKey, recipientKey, now) => {
      const ptrs = await collectList<{ readonly deliveryId: string }>(kv, [
        ns,
        'outbox_rcpt',
        tSeg(tenantKey),
        rSeg(recipientKey),
      ]);
      let count = 0;
      for (const ptr of ptrs) {
        const primaryKey = intentKey(ptr.value.deliveryId);
        const row = await kv.get<PersistedIntentDto>(primaryKey);
        if (!row) {
          await kv.delete(ptr.key);
          continue;
        }
        const isPendingOrDeferred = row.value.status === 'pending' ||
          row.value.status === 'deferred';
        const nextStatus = isPendingOrDeferred ? 'terminal' : row.value.status;
        const muts: AtomicMutation[] = [
          {
            type: 'set',
            key: primaryKey,
            value: {
              ...row.value,
              status: nextStatus,
              attemptVersion: row.value.attemptVersion + 1,
              channelPayload: undefined,
              recipientOwner: undefined,
              ...(isPendingOrDeferred
                ? { lastOutcomeStatus: 'suppressed', lastOutcomeReasonCode: 'cancelled' }
                : {}),
              updatedAtIso: encodeInstant(now),
            } satisfies PersistedIntentDto,
          },
          { type: 'delete', key: ptr.key },
        ];
        if (isPendingOrDeferred) {
          muts.push({ type: 'delete', key: activeIntentIndexKey(ptr.value.deliveryId) });
          muts.push({
            type: 'delete',
            key: dueIntentIndexKey(decodeInstant(row.value.nextAttemptAtIso), ptr.value.deliveryId),
          });
          muts.push({
            type: 'delete',
            key: notificationIntentIndexKey(
              tenantKey,
              row.value.notificationId,
              ptr.value.deliveryId,
            ),
          });
        }
        const res = await atomicCommit(
          [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
          muts,
        );
        if (res.ok && isPendingOrDeferred) count += 1;
      }
      return count;
    },

    listQuarantinedIntents: async ({ tenantKey, channel, limit }) => {
      const ptrs = await collectList<{ readonly deliveryId: string }>(kv, [
        ns,
        'outbox_quarantined',
        tSeg(tenantKey),
      ]);
      const results: QuarantinedIntentSummary[] = [];
      for (const ptr of ptrs) {
        const row = await kv.get<PersistedIntentDto>(intentKey(ptr.value.deliveryId));
        if (!row || row.value.status !== 'ambiguous' || row.value.tenantKey !== tenantKey) {
          continue;
        }
        if (channel && (row.value.channel ?? 'push') !== channel) continue;
        results.push(toQuarantinedSummary(row.value));
        if (results.length >= limit) break;
      }
      return results;
    },

    releaseQuarantinedIntent: async ({ tenantKey, deliveryId, now, forceFreshAttempt }) => {
      const primaryKey = intentKey(deliveryId);
      const row = await kv.get<PersistedIntentDto>(primaryKey);
      if (!row || row.value.tenantKey !== tenantKey || row.value.status !== 'ambiguous') {
        return { released: false };
      }
      const next: PersistedIntentDto = {
        ...row.value,
        status: 'pending',
        attemptVersion: row.value.attemptVersion + 1,
        nextAttemptAtIso: encodeInstant(now),
        ...(forceFreshAttempt
          ? {
            recovery: undefined,
            idempotencyKey: `${row.value.idempotencyKey}:r${row.value.attemptCount + 1}`,
          }
          : {}),
        updatedAtIso: encodeInstant(now),
      };
      const res = await atomicCommit(
        [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
        [
          { type: 'set', key: primaryKey, value: next },
          { type: 'set', key: activeIntentIndexKey(deliveryId), value: { deliveryId } },
          {
            type: 'set',
            key: dueIntentIndexKey(now, deliveryId),
            value: { deliveryId, dueAtIso: next.nextAttemptAtIso },
          },
          { type: 'delete', key: quarantinedIntentIndexKey(tenantKey, deliveryId) },
        ],
      );
      return res.ok ? { released: true, summary: toQuarantinedSummary(next) } : { released: false };
    },

    abandonQuarantinedIntent: async ({ tenantKey, deliveryId, reason, now }) => {
      const primaryKey = intentKey(deliveryId);
      const row = await kv.get<PersistedIntentDto>(primaryKey);
      if (!row || row.value.tenantKey !== tenantKey || row.value.status !== 'ambiguous') {
        return { abandoned: false };
      }
      const next: PersistedIntentDto = {
        ...row.value,
        status: 'terminal',
        attemptVersion: row.value.attemptVersion + 1,
        channelPayload: undefined,
        lastOutcomeStatus: 'suppressed',
        lastOutcomeReasonCode: reason ?? 'operator_abandoned',
        updatedAtIso: encodeInstant(now),
      };
      const muts: AtomicMutation[] = [
        { type: 'set', key: primaryKey, value: next },
        { type: 'delete', key: quarantinedIntentIndexKey(tenantKey, deliveryId) },
      ];
      if (row.value.recipientKey) {
        muts.push({
          type: 'delete',
          key: recipientIntentIndexKey(tenantKey, row.value.recipientKey, deliveryId),
        });
      }
      const res = await atomicCommit(
        [{ key: primaryKey, versionstamp: row.versionstamp ?? null }],
        muts,
      );
      return res.ok
        ? { abandoned: true, summary: toQuarantinedSummary(next) }
        : { abandoned: false };
    },
  };

  const ledger: NotificationLedgerStorePort = {
    appendAttempt: async (entry) => {
      const dto = toLedgerDto(entry);
      await atomicCommit(
        [],
        [
          { type: 'set', key: ledgerKey(entry.recordedAt, entry.id), value: dto },
          { type: 'set', key: ledgerDescKey(entry.recordedAt, entry.id), value: dto },
          {
            type: 'set',
            key: ledgerTenantKey(entry.tenantKey, entry.recordedAt, entry.id),
            value: dto,
          },
        ],
      );
    },

    listAttempts: async (filter) => {
      // Item 13: Stream lazily past cursor until `limit + 1` matches are collected (both tenant-scoped and global!)
      const hasNarrowTenant = typeof filter.tenantKey === 'string' && filter.tenantKey.length > 0;
      const matches: DeliveryLedgerEntry[] = [];
      let pastCursor = !filter.cursor;
      let hasMore = false;

      const scanPrefix = async (prefix: KvKey): Promise<number> => {
        let scanned = 0;
        for await (const row of kv.list<PersistedLedgerDto>({ prefix })) {
          scanned++;
          const e = fromLedgerDto(row.value);
          if (filter.tenantKey && e.tenantKey !== filter.tenantKey) continue;
          if (filter.notificationId && e.notificationId !== filter.notificationId) continue;
          if (filter.channel && e.channel !== filter.channel) continue;
          if (filter.provider && e.provider !== filter.provider) continue;
          if (filter.outcomeStatus && e.outcomeStatus !== filter.outcomeStatus) continue;
          if (!pastCursor) {
            if (e.id === filter.cursor) pastCursor = true;
            continue;
          }
          if (matches.length >= filter.limit) {
            hasMore = true;
            break;
          }
          matches.push(e);
        }
        return scanned;
      };

      if (hasNarrowTenant) {
        await scanPrefix([ns, 'ledger_t', tSeg(filter.tenantKey!)]);
      } else {
        const scannedDesc = await scanPrefix([ns, 'ledger_desc']);
        if (scannedDesc === 0) {
          // Legacy fallback when reading stores populated prior to `ledger_desc`
          const allRows = (await collectList<PersistedLedgerDto>(kv, [ns, 'ledger'])).reverse();
          for (const row of allRows) {
            const e = fromLedgerDto(row.value);
            if (filter.notificationId && e.notificationId !== filter.notificationId) continue;
            if (filter.channel && e.channel !== filter.channel) continue;
            if (filter.provider && e.provider !== filter.provider) continue;
            if (filter.outcomeStatus && e.outcomeStatus !== filter.outcomeStatus) continue;
            if (!pastCursor) {
              if (e.id === filter.cursor) pastCursor = true;
              continue;
            }
            if (matches.length >= filter.limit) {
              hasMore = true;
              break;
            }
            matches.push(e);
          }
        }
      }

      const last = matches[matches.length - 1];
      return { entries: matches, nextCursor: hasMore && last ? last.id : null };
    },

    deleteByRetention: async (olderThan, limit) => {
      let deleted = 0;
      for await (const row of kv.list<PersistedLedgerDto>({ prefix: [ns, 'ledger'] })) {
        if (deleted >= limit) break;
        const recordedAt = decodeInstant(row.value.recordedAtIso);
        if (Temporal.Instant.compare(recordedAt, olderThan) >= 0) {
          // Chronologically ascending key order: every remaining entry is newer
          break;
        }
        await kv.delete(row.key);
        await kv.delete(ledgerDescKey(recordedAt, row.value.id));
        await kv.delete(ledgerTenantKey(row.value.tenantKey, recordedAt, row.value.id));
        const exactRev = formatReverseSortableTimestamp(recordedAt);
        const legacyRev = formatLegacyReverseSortableTimestamp(recordedAt);
        if (legacyRev !== exactRev) {
          const idSeg = encodeKvSegment('l', row.value.id);
          await kv.delete([ns, 'ledger_desc', legacyRev, idSeg]);
          await kv.delete([ns, 'ledger_t', tSeg(row.value.tenantKey), legacyRev, idSeg]);
        }
        deleted++;
      }
      return deleted;
    },
  };

  function pendingJournalIndexKey(tenantKey: string, opId: string): KvKey {
    return [ns, 'op_pending', tSeg(tenantKey), encodeKvSegment('op', opId)];
  }

  async function loadJournalIntents(journal: PersistedOpJournalDto): Promise<PersistedIntentDto[]> {
    if (journal.deliveryIntents && journal.deliveryIntents.length > 0) {
      return [...journal.deliveryIntents];
    }
    const count = journal.intentChunkCount ?? 0;
    if (count === 0) return [];
    const out: PersistedIntentDto[] = [];
    for (let i = 0; i < count; i++) {
      const chunk = await kv.get<readonly PersistedIntentDto[]>(
        journalChunkKey(journal.tenantKey, journal.opId, i),
      );
      if (chunk?.value) {
        out.push(...chunk.value);
      }
    }
    return out;
  }

  async function applyJournaledOperation(
    journal: PersistedOpJournalDto,
    idempKey: KvKey,
    journalKey: KvKey,
  ): Promise<boolean> {
    const recipientKey = journal.recipientKey ?? journal.inboxItem?.recipientKey;
    const allIntents = await loadJournalIntents(journal);

    for (let attempt = 0; attempt < 5; attempt++) {
      const currentJournal = await kv.get<PersistedOpJournalDto>(journalKey);
      if (!currentJournal || currentJournal.value.status === 'completed') {
        await kv.delete(pendingJournalIndexKey(journal.tenantKey, journal.opId));
        return false;
      }

      const checks: AtomicCheck[] = [
        { key: journalKey, versionstamp: currentJournal.versionstamp ?? null },
      ];
      const mutations: AtomicMutation[] = [];

      // S-H2 / H4: Check erasure fence for BOTH inbox AND push-only operations AND include
      // the fence key's versionstamp in the apply transaction CAS!
      let erasedFenced = false;
      if (recipientKey) {
        const fKey = erasureFenceKey(journal.tenantKey, recipientKey);
        const fenceEntry = await kv.get<{ readonly erasedAtIso: string }>(fKey);
        checks.push({ key: fKey, versionstamp: fenceEntry?.versionstamp ?? null });
        if (
          fenceEntry &&
          Temporal.Instant.compare(
              decodeInstant(journal.createdAtIso),
              decodeInstant(fenceEntry.value.erasedAtIso),
            ) <= 0
        ) {
          erasedFenced = true;
        }
      }

      // H3: Guard each inbox item & delivery intent with `versionstamp: null` when absent and SKIP
      // overwriting if already present, so settled deliveries or read inbox items are NEVER reset!
      if (!erasedFenced && journal.inboxItem) {
        const itemKey = inboxPrimaryKey(
          journal.inboxItem.tenantKey,
          journal.inboxItem.recipientKey,
          journal.inboxItem.id,
        );
        const existingItem = await kv.get<PersistedInboxItemDto>(itemKey);
        if (!existingItem) {
          checks.push({ key: itemKey, versionstamp: null });
          mutations.push({ type: 'set', key: itemKey, value: journal.inboxItem });
          if (
            journal.inboxItem.snoozedUntilIso !== null &&
            journal.inboxItem.archivedAtIso === null
          ) {
            const ptr = {
              tenantKey: journal.inboxItem.tenantKey,
              recipientKey: journal.inboxItem.recipientKey,
              id: journal.inboxItem.id,
              snoozedUntilIso: journal.inboxItem.snoozedUntilIso,
            };
            mutations.push({
              type: 'set',
              key: snoozeActiveKey(
                journal.inboxItem.tenantKey,
                journal.inboxItem.recipientKey,
                journal.inboxItem.id,
              ),
              value: ptr,
            });
            mutations.push({
              type: 'set',
              key: snoozeDueKey(
                decodeInstant(journal.inboxItem.snoozedUntilIso),
                journal.inboxItem.tenantKey,
                journal.inboxItem.recipientKey,
                journal.inboxItem.id,
              ),
              value: ptr,
            });
          }
        }
      }
      if (!erasedFenced && allIntents.length > 0) {
        for (const intent of allIntents) {
          const iKey = intentKey(intent.deliveryId);
          const existingIntent = await kv.get<PersistedIntentDto>(iKey);
          if (!existingIntent) {
            checks.push({ key: iKey, versionstamp: null });
            mutations.push({ type: 'set', key: iKey, value: intent });
            mutations.push({
              type: 'set',
              key: activeIntentIndexKey(intent.deliveryId),
              value: { deliveryId: intent.deliveryId },
            });
            mutations.push({
              type: 'set',
              key: dueIntentIndexKey(decodeInstant(intent.nextAttemptAtIso), intent.deliveryId),
              value: { deliveryId: intent.deliveryId, dueAtIso: intent.nextAttemptAtIso },
            });
            mutations.push({
              type: 'set',
              key: notificationIntentIndexKey(
                intent.tenantKey,
                intent.notificationId,
                intent.deliveryId,
              ),
              value: { deliveryId: intent.deliveryId },
            });
            if (intent.recipientKey) {
              mutations.push({
                type: 'set',
                key: recipientIntentIndexKey(
                  intent.tenantKey,
                  intent.recipientKey,
                  intent.deliveryId,
                ),
                value: { deliveryId: intent.deliveryId },
              });
            }
          }
        }
      }
      if (journal.fanoutTask) {
        const fKey = fanoutKey(journal.fanoutTask.taskId);
        const existingFanout = await kv.get<PersistedFanoutDto>(fKey);
        if (!existingFanout) {
          checks.push({ key: fKey, versionstamp: null });
          mutations.push({ type: 'set', key: fKey, value: journal.fanoutTask });
          if (journal.fanoutTask.status === 'pending') {
            mutations.push({
              type: 'set',
              key: pendingFanoutIndexKey(journal.fanoutTask.taskId),
              value: { taskId: journal.fanoutTask.taskId },
            });
          }
        }
      }

      mutations.push({
        type: 'set',
        key: idempKey,
        value: {
          _v: 1,
          opId: journal.opId,
          notificationId: journal.notificationId,
          requestFingerprint: journal.requestFingerprint,
          status: 'completed',
          createdAtIso: journal.createdAtIso,
        } satisfies PersistedIdempotencyDto,
      });
      // RFC 0021 §4.5.1: Atomically strip payload copies from completed journal and delete chunk keys!
      const chunkCount = journal.intentChunkCount ?? 0;
      for (let i = 0; i < chunkCount; i++) {
        mutations.push({
          type: 'delete',
          key: journalChunkKey(journal.tenantKey, journal.opId, i),
        });
      }
      mutations.push({
        type: 'set',
        key: journalKey,
        value: {
          _v: 1,
          opId: journal.opId,
          tenantKey: journal.tenantKey,
          ...(journal.recipientKey ? { recipientKey: journal.recipientKey } : {}),
          namespace: journal.namespace,
          idempotencyHash: journal.idempotencyHash,
          requestFingerprint: journal.requestFingerprint,
          notificationId: journal.notificationId,
          status: 'completed',
          createdAtIso: journal.createdAtIso,
        } satisfies PersistedOpJournalDto,
      });
      mutations.push({
        type: 'delete',
        key: pendingJournalIndexKey(journal.tenantKey, journal.opId),
      });
      const res = await atomicCommit(checks, mutations);
      if (res.ok) return true;
    }
    return false;
  }

  const unitOfWork: NotificationUnitOfWorkPort = {
    commitNotificationOperation: async (
      input: CommitNotificationOperationInput,
    ): Promise<CommitNotificationOperationResult> => {
      const idempHash = await sha256Hex(input.idempotencyKey);
      const idempKey: KvKey = [
        ns,
        'idemp',
        tSeg(input.tenantKey),
        encodeKvSegment('ns', input.namespace),
        encodeKvSegment('h', idempHash),
      ];

      async function driveExistingReservation(
        existing: PersistedIdempotencyDto,
      ): Promise<CommitNotificationOperationResult> {
        if (existing.requestFingerprint !== input.requestFingerprint) {
          return {
            status: 'idempotency_conflict',
            existingNotificationId: existing.notificationId,
          };
        }
        // Item 6: NEVER report `duplicate_replay` while the reserved journal is still unapplied!
        if (existing.status !== 'completed') {
          const existingJournalKey: KvKey = [
            ns,
            'op_journal',
            tSeg(input.tenantKey),
            encodeKvSegment('op', existing.opId),
          ];
          const existingJournal = await kv.get<PersistedOpJournalDto>(existingJournalKey);
          if (existingJournal && existingJournal.value.status !== 'completed') {
            try {
              await applyJournaledOperation(existingJournal.value, idempKey, existingJournalKey);
            } catch (err) {
              if (err instanceof KvAtomicCommitUnconfirmedError) {
                const latest = await kv.get<PersistedOpJournalDto>(existingJournalKey);
                if (latest && latest.value.status === 'completed') {
                  return {
                    status: 'duplicate_replay',
                    notificationId: existing.notificationId,
                  };
                }
                if (latest && latest.value.status === 'journaled') {
                  await atomicCommit(
                    [{ key: existingJournalKey, versionstamp: latest.versionstamp ?? null }],
                    [{
                      type: 'set',
                      key: existingJournalKey,
                      value: {
                        ...latest.value,
                        status: 'reconciling',
                      } satisfies PersistedOpJournalDto,
                    }],
                  );
                }
              }
              throw err;
            }
          }
          const verified = await kv.get<PersistedOpJournalDto>(existingJournalKey);
          if (!verified || verified.value.status !== 'completed') {
            throw new Error(
              `Notification operation "${existing.opId}" is still pending reconciliation; retry safely.`,
            );
          }
        }
        return {
          status: 'duplicate_replay',
          notificationId: existing.notificationId,
        };
      }

      const existing = await kv.get<PersistedIdempotencyDto>(idempKey);
      if (existing) {
        return await driveExistingReservation(existing.value);
      }

      const nowIso = encodeInstant(input.now);
      const journalKey: KvKey = [
        ns,
        'op_journal',
        tSeg(input.tenantKey),
        encodeKvSegment('op', input.opId),
      ];
      const pendingIdxKey = pendingJournalIndexKey(input.tenantKey, input.opId);
      const intentDtos = input.deliveryIntents ? input.deliveryIntents.map(toIntentDto) : [];
      // RFC 0021 §4.5.1: Byte-aware 52 KiB chunk packing so large email/push payloads never breach 64 KiB KV value cap!
      const MAX_JOURNAL_CHUNK_BYTES = 52 * 1024;
      const enc = new TextEncoder();
      const chunks: PersistedIntentDto[][] = [];
      let currentChunk: PersistedIntentDto[] = [];
      let currentBytes = 2; // '[]'
      for (const dto of intentDtos) {
        const dtoBytes = enc.encode(JSON.stringify(dto)).byteLength + 1;
        if (currentChunk.length > 0 && currentBytes + dtoBytes > MAX_JOURNAL_CHUNK_BYTES) {
          chunks.push(currentChunk);
          currentChunk = [dto];
          currentBytes = 2 + dtoBytes;
        } else {
          currentChunk.push(dto);
          currentBytes += dtoBytes;
        }
      }
      if (currentChunk.length > 0) chunks.push(currentChunk);
      const chunkCount = chunks.length;

      const chunkMutations: AtomicMutation[] = [];
      for (let i = 0; i < chunkCount; i++) {
        chunkMutations.push({
          type: 'set',
          key: journalChunkKey(input.tenantKey, input.opId, i),
          value: chunks[i],
        });
      }

      const journal: PersistedOpJournalDto = {
        _v: 1,
        opId: input.opId,
        tenantKey: input.tenantKey,
        ...(input.recipientKey ?? input.inboxItem?.recipientKey
          ? { recipientKey: input.recipientKey ?? input.inboxItem?.recipientKey }
          : {}),
        namespace: input.namespace,
        idempotencyHash: idempHash,
        requestFingerprint: input.requestFingerprint,
        notificationId: input.notificationId,
        status: 'journaled',
        ...(input.inboxItem ? { inboxItem: toInboxItemDto(input.inboxItem) } : {}),
        ...(chunkCount > 0 ? { intentChunkCount: chunkCount } : {}),
        ...(input.fanoutTask ? { fanoutTask: toFanoutDto(input.fanoutTask) } : {}),
        createdAtIso: nowIso,
      };

      let reserveOk = false;
      for (let reserveAttempt = 0; reserveAttempt < 4 && !reserveOk; reserveAttempt++) {
        try {
          const reserveRes = await atomicCommit(
            [{ key: idempKey, versionstamp: null }],
            [
              ...chunkMutations,
              { type: 'set', key: journalKey, value: journal },
              { type: 'set', key: pendingIdxKey, value: { journalKey } },
              {
                type: 'set',
                key: idempKey,
                value: {
                  _v: 1,
                  opId: input.opId,
                  notificationId: input.notificationId,
                  requestFingerprint: input.requestFingerprint,
                  status: 'journaled',
                  createdAtIso: nowIso,
                } satisfies PersistedIdempotencyDto,
              },
            ],
          );
          reserveOk = reserveRes.ok;
        } catch (err) {
          if (err instanceof KvAtomicCommitUnconfirmedError) {
            const reread = await kv.get<PersistedIdempotencyDto>(idempKey);
            if (reread) {
              if (reread.value.opId === input.opId) {
                reserveOk = true;
              } else {
                return await driveExistingReservation(reread.value);
              }
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        }
        if (!reserveOk) {
          const reread = await kv.get<PersistedIdempotencyDto>(idempKey);
          if (reread) {
            return await driveExistingReservation(reread.value);
          }
        }
      }

      if (!reserveOk) {
        throw new Error(
          `Notification operation "${input.opId}" failed to reserve idempotency record after CAS retries.`,
        );
      }

      try {
        const applied = await applyJournaledOperation(journal, idempKey, journalKey);
        if (!applied) {
          const latest = await kv.get<PersistedOpJournalDto>(journalKey);
          if (!latest || latest.value.status !== 'completed') {
            if (latest) {
              await atomicCommit(
                [{ key: journalKey, versionstamp: latest.versionstamp ?? null }],
                [{
                  type: 'set',
                  key: journalKey,
                  value: {
                    ...latest.value,
                    status: 'reconciling',
                  } satisfies PersistedOpJournalDto,
                }],
              );
            }
            throw new Error(
              `Notification operation "${input.opId}" journaled for reconciliation after apply CAS contention.`,
            );
          }
        }
      } catch (err) {
        if (err instanceof KvAtomicCommitUnconfirmedError) {
          const latest = await kv.get<PersistedOpJournalDto>(journalKey);
          if (latest && latest.value.status === 'completed') {
            return { status: 'committed', notificationId: input.notificationId };
          }
          if (latest && latest.value.status === 'journaled') {
            await atomicCommit(
              [{ key: journalKey, versionstamp: latest.versionstamp ?? null }],
              [{
                type: 'set',
                key: journalKey,
                value: {
                  ...latest.value,
                  status: 'reconciling',
                } satisfies PersistedOpJournalDto,
              }],
            );
          }
          // Item 6: Never claim `committed` while the operation is still awaiting reconciliation!
          throw err;
        }
        throw err;
      }

      return { status: 'committed', notificationId: input.notificationId };
    },

    reconcilePendingOperations: async (_now, limit) => {
      const pendingPtrs = await collectList<{ readonly journalKey: KvKey }>(
        kv,
        [ns, 'op_pending'],
        Math.max(limit * 2, 32),
      );
      let reconciled = 0;
      let failed = 0;
      for (const ptr of pendingPtrs) {
        if (reconciled + failed >= limit) break;
        const row = await kv.get<PersistedOpJournalDto>(ptr.value.journalKey);
        if (!row || row.value.status === 'completed') {
          await kv.delete(ptr.key);
          continue;
        }
        const j = row.value;
        const idempKey: KvKey = [
          ns,
          'idemp',
          tSeg(j.tenantKey),
          encodeKvSegment('ns', j.namespace),
          encodeKvSegment('h', j.idempotencyHash),
        ];
        try {
          const applied = await applyJournaledOperation(j, idempKey, ptr.value.journalKey);
          if (applied) reconciled++;
        } catch {
          failed++;
        }
      }
      return { reconciled, failed };
    },

    lookupNotificationOperation: async (tenantKey, namespace, idempotencyKey) => {
      const idempHash = await sha256Hex(idempotencyKey);
      const idempKey: KvKey = [
        ns,
        'idemp',
        tSeg(tenantKey),
        encodeKvSegment('ns', namespace),
        encodeKvSegment('h', idempHash),
      ];
      const entry = await kv.get<PersistedIdempotencyDto>(idempKey);
      if (!entry) return undefined;
      return {
        notificationId: entry.value.notificationId,
        requestFingerprint: entry.value.requestFingerprint,
        status: entry.value.status,
      };
    },
  };

  const channelStores = createKvNotificationChannelStores(kv, [ns]);

  const healthCheck = async (): Promise<{ readonly ok: boolean; readonly details?: string }> => {
    try {
      await kv.get([ns, '__health__']);
      return { ok: true };
    } catch (err) {
      return { ok: false, details: err instanceof Error ? err.message : String(err) };
    }
  };

  return {
    inbox,
    targets,
    topics,
    preferences,
    outbox,
    ledger,
    unitOfWork,
    ...channelStores,
    healthCheck,
  };
}

export {
  decodeInstant,
  encodeInstant,
  encodeKvSegment,
  formatSortableTimestamp,
} from './codecs.ts';
