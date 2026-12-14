/**
 * PostgreSQL adapter implementing all six notification Store Ports plus the transactional
 * Unit-of-Work port (`#2902`), with first-class support for joining an active host transaction.
 *
 * Compatible with `@netscript/database/pg-fast` (`adaptPgFastClient`), Prisma interactive
 * transactions (`adaptPrismaSqlClient`), and `pg` (`adaptPgPoolClient`).
 *
 * @module
 */

import {
  type DeliveryLedgerEntry,
  evaluateEndpointOutcomeTransition,
  type InboxCounts,
  type InboxItemRecord,
  type InboxPreferencesDocument,
  type InboxTabId,
  type NotificationBindingOwner,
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
  QuarantinedIntentSummary,
  TopicSubscriberRef,
} from '../../ports/stores/mod.ts';
import { createPostgresNotificationChannelStores } from './channel-stores.ts';
import {
  decodeInstant,
  encodeInstant,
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
} from '../kv/codecs.ts';
import {
  type NotificationsSqlClient,
  type NotificationsSqlParameter,
  type PostgresNotificationSchemaOptions,
  type PostgresNotificationTables,
  resolvePostgresNotificationTables,
} from './schema.ts';

export {
  adaptPgFastClient,
  adaptPgPoolClient,
  adaptPrismaSqlClient,
  buildNotificationsPostgresSchemaSql,
  buildNotificationsPostgresSchemaStatements,
  buildNotificationsPostgresSchemaUpgradeStatements,
  ensurePostgresNotificationSchema,
  NOTIFICATIONS_POSTGRES_SCHEMA_VERSION,
  type NotificationsSqlClient,
  type NotificationsSqlParameter,
  type NotificationsSqlRow,
  type PgFastLikeClient,
  type PgPoolLikeClient,
  type PostgresNotificationSchemaOptions,
  type PostgresNotificationTables,
  type PrismaLikeSqlClient,
  resolvePostgresNotificationTables,
} from './schema.ts';
export {
  createPostgresNotificationRateBudget,
  type PostgresNotificationRateBudgetOptions,
} from './rate-budget.ts';

/** Options for {@linkcode createPostgresNotificationStores}. */
export type CreatePostgresNotificationStoresOptions = PostgresNotificationSchemaOptions;

/**
 * {@linkcode NotificationStores} backed by PostgreSQL with transaction-joining support via
 * {@linkcode PostgresNotificationStores.withTransactionClient}.
 */
export interface PostgresNotificationStores extends NotificationStores {
  /** Resolved quoted PostgreSQL table identifiers. */
  readonly tables: PostgresNotificationTables;
  /**
   * Return a store bundle bound to an active host SQL transaction client (`txClient`) so business
   * writes and notification operations commit or roll back in one atomic PostgreSQL transaction.
   */
  readonly withTransactionClient: (
    txClient: NotificationsSqlClient,
  ) => PostgresNotificationStores;
}

function parseDto<T>(raw: unknown): T {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as T;
  }
  return raw as T;
}

function toNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'string') return Number(raw);
  return 0;
}

function runInTx<T>(
  client: NotificationsSqlClient,
  work: (tx: NotificationsSqlClient) => Promise<T>,
): Promise<T> {
  return client.begin ? client.begin(work) : work(client);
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

function ownerColumns(owner: NotificationBindingOwner): {
  readonly ownerType: 'principal' | 'capability';
  readonly principalId: string | null;
  readonly sessionId: string | null;
  readonly capabilityScope: string | null;
  readonly grantId: string | null;
} {
  if (owner.type === 'principal') {
    return {
      ownerType: 'principal',
      principalId: owner.principalId,
      sessionId: owner.sessionId ?? null,
      capabilityScope: null,
      grantId: null,
    };
  }
  return {
    ownerType: 'capability',
    principalId: null,
    sessionId: null,
    capabilityScope: owner.capabilityScope,
    grantId: owner.grantId,
  };
}

function itemBelongsToTabSql(tab: InboxTabId): string {
  if (tab === 'archived') return 'archived_at_ms IS NOT NULL';
  if (tab === 'snoozed') return 'archived_at_ms IS NULL AND snoozed_until_ms IS NOT NULL';
  if (tab === 'unread') {
    return 'archived_at_ms IS NULL AND snoozed_until_ms IS NULL AND read_at_ms IS NULL';
  }
  return 'archived_at_ms IS NULL AND snoozed_until_ms IS NULL';
}

function parseInboxCursor(
  cursor: string,
): { readonly createdAtMs: number; readonly id: string } | null {
  const sep = cursor.indexOf('_');
  if (sep <= 0) return null;
  const ms = Number(cursor.slice(0, sep));
  const id = cursor.slice(sep + 1);
  if (!Number.isFinite(ms) || id.length === 0) return null;
  return { createdAtMs: ms, id };
}

async function insertInboxRow(
  tx: NotificationsSqlClient,
  tables: PostgresNotificationTables,
  item: InboxItemRecord,
  onConflict: 'upsert' | 'ignore',
): Promise<void> {
  const dto = toInboxItemDto(item);
  const conflictSql = onConflict === 'upsert'
    ? `ON CONFLICT (tenant_key, recipient_key, id) DO UPDATE SET
        version = EXCLUDED.version,
        principal_id = EXCLUDED.principal_id,
        contract_version = EXCLUDED.contract_version,
        kind = EXCLUDED.kind,
        category = EXCLUDED.category,
        severity = EXCLUDED.severity,
        created_at_ms = EXCLUDED.created_at_ms,
        seen_at_ms = EXCLUDED.seen_at_ms,
        read_at_ms = EXCLUDED.read_at_ms,
        archived_at_ms = EXCLUDED.archived_at_ms,
        snoozed_until_ms = EXCLUDED.snoozed_until_ms,
        snooze_lease_token = EXCLUDED.snooze_lease_token,
        snooze_lease_until_ms = EXCLUDED.snooze_lease_until_ms,
        updated_at_ms = EXCLUDED.updated_at_ms,
        dto = EXCLUDED.dto`
    : 'ON CONFLICT (tenant_key, recipient_key, id) DO NOTHING';

  await tx.query(
    `INSERT INTO ${tables.inbox} (
      tenant_key, recipient_key, id, version, principal_id, contract_version,
      kind, category, severity, created_at_ms, seen_at_ms, read_at_ms,
      archived_at_ms, snoozed_until_ms, snooze_lease_token, snooze_lease_until_ms,
      updated_at_ms, dto
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11, $12,
      $13, $14, $15, $16,
      $17, $18::jsonb
    ) ${conflictSql}`,
    [
      item.tenantKey,
      item.recipientKey,
      item.id,
      item.version,
      item.principalId,
      item.contractVersion,
      item.kind,
      item.category,
      item.severity,
      item.createdAt.epochMilliseconds,
      item.seenAt ? item.seenAt.epochMilliseconds : null,
      item.readAt ? item.readAt.epochMilliseconds : null,
      item.archivedAt ? item.archivedAt.epochMilliseconds : null,
      item.snoozedUntil ? item.snoozedUntil.epochMilliseconds : null,
      dto.snoozeLeaseToken ?? null,
      dto.snoozeLeaseUntilMs ?? null,
      item.updatedAt.epochMilliseconds,
      JSON.stringify(dto),
    ],
  );
}

async function insertOutboxIntentRow(
  tx: NotificationsSqlClient,
  tables: PostgresNotificationTables,
  dto: PersistedIntentDto,
  onConflict: 'upsert' | 'ignore',
): Promise<void> {
  const conflictSql = onConflict === 'upsert'
    ? `ON CONFLICT (delivery_id) DO UPDATE SET
        status = EXCLUDED.status,
        attempt_version = EXCLUDED.attempt_version,
        attempt_count = EXCLUDED.attempt_count,
        lease_token = EXCLUDED.lease_token,
        lease_expires_at_ms = EXCLUDED.lease_expires_at_ms,
        next_attempt_at_ms = EXCLUDED.next_attempt_at_ms,
        updated_at_ms = EXCLUDED.updated_at_ms,
        dto = EXCLUDED.dto`
    : 'ON CONFLICT (delivery_id) DO NOTHING';

  await tx.query(
    `INSERT INTO ${tables.outboxIntents} (
      delivery_id, tenant_key, notification_id, channel, recipient_key, binding_id, status,
      attempt_version, attempt_count, retry_budget_used, audit_recipient_digest,
      lease_token, lease_expires_at_ms, next_attempt_at_ms, updated_at_ms, dto
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11,
      $12, $13, $14, $15, $16::jsonb
    ) ${conflictSql}`,
    [
      dto.deliveryId,
      dto.tenantKey,
      dto.notificationId,
      dto.channel ?? 'push',
      dto.recipientKey ?? null,
      dto.bindingId ?? null,
      dto.status,
      dto.attemptVersion,
      dto.attemptCount,
      dto.retryBudgetUsed ?? 0,
      dto.auditRecipientDigest ?? null,
      dto.leaseToken ?? null,
      dto.leaseExpiresAtIso ? decodeInstant(dto.leaseExpiresAtIso).epochMilliseconds : null,
      decodeInstant(dto.nextAttemptAtIso).epochMilliseconds,
      decodeInstant(dto.updatedAtIso).epochMilliseconds,
      JSON.stringify(dto),
    ],
  );
}

async function insertFanoutRow(
  tx: NotificationsSqlClient,
  tables: PostgresNotificationTables,
  dto: PersistedFanoutDto,
  onConflict: 'upsert' | 'ignore',
): Promise<void> {
  const conflictSql = onConflict === 'upsert'
    ? `ON CONFLICT (task_id) DO UPDATE SET
        status = EXCLUDED.status,
        version = EXCLUDED.version,
        lease_token = EXCLUDED.lease_token,
        lease_expires_at_ms = EXCLUDED.lease_expires_at_ms,
        updated_at_ms = EXCLUDED.updated_at_ms,
        dto = EXCLUDED.dto`
    : 'ON CONFLICT (task_id) DO NOTHING';

  await tx.query(
    `INSERT INTO ${tables.fanoutTasks} (
      task_id, tenant_key, status, version, lease_token, lease_expires_at_ms, updated_at_ms, dto
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8::jsonb
    ) ${conflictSql}`,
    [
      dto.taskId,
      dto.tenantKey,
      dto.status,
      dto.version ?? 1,
      dto.leaseToken ?? null,
      dto.leaseExpiresAtIso ? decodeInstant(dto.leaseExpiresAtIso).epochMilliseconds : null,
      decodeInstant(dto.updatedAtIso).epochMilliseconds,
      JSON.stringify(dto),
    ],
  );
}

/**
 * Create the complete {@linkcode PostgresNotificationStores} bundle backed by PostgreSQL.
 *
 * Call {@linkcode ensurePostgresNotificationSchema} during startup or apply
 * {@linkcode buildNotificationsPostgresSchemaSql} in your migration toolchain before use.
 */
export function createPostgresNotificationStores(
  client: NotificationsSqlClient,
  options: CreatePostgresNotificationStoresOptions = {},
): PostgresNotificationStores {
  const tables = resolvePostgresNotificationTables(options);

  const inbox: NotificationInboxStorePort = {
    append: async (item) => {
      await insertInboxRow(client, tables, item, 'upsert');
      return item;
    },

    list: async ({ scope, tab, cursor, limit, includeCounts }) => {
      const bounded = Math.max(1, Math.min(limit, 100));
      const params: NotificationsSqlParameter[] = [scope.tenantKey, scope.recipientKey];
      let cursorClause = '';
      if (cursor) {
        const parsed = parseInboxCursor(cursor);
        if (parsed) {
          params.push(parsed.createdAtMs, parsed.id);
          cursorClause = ` AND (created_at_ms < $3 OR (created_at_ms = $3 AND id < $4))`;
        }
      }
      params.push(bounded + 1);
      const limitParam = `$${params.length}`;
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.inbox}
         WHERE tenant_key = $1 AND recipient_key = $2 AND ${itemBelongsToTabSql(tab)}${cursorClause}
         ORDER BY created_at_ms DESC, id DESC
         LIMIT ${limitParam}`,
        params,
      );
      const hasMore = rows.length > bounded;
      const slice = rows.slice(0, bounded).map((r) =>
        fromInboxItemDto(parseDto<PersistedInboxItemDto>(r.dto))
      );
      const last = slice[slice.length - 1];
      const nextCursor = hasMore && last ? `${last.createdAt.epochMilliseconds}_${last.id}` : null;
      const counts = includeCounts ? await inbox.getCounts(scope) : undefined;
      return {
        items: slice,
        nextCursor,
        ...(counts ? { counts } : {}),
      };
    },

    getCounts: async (scope): Promise<InboxCounts> => {
      const rows = await client.query<{
        readonly all_count: unknown;
        readonly unread_count: unknown;
        readonly snoozed_count: unknown;
        readonly archived_count: unknown;
      }>(
        `SELECT
          COUNT(*) FILTER (WHERE archived_at_ms IS NULL AND snoozed_until_ms IS NULL) AS all_count,
          COUNT(*) FILTER (WHERE archived_at_ms IS NULL AND snoozed_until_ms IS NULL AND read_at_ms IS NULL) AS unread_count,
          COUNT(*) FILTER (WHERE archived_at_ms IS NULL AND snoozed_until_ms IS NOT NULL) AS snoozed_count,
          COUNT(*) FILTER (WHERE archived_at_ms IS NOT NULL) AS archived_count
         FROM ${tables.inbox}
         WHERE tenant_key = $1 AND recipient_key = $2`,
        [scope.tenantKey, scope.recipientKey],
      );
      const row = rows[0];
      return {
        all: row ? toNumber(row.all_count) : 0,
        unread: row ? toNumber(row.unread_count) : 0,
        snoozed: row ? toNumber(row.snoozed_count) : 0,
        archived: row ? toNumber(row.archived_count) : 0,
      };
    },

    getById: async (scope, id) => {
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.inbox}
         WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
        [scope.tenantKey, scope.recipientKey, id],
      );
      return rows[0] ? fromInboxItemDto(parseDto<PersistedInboxItemDto>(rows[0].dto)) : undefined;
    },

    markSeen: async (scope, ids, seenAt) => {
      if (ids.length === 0) return 0;
      return await runInTx(client, async (tx) => {
        const seenIso = encodeInstant(seenAt);
        const seenMs = seenAt.epochMilliseconds;
        let updated = 0;
        for (const id of ids) {
          const rows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.inbox}
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3 AND seen_at_ms IS NULL
             FOR UPDATE`,
            [scope.tenantKey, scope.recipientKey, id],
          );
          if (!rows[0]) continue;
          const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
          const next: PersistedInboxItemDto = {
            ...prev,
            version: prev.version + 1,
            seenAtIso: seenIso,
            updatedAtIso: seenIso,
          };
          await tx.query(
            `UPDATE ${tables.inbox}
             SET version = $4, seen_at_ms = $5, updated_at_ms = $5, dto = $6::jsonb
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
            [scope.tenantKey, scope.recipientKey, id, next.version, seenMs, JSON.stringify(next)],
          );
          updated++;
        }
        return updated;
      });
    },

    markRead: async (scope, ids, readAt) => {
      if (ids.length === 0) return 0;
      return await runInTx(client, async (tx) => {
        const readIso = encodeInstant(readAt);
        const readMs = readAt.epochMilliseconds;
        let updated = 0;
        for (const id of ids) {
          const rows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.inbox}
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3 AND read_at_ms IS NULL
             FOR UPDATE`,
            [scope.tenantKey, scope.recipientKey, id],
          );
          if (!rows[0]) continue;
          const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
          const next: PersistedInboxItemDto = {
            ...prev,
            version: prev.version + 1,
            seenAtIso: prev.seenAtIso ?? readIso,
            readAtIso: readIso,
            updatedAtIso: readIso,
          };
          const seenMs = prev.seenAtIso ? decodeInstant(prev.seenAtIso).epochMilliseconds : readMs;
          await tx.query(
            `UPDATE ${tables.inbox}
             SET version = $4, seen_at_ms = $5, read_at_ms = $6, updated_at_ms = $6, dto = $7::jsonb
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
            [
              scope.tenantKey,
              scope.recipientKey,
              id,
              next.version,
              seenMs,
              readMs,
              JSON.stringify(next),
            ],
          );
          updated++;
        }
        return updated;
      });
    },

    markUnread: async (scope, ids, now) => {
      if (ids.length === 0) return 0;
      return await runInTx(client, async (tx) => {
        const nowIso = encodeInstant(now);
        const nowMs = now.epochMilliseconds;
        let updated = 0;
        for (const id of ids) {
          const rows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.inbox}
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3 AND read_at_ms IS NOT NULL
             FOR UPDATE`,
            [scope.tenantKey, scope.recipientKey, id],
          );
          if (!rows[0]) continue;
          const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
          const next: PersistedInboxItemDto = {
            ...prev,
            version: prev.version + 1,
            readAtIso: null,
            updatedAtIso: nowIso,
          };
          await tx.query(
            `UPDATE ${tables.inbox}
             SET version = $4, read_at_ms = NULL, updated_at_ms = $5, dto = $6::jsonb
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
            [scope.tenantKey, scope.recipientKey, id, next.version, nowMs, JSON.stringify(next)],
          );
          updated++;
        }
        return updated;
      });
    },

    markAllRead: async (scope, readAt) => {
      const rows = await client.query<{ readonly id: string }>(
        `SELECT id FROM ${tables.inbox}
         WHERE tenant_key = $1 AND recipient_key = $2
           AND archived_at_ms IS NULL AND snoozed_until_ms IS NULL AND read_at_ms IS NULL`,
        [scope.tenantKey, scope.recipientKey],
      );
      return await inbox.markRead(scope, rows.map((r) => r.id), readAt);
    },

    archive: async (scope, ids, archivedAt, _signal, options) => {
      if (ids.length === 0) return 0;
      const cancelChannels = options?.cancelPendingChannels ??
        (options?.cancelPendingPush !== false ? ['push'] : []);
      const cancelChannelSet = new Set(cancelChannels);
      return await runInTx(client, async (tx) => {
        const archIso = encodeInstant(archivedAt);
        const archMs = archivedAt.epochMilliseconds;
        let updated = 0;
        for (const id of ids) {
          const rows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.inbox}
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3 AND archived_at_ms IS NULL
             FOR UPDATE`,
            [scope.tenantKey, scope.recipientKey, id],
          );
          if (!rows[0]) continue;
          const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
          const next: PersistedInboxItemDto = {
            ...prev,
            version: prev.version + 1,
            archivedAtIso: archIso,
            snoozedUntilIso: null,
            snoozeLeaseToken: undefined,
            snoozeLeaseUntilMs: undefined,
            updatedAtIso: archIso,
          };
          await tx.query(
            `UPDATE ${tables.inbox}
             SET version = $4, archived_at_ms = $5, snoozed_until_ms = NULL,
                 snooze_lease_token = NULL, snooze_lease_until_ms = NULL,
                 updated_at_ms = $5, dto = $6::jsonb
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
            [scope.tenantKey, scope.recipientKey, id, next.version, archMs, JSON.stringify(next)],
          );
          if (cancelChannelSet.size > 0) {
            const intentRows = await tx.query<{ readonly dto: unknown }>(
              `SELECT dto FROM ${tables.outboxIntents}
               WHERE tenant_key = $1 AND notification_id = $2 AND status IN ('pending', 'deferred')
               FOR UPDATE`,
              [scope.tenantKey, id],
            );
            for (const iRow of intentRows) {
              const iDto = parseDto<PersistedIntentDto>(iRow.dto);
              if (!cancelChannelSet.has(iDto.channel ?? 'push')) continue;
              const nextIntent: PersistedIntentDto = {
                ...iDto,
                status: 'terminal',
                attemptVersion: iDto.attemptVersion + 1,
                lastOutcomeStatus: 'suppressed',
                lastOutcomeReasonCode: 'notification_archived',
                channelPayload: undefined,
                updatedAtIso: archIso,
              };
              await tx.query(
                `UPDATE ${tables.outboxIntents}
                 SET status = 'terminal', attempt_version = $2, dto = $3::jsonb
                 WHERE delivery_id = $1`,
                [iDto.deliveryId, nextIntent.attemptVersion, JSON.stringify(nextIntent)],
              );
            }
          }
          updated++;
        }
        return updated;
      });
    },

    unarchive: async (scope, ids, now) => {
      if (ids.length === 0) return 0;
      return await runInTx(client, async (tx) => {
        const nowIso = encodeInstant(now);
        const nowMs = now.epochMilliseconds;
        let updated = 0;
        for (const id of ids) {
          const rows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.inbox}
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3 AND archived_at_ms IS NOT NULL
             FOR UPDATE`,
            [scope.tenantKey, scope.recipientKey, id],
          );
          if (!rows[0]) continue;
          const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
          const next: PersistedInboxItemDto = {
            ...prev,
            version: prev.version + 1,
            archivedAtIso: null,
            updatedAtIso: nowIso,
          };
          await tx.query(
            `UPDATE ${tables.inbox}
             SET version = $4, archived_at_ms = NULL, updated_at_ms = $5, dto = $6::jsonb
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
            [scope.tenantKey, scope.recipientKey, id, next.version, nowMs, JSON.stringify(next)],
          );
          updated++;
        }
        return updated;
      });
    },

    snooze: async (scope, id, snoozedUntil, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.inbox}
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3
           FOR UPDATE`,
          [scope.tenantKey, scope.recipientKey, id],
        );
        if (!rows[0]) return undefined;
        const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
        const snoozedUntilIso = encodeInstant(snoozedUntil);
        const next: PersistedInboxItemDto = {
          ...prev,
          version: prev.version + 1,
          archivedAtIso: null,
          snoozedUntilIso,
          snoozeLeaseToken: undefined,
          snoozeLeaseUntilMs: undefined,
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.inbox}
           SET version = $4, archived_at_ms = NULL, snoozed_until_ms = $5,
               snooze_lease_token = NULL, snooze_lease_until_ms = NULL,
               updated_at_ms = $6, dto = $7::jsonb
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
          [
            scope.tenantKey,
            scope.recipientKey,
            id,
            next.version,
            snoozedUntil.epochMilliseconds,
            now.epochMilliseconds,
            JSON.stringify(next),
          ],
        );
        return fromInboxItemDto(next);
      });
    },

    unsnooze: async (scope, id, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.inbox}
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3
           FOR UPDATE`,
          [scope.tenantKey, scope.recipientKey, id],
        );
        if (!rows[0]) return undefined;
        const prev = parseDto<PersistedInboxItemDto>(rows[0].dto);
        const next: PersistedInboxItemDto = {
          ...prev,
          version: prev.version + 1,
          snoozedUntilIso: null,
          snoozeLeaseToken: undefined,
          snoozeLeaseUntilMs: undefined,
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.inbox}
           SET version = $4, snoozed_until_ms = NULL,
               snooze_lease_token = NULL, snooze_lease_until_ms = NULL,
               updated_at_ms = $5, dto = $6::jsonb
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
          [
            scope.tenantKey,
            scope.recipientKey,
            id,
            next.version,
            now.epochMilliseconds,
            JSON.stringify(next),
          ],
        );
        return fromInboxItemDto(next);
      });
    },

    claimDueSnoozes: async (now, limit, leaseDurationMs) => {
      return await runInTx(client, async (tx) => {
        const nowMs = now.epochMilliseconds;
        const leaseUntilMs = nowMs + leaseDurationMs;
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.inbox}
           WHERE archived_at_ms IS NULL
             AND snoozed_until_ms IS NOT NULL
             AND snoozed_until_ms <= $1
             AND (snooze_lease_until_ms IS NULL OR snooze_lease_until_ms <= $1)
           ORDER BY snoozed_until_ms ASC, id ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED`,
          [nowMs, limit],
        );
        const claims: ClaimedSnoozeRecord[] = [];
        for (const row of rows) {
          const dto = parseDto<PersistedInboxItemDto>(row.dto);
          if (!dto.snoozedUntilIso) continue;
          const leaseToken = crypto.randomUUID();
          const next: PersistedInboxItemDto = {
            ...dto,
            snoozeLeaseToken: leaseToken,
            snoozeLeaseUntilMs: leaseUntilMs,
          };
          await tx.query(
            `UPDATE ${tables.inbox}
             SET snooze_lease_token = $4, snooze_lease_until_ms = $5, dto = $6::jsonb
             WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
            [
              dto.tenantKey,
              dto.recipientKey,
              dto.id,
              leaseToken,
              leaseUntilMs,
              JSON.stringify(next),
            ],
          );
          claims.push({
            tenantKey: dto.tenantKey,
            recipientKey: dto.recipientKey,
            id: dto.id,
            expectedVersion: dto.version,
            expectedSnoozedUntil: decodeInstant(dto.snoozedUntilIso),
            leaseToken,
          });
        }
        return claims;
      });
    },

    resurfaceIfDue: async (claim, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.inbox}
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3
             AND version = $4
             AND archived_at_ms IS NULL
             AND snoozed_until_ms = $5
             AND snooze_lease_token = $6
           FOR UPDATE`,
          [
            claim.tenantKey,
            claim.recipientKey,
            claim.id,
            claim.expectedVersion,
            claim.expectedSnoozedUntil.epochMilliseconds,
            claim.leaseToken,
          ],
        );
        if (!rows[0]) return { resurfaced: false };
        const dto = parseDto<PersistedInboxItemDto>(rows[0].dto);
        const next: PersistedInboxItemDto = {
          ...dto,
          version: dto.version + 1,
          snoozedUntilIso: null,
          readAtIso: null,
          snoozeLeaseToken: undefined,
          snoozeLeaseUntilMs: undefined,
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.inbox}
           SET version = $4, snoozed_until_ms = NULL, read_at_ms = NULL,
               snooze_lease_token = NULL, snooze_lease_until_ms = NULL,
               updated_at_ms = $5, dto = $6::jsonb
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3 AND version = $7`,
          [
            claim.tenantKey,
            claim.recipientKey,
            claim.id,
            next.version,
            now.epochMilliseconds,
            JSON.stringify(next),
            claim.expectedVersion,
          ],
        );
        return { resurfaced: true, item: fromInboxItemDto(next) };
      });
    },

    claimActionInvocation: async (input) => {
      return await runInTx(client, async (tx) => {
        const itemRows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.inbox}
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3
           FOR UPDATE`,
          [input.scope.tenantKey, input.scope.recipientKey, input.notificationId],
        );
        if (!itemRows[0]) return { status: 'not_found' };
        const itemDto = parseDto<PersistedInboxItemDto>(itemRows[0].dto);
        if (itemDto.contractVersion !== input.expectedContractVersion) {
          return { status: 'unavailable' };
        }
        if (!itemDto.actions?.some((a) => a.id === input.actionId)) {
          return { status: 'unavailable' };
        }

        const claimRows = await tx.query<{
          readonly request_fingerprint: string;
          readonly state: 'pending' | 'completed' | 'failed';
          readonly summary: string | null;
          readonly lease_expires_at_ms: unknown;
        }>(
          `SELECT request_fingerprint, state, summary, lease_expires_at_ms
           FROM ${tables.actionClaims}
           WHERE tenant_key = $1 AND recipient_key = $2 AND notification_id = $3
             AND action_id = $4 AND action_idempotency_key = $5
           FOR UPDATE`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
            input.actionIdempotencyKey,
          ],
        );

        const nowMs = input.now.epochMilliseconds;
        if (claimRows[0]) {
          const existing = claimRows[0];
          if (existing.request_fingerprint !== input.requestFingerprint) {
            return { status: 'conflict' };
          }
          if (existing.state === 'completed') {
            return {
              status: 'replay_completed',
              ...(existing.summary !== null ? { summary: existing.summary } : {}),
              item: fromInboxItemDto(itemDto),
            };
          }
          if (existing.state === 'pending') {
            const leaseExp = existing.lease_expires_at_ms !== null
              ? toNumber(existing.lease_expires_at_ms)
              : null;
            if (leaseExp === null || leaseExp > nowMs) {
              return { status: 'in_progress' };
            }
          }
        }

        const lockRows = await tx.query<{
          readonly lease_expires_at_ms: unknown;
          readonly settled: boolean;
        }>(
          `SELECT lease_expires_at_ms, settled
           FROM ${tables.actionLocks}
           WHERE tenant_key = $1 AND recipient_key = $2 AND notification_id = $3 AND action_id = $4
           FOR UPDATE`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
          ],
        );
        if (lockRows[0] && lockRows[0].settled !== true) {
          if (toNumber(lockRows[0].lease_expires_at_ms) > nowMs) {
            return { status: 'in_progress' };
          }
        }

        const nowIso = encodeInstant(input.now);
        const leaseExpiresAtMs = nowMs + 30_000;
        const claimToken = crypto.randomUUID();
        const nextItem: PersistedInboxItemDto = {
          ...itemDto,
          version: itemDto.version + 1,
          actions: itemDto.actions?.map((a) =>
            a.id === input.actionId ? { ...a, state: 'pending', updatedAtIso: nowIso } : a
          ),
          updatedAtIso: nowIso,
        };

        await tx.query(
          `UPDATE ${tables.inbox}
           SET version = $4, updated_at_ms = $5, dto = $6::jsonb
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            nextItem.version,
            nowMs,
            JSON.stringify(nextItem),
          ],
        );

        await tx.query(
          `INSERT INTO ${tables.actionClaims} (
            tenant_key, recipient_key, notification_id, action_id, action_idempotency_key,
            request_fingerprint, claim_token, state, summary, lease_expires_at_ms, updated_at_ms
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', NULL, $8, $9)
          ON CONFLICT (tenant_key, recipient_key, notification_id, action_id, action_idempotency_key)
          DO UPDATE SET
            claim_token = EXCLUDED.claim_token,
            state = 'pending',
            lease_expires_at_ms = EXCLUDED.lease_expires_at_ms,
            updated_at_ms = EXCLUDED.updated_at_ms`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
            input.actionIdempotencyKey,
            input.requestFingerprint,
            claimToken,
            leaseExpiresAtMs,
            nowMs,
          ],
        );

        await tx.query(
          `INSERT INTO ${tables.actionLocks} (
            tenant_key, recipient_key, notification_id, action_id,
            claim_token, action_idempotency_key, lease_expires_at_ms, settled
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)
          ON CONFLICT (tenant_key, recipient_key, notification_id, action_id)
          DO UPDATE SET
            claim_token = EXCLUDED.claim_token,
            action_idempotency_key = EXCLUDED.action_idempotency_key,
            lease_expires_at_ms = EXCLUDED.lease_expires_at_ms,
            settled = FALSE`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
            claimToken,
            input.actionIdempotencyKey,
            leaseExpiresAtMs,
          ],
        );

        return { status: 'claimed', item: fromInboxItemDto(nextItem), claimToken };
      });
    },

    settleActionInvocation: async (input) => {
      if (!input.claimToken) return undefined;
      return await runInTx(client, async (tx) => {
        const claimRows = await tx.query<{ readonly claim_token: string | null }>(
          `SELECT claim_token FROM ${tables.actionClaims}
           WHERE tenant_key = $1 AND recipient_key = $2 AND notification_id = $3
             AND action_id = $4 AND action_idempotency_key = $5
           FOR UPDATE`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
            input.actionIdempotencyKey,
          ],
        );
        if (!claimRows[0] || claimRows[0].claim_token !== input.claimToken) {
          return undefined;
        }
        const lockRows = await tx.query<{
          readonly claim_token: string;
          readonly settled: boolean;
        }>(
          `SELECT claim_token, settled FROM ${tables.actionLocks}
           WHERE tenant_key = $1 AND recipient_key = $2 AND notification_id = $3 AND action_id = $4
           FOR UPDATE`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
          ],
        );
        if (
          !lockRows[0] ||
          lockRows[0].claim_token !== input.claimToken ||
          lockRows[0].settled === true
        ) {
          return undefined;
        }

        const nowMs = input.now.epochMilliseconds;
        const nowIso = encodeInstant(input.now);

        await tx.query(
          `UPDATE ${tables.actionClaims}
           SET state = $6, summary = $7, lease_expires_at_ms = NULL, updated_at_ms = $8
           WHERE tenant_key = $1 AND recipient_key = $2 AND notification_id = $3
             AND action_id = $4 AND action_idempotency_key = $5`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
            input.actionIdempotencyKey,
            input.state,
            input.summary ?? null,
            nowMs,
          ],
        );

        await tx.query(
          `UPDATE ${tables.actionLocks}
           SET settled = TRUE, lease_expires_at_ms = $5
           WHERE tenant_key = $1 AND recipient_key = $2 AND notification_id = $3 AND action_id = $4`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            input.actionId,
            nowMs,
          ],
        );

        const itemRows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.inbox}
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3
           FOR UPDATE`,
          [input.scope.tenantKey, input.scope.recipientKey, input.notificationId],
        );
        if (!itemRows[0]) return undefined;

        const prev = parseDto<PersistedInboxItemDto>(itemRows[0].dto);
        const nextItem: PersistedInboxItemDto = {
          ...prev,
          version: prev.version + 1,
          actions: prev.actions?.map((a) =>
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
        await tx.query(
          `UPDATE ${tables.inbox}
           SET version = $4, updated_at_ms = $5, dto = $6::jsonb
           WHERE tenant_key = $1 AND recipient_key = $2 AND id = $3`,
          [
            input.scope.tenantKey,
            input.scope.recipientKey,
            input.notificationId,
            nextItem.version,
            nowMs,
            JSON.stringify(nextItem),
          ],
        );
        return fromInboxItemDto(nextItem);
      });
    },

    deleteByRetention: async (olderThan, limit) => {
      const cutoffMs = olderThan.epochMilliseconds;
      const inboxDeleted = await client.query<{ readonly id: string }>(
        `DELETE FROM ${tables.inbox}
         WHERE (tenant_key, recipient_key, id) IN (
           SELECT tenant_key, recipient_key, id FROM ${tables.inbox}
           WHERE created_at_ms < $1
           ORDER BY created_at_ms ASC
           LIMIT $2
         )
         RETURNING id`,
        [cutoffMs, limit],
      );
      await client.query(
        `DELETE FROM ${tables.actionClaims}
         WHERE (tenant_key, recipient_key, notification_id, action_id, action_idempotency_key) IN (
           SELECT tenant_key, recipient_key, notification_id, action_id, action_idempotency_key
           FROM ${tables.actionClaims}
           WHERE updated_at_ms < $1
           ORDER BY updated_at_ms ASC
           LIMIT $2
         )`,
        [cutoffMs, limit],
      );
      await client.query(
        `DELETE FROM ${tables.operations}
         WHERE (tenant_key, namespace, idempotency_hash) IN (
           SELECT tenant_key, namespace, idempotency_hash FROM ${tables.operations}
           WHERE status = 'completed' AND created_at_ms < $1
           ORDER BY created_at_ms ASC
           LIMIT $2
         )`,
        [cutoffMs, limit],
      );
      await client.query(
        `DELETE FROM ${tables.outboxIntents}
         WHERE delivery_id IN (
           SELECT delivery_id FROM ${tables.outboxIntents}
           WHERE status IN ('accepted', 'terminal', 'ambiguous') AND updated_at_ms < $1
           ORDER BY updated_at_ms ASC
           LIMIT $2
         )`,
        [cutoffMs, limit],
      );
      await client.query(
        `DELETE FROM ${tables.fanoutTasks}
         WHERE task_id IN (
           SELECT task_id FROM ${tables.fanoutTasks}
           WHERE status IN ('completed', 'expired') AND updated_at_ms < $1
           ORDER BY updated_at_ms ASC
           LIMIT $2
         )`,
        [cutoffMs, limit],
      );
      return inboxDeleted.length;
    },

    eraseRecipient: async (scope) => {
      return await runInTx(client, async (tx) => {
        const deleted = await tx.query<{ readonly id: string }>(
          `DELETE FROM ${tables.inbox}
           WHERE tenant_key = $1 AND recipient_key = $2
           RETURNING id`,
          [scope.tenantKey, scope.recipientKey],
        );
        await tx.query(
          `DELETE FROM ${tables.actionClaims}
           WHERE tenant_key = $1 AND recipient_key = $2`,
          [scope.tenantKey, scope.recipientKey],
        );
        await tx.query(
          `DELETE FROM ${tables.actionLocks}
           WHERE tenant_key = $1 AND recipient_key = $2`,
          [scope.tenantKey, scope.recipientKey],
        );
        return deleted.length;
      });
    },
  };

  const targets: NotificationTargetStorePort = {
    registerEndpointAndBinding: async (input) => {
      return await runInTx(client, async (tx) => {
        const epRows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.endpoints}
           WHERE tenant_key = $1 AND provider = $2 AND address_digest = $3
           FOR UPDATE`,
          [input.tenantKey, input.provider, input.addressDigest],
        );

        let endpoint: PushEndpointRecord;
        let generationChanged = false;
        if (epRows[0]) {
          const prev = fromEndpointDto(parseDto<PersistedEndpointDto>(epRows[0].dto));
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
          endpoint = {
            id: `ep_${crypto.randomUUID().replaceAll('-', '')}`,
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

        const ownerWhere = input.owner.type === 'principal'
          ? {
            sql: `b.tenant_key = $1 AND b.owner_type = 'principal' AND b.owner_principal_id = $2`,
            params: [input.tenantKey, input.owner.principalId] as NotificationsSqlParameter[],
          }
          : {
            sql:
              `b.tenant_key = $1 AND b.owner_type = 'capability' AND b.owner_capability_scope = $2 AND b.owner_grant_id = $3`,
            params: [
              input.tenantKey,
              input.owner.capabilityScope,
              input.owner.grantId,
            ] as NotificationsSqlParameter[],
          };

        const existingBindings = await tx.query<{
          readonly b_dto: unknown;
          readonly e_dto: unknown;
        }>(
          `SELECT b.dto AS b_dto, e.dto AS e_dto
           FROM ${tables.bindings} b
           INNER JOIN ${tables.endpoints} e
             ON e.tenant_key = b.tenant_key AND e.id = b.endpoint_id
           WHERE ${ownerWhere.sql} AND b.status = 'active'
           FOR UPDATE OF b`,
          ownerWhere.params,
        );

        const activeBindings: NotificationBindingRecord[] = [];
        let matchingDeviceBinding: NotificationBindingRecord | undefined;
        for (const row of existingBindings) {
          const bDto = parseDto<PersistedBindingDto>(row.b_dto);
          if (isBindingOwnerExpired(bDto.owner, input.now)) continue;
          const b = fromBindingDto(bDto);
          const ep = fromEndpointDto(parseDto<PersistedEndpointDto>(row.e_dto));
          if (
            ep.generation !== b.endpointGeneration ||
            (ep.status !== 'active' && ep.status !== 'probation')
          ) {
            continue;
          }
          activeBindings.push(b);
          if (b.deviceId === input.deviceId) {
            matchingDeviceBinding = b;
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

        const epDto = toEndpointDto(endpoint);
        await tx.query(
          `INSERT INTO ${tables.endpoints} (
            tenant_key, id, provider, address_digest, generation, credential_version,
            status, updated_at_ms, dto
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
          ON CONFLICT (tenant_key, id) DO UPDATE SET
            generation = EXCLUDED.generation,
            credential_version = EXCLUDED.credential_version,
            status = EXCLUDED.status,
            updated_at_ms = EXCLUDED.updated_at_ms,
            dto = EXCLUDED.dto`,
          [
            endpoint.tenantKey,
            endpoint.id,
            endpoint.provider,
            endpoint.addressDigest,
            endpoint.generation,
            endpoint.credentialVersion,
            endpoint.status,
            endpoint.updatedAt.epochMilliseconds,
            JSON.stringify(epDto),
          ],
        );

        if (generationChanged) {
          const staleRows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.bindings}
             WHERE tenant_key = $1 AND endpoint_id = $2
               AND status = 'active' AND endpoint_generation < $3
             FOR UPDATE`,
            [input.tenantKey, endpoint.id, endpoint.generation],
          );
          for (const row of staleRows) {
            const oldDto = parseDto<PersistedBindingDto>(row.dto);
            const invalidated: PersistedBindingDto = {
              ...oldDto,
              version: oldDto.version + 1,
              status: 'invalidated',
              updatedAtIso: encodeInstant(input.now),
            };
            await tx.query(
              `UPDATE ${tables.bindings}
               SET version = $3, status = 'invalidated', updated_at_ms = $4, dto = $5::jsonb
               WHERE tenant_key = $1 AND id = $2`,
              [
                input.tenantKey,
                oldDto.id,
                invalidated.version,
                input.now.epochMilliseconds,
                JSON.stringify(invalidated),
              ],
            );
          }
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

        const bDto = toBindingDto(binding);
        const cols = ownerColumns(binding.owner);
        await tx.query(
          `INSERT INTO ${tables.bindings} (
            tenant_key, id, version, endpoint_id, endpoint_generation,
            owner_type, owner_principal_id, owner_session_id,
            owner_capability_scope, owner_grant_id, device_id,
            status, updated_at_ms, dto
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8,
            $9, $10, $11,
            $12, $13, $14::jsonb
          )
          ON CONFLICT (tenant_key, id) DO UPDATE SET
            version = EXCLUDED.version,
            endpoint_id = EXCLUDED.endpoint_id,
            endpoint_generation = EXCLUDED.endpoint_generation,
            owner_type = EXCLUDED.owner_type,
            owner_principal_id = EXCLUDED.owner_principal_id,
            owner_session_id = EXCLUDED.owner_session_id,
            owner_capability_scope = EXCLUDED.owner_capability_scope,
            owner_grant_id = EXCLUDED.owner_grant_id,
            status = EXCLUDED.status,
            updated_at_ms = EXCLUDED.updated_at_ms,
            dto = EXCLUDED.dto`,
          [
            binding.tenantKey,
            binding.id,
            binding.version,
            binding.endpointId,
            binding.endpointGeneration,
            cols.ownerType,
            cols.principalId,
            cols.sessionId,
            cols.capabilityScope,
            cols.grantId,
            binding.deviceId,
            binding.status,
            binding.updatedAt.epochMilliseconds,
            JSON.stringify(bDto),
          ],
        );

        return { ok: true, endpoint, binding };
      });
    },

    getEndpointById: async (tenantKey, endpointId) => {
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.endpoints} WHERE tenant_key = $1 AND id = $2`,
        [tenantKey, endpointId],
      );
      return rows[0] ? fromEndpointDto(parseDto<PersistedEndpointDto>(rows[0].dto)) : undefined;
    },

    getBindingById: async (tenantKey, bindingId) => {
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.bindings} WHERE tenant_key = $1 AND id = $2`,
        [tenantKey, bindingId],
      );
      return rows[0] ? fromBindingDto(parseDto<PersistedBindingDto>(rows[0].dto)) : undefined;
    },

    listActiveBindingsForOwner: async (tenantKey, owner) => {
      const where = owner.type === 'principal'
        ? {
          sql: `b.tenant_key = $1 AND b.owner_type = 'principal' AND b.owner_principal_id = $2`,
          params: [tenantKey, owner.principalId] as NotificationsSqlParameter[],
        }
        : {
          sql:
            `b.tenant_key = $1 AND b.owner_type = 'capability' AND b.owner_capability_scope = $2 AND b.owner_grant_id = $3`,
          params: [tenantKey, owner.capabilityScope, owner.grantId] as NotificationsSqlParameter[],
        };
      const rows = await client.query<{
        readonly b_dto: unknown;
        readonly e_dto: unknown;
      }>(
        `SELECT b.dto AS b_dto, e.dto AS e_dto
         FROM ${tables.bindings} b
         INNER JOIN ${tables.endpoints} e
           ON e.tenant_key = b.tenant_key AND e.id = b.endpoint_id
         WHERE ${where.sql}
           AND b.status = 'active'
           AND e.generation = b.endpoint_generation
           AND e.status IN ('active', 'probation')
         ORDER BY b.updated_at_ms DESC, b.id ASC`,
        where.params,
      );
      const out: ActiveBindingWithEndpoint[] = [];
      for (const row of rows) {
        out.push({
          binding: fromBindingDto(parseDto<PersistedBindingDto>(row.b_dto)),
          endpoint: fromEndpointDto(parseDto<PersistedEndpointDto>(row.e_dto)),
        });
      }
      return out;
    },

    refreshSessionBinding: async (tenantKey, bindingId, newSessionExpiresAt, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.bindings}
           WHERE tenant_key = $1 AND id = $2 AND status = 'active'
           FOR UPDATE`,
          [tenantKey, bindingId],
        );
        if (!rows[0]) return undefined;
        const prev = parseDto<PersistedBindingDto>(rows[0].dto);
        if (prev.owner.type !== 'principal') return undefined;
        const next: PersistedBindingDto = {
          ...prev,
          version: prev.version + 1,
          owner: {
            ...prev.owner,
            sessionExpiresAtIso: encodeInstant(newSessionExpiresAt),
          },
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.bindings}
           SET version = $3, updated_at_ms = $4, dto = $5::jsonb
           WHERE tenant_key = $1 AND id = $2`,
          [tenantKey, bindingId, next.version, now.epochMilliseconds, JSON.stringify(next)],
        );
        return fromBindingDto(next);
      });
    },

    revokeBinding: async (tenantKey, bindingId, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.bindings}
           WHERE tenant_key = $1 AND id = $2
           FOR UPDATE`,
          [tenantKey, bindingId],
        );
        if (!rows[0]) {
          return { revoked: false, shouldUnsubscribeBrowser: false };
        }
        const prev = parseDto<PersistedBindingDto>(rows[0].dto);
        if (prev.status === 'revoked') {
          const remaining = await tx.query<{ readonly cnt: unknown }>(
            `SELECT COUNT(*) AS cnt FROM ${tables.bindings}
             WHERE tenant_key = $1 AND endpoint_id = $2
               AND endpoint_generation = $3 AND status = 'active'`,
            [tenantKey, prev.endpointId, prev.endpointGeneration],
          );
          return {
            revoked: false,
            shouldUnsubscribeBrowser: toNumber(remaining[0]?.cnt) === 0,
            binding: fromBindingDto(prev),
          };
        }
        const next: PersistedBindingDto = {
          ...prev,
          version: prev.version + 1,
          status: 'revoked',
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.bindings}
           SET version = $3, status = 'revoked', updated_at_ms = $4, dto = $5::jsonb
           WHERE tenant_key = $1 AND id = $2`,
          [tenantKey, bindingId, next.version, now.epochMilliseconds, JSON.stringify(next)],
        );
        const remaining = await tx.query<{ readonly cnt: unknown }>(
          `SELECT COUNT(*) AS cnt FROM ${tables.bindings}
           WHERE tenant_key = $1 AND endpoint_id = $2
             AND endpoint_generation = $3 AND status = 'active'`,
          [tenantKey, prev.endpointId, prev.endpointGeneration],
        );
        return {
          revoked: true,
          shouldUnsubscribeBrowser: toNumber(remaining[0]?.cnt) === 0,
          binding: fromBindingDto(next),
        };
      });
    },

    revokeBindingsBySession: async (tenantKey, sessionId, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.bindings}
           WHERE tenant_key = $1 AND owner_session_id = $2 AND status = 'active'
           FOR UPDATE`,
          [tenantKey, sessionId],
        );
        let count = 0;
        for (const row of rows) {
          const prev = parseDto<PersistedBindingDto>(row.dto);
          const next: PersistedBindingDto = {
            ...prev,
            version: prev.version + 1,
            status: 'revoked',
            updatedAtIso: encodeInstant(now),
          };
          await tx.query(
            `UPDATE ${tables.bindings}
             SET version = $3, status = 'revoked', updated_at_ms = $4, dto = $5::jsonb
             WHERE tenant_key = $1 AND id = $2`,
            [tenantKey, prev.id, next.version, now.epochMilliseconds, JSON.stringify(next)],
          );
          count++;
        }
        return count;
      });
    },

    applyEndpointOutcome: async ({ tenantKey, endpointId, expectedGeneration, event, now }) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.endpoints}
           WHERE tenant_key = $1 AND id = $2
           FOR UPDATE`,
          [tenantKey, endpointId],
        );
        if (!rows[0]) return { applied: false };
        const ep = fromEndpointDto(parseDto<PersistedEndpointDto>(rows[0].dto));
        if (ep.generation !== expectedGeneration) return { applied: false };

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
        await tx.query(
          `UPDATE ${tables.endpoints}
           SET status = $3, updated_at_ms = $4, dto = $5::jsonb
           WHERE tenant_key = $1 AND id = $2 AND generation = $6`,
          [
            tenantKey,
            endpointId,
            nextEp.status,
            now.epochMilliseconds,
            JSON.stringify(toEndpointDto(nextEp)),
            expectedGeneration,
          ],
        );

        if (transition.invalidateGenerationBindings) {
          const bRows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.bindings}
             WHERE tenant_key = $1 AND endpoint_id = $2
               AND endpoint_generation = $3 AND status = 'active'
             FOR UPDATE`,
            [tenantKey, endpointId, expectedGeneration],
          );
          for (const bRow of bRows) {
            const bDto = parseDto<PersistedBindingDto>(bRow.dto);
            const invalidated: PersistedBindingDto = {
              ...bDto,
              version: bDto.version + 1,
              status: 'invalidated',
              updatedAtIso: encodeInstant(now),
            };
            await tx.query(
              `UPDATE ${tables.bindings}
               SET version = $3, status = 'invalidated', updated_at_ms = $4, dto = $5::jsonb
               WHERE tenant_key = $1 AND id = $2`,
              [
                tenantKey,
                bDto.id,
                invalidated.version,
                now.epochMilliseconds,
                JSON.stringify(invalidated),
              ],
            );
          }
        }
        return { applied: true, endpoint: nextEp };
      });
    },

    restoreProbationEndpoints: async (
      tenantKey,
      provider,
      credentialVersion,
      now,
      _signal,
      relayOrigin,
    ) => {
      return await runInTx(client, async (tx) => {
        const params: NotificationsSqlParameter[] = [provider, credentialVersion];
        let tenantClause = '';
        if (tenantKey !== '*') {
          params.push(tenantKey);
          tenantClause = ` AND tenant_key = $3`;
        }
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.endpoints}
           WHERE provider = $1 AND credential_version = $2 AND status = 'probation'${tenantClause}
           FOR UPDATE`,
          params,
        );
        let restored = 0;
        for (const row of rows) {
          const dto = parseDto<PersistedEndpointDto>(row.dto);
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
          await tx.query(
            `UPDATE ${tables.endpoints}
             SET status = 'active', updated_at_ms = $3, dto = $4::jsonb
             WHERE tenant_key = $1 AND id = $2`,
            [dto.tenantKey, dto.id, now.epochMilliseconds, JSON.stringify(next)],
          );
          restored++;
        }
        return restored;
      });
    },

    countActiveEndpointsForCredential: async (provider, credentialVersion, _signal, tenantKey) => {
      const params: NotificationsSqlParameter[] = [provider, credentialVersion];
      let tenantClause = '';
      if (tenantKey !== undefined) {
        params.push(tenantKey);
        tenantClause = ` AND tenant_key = $3`;
      }
      const rows = await client.query<{ readonly cnt: unknown }>(
        `SELECT COUNT(*) AS cnt FROM ${tables.endpoints}
         WHERE provider = $1 AND credential_version = $2
           AND status IN ('active', 'probation')${tenantClause}`,
        params,
      );
      return rows[0] ? toNumber(rows[0].cnt) : 0;
    },

    eraseOwner: async (tenantKey, owner) => {
      return await runInTx(client, async (tx) => {
        const where = owner.type === 'principal'
          ? {
            sql: `tenant_key = $1 AND owner_type = 'principal' AND owner_principal_id = $2`,
            params: [tenantKey, owner.principalId] as NotificationsSqlParameter[],
          }
          : {
            sql:
              `tenant_key = $1 AND owner_type = 'capability' AND owner_capability_scope = $2 AND owner_grant_id = $3`,
            params: [
              tenantKey,
              owner.capabilityScope,
              owner.grantId,
            ] as NotificationsSqlParameter[],
          };
        const deleted = await tx.query<{ readonly endpoint_id: string }>(
          `DELETE FROM ${tables.bindings}
           WHERE ${where.sql}
           RETURNING endpoint_id`,
          where.params,
        );
        const touched = new Set(deleted.map((r) => r.endpoint_id));
        for (const epId of touched) {
          const remaining = await tx.query<{ readonly cnt: unknown }>(
            `SELECT COUNT(*) AS cnt FROM ${tables.bindings}
             WHERE tenant_key = $1 AND endpoint_id = $2`,
            [tenantKey, epId],
          );
          if (toNumber(remaining[0]?.cnt) === 0) {
            await tx.query(
              `DELETE FROM ${tables.endpoints} WHERE tenant_key = $1 AND id = $2`,
              [tenantKey, epId],
            );
          }
        }
        return deleted.length;
      });
    },
  };

  const topics: NotificationTopicStorePort = {
    upsertTopic: async (topic, now) => {
      await client.query(
        `INSERT INTO ${tables.topics} (tenant_key, topic_key, label, updated_at_ms)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_key, topic_key) DO UPDATE SET
           label = EXCLUDED.label,
           updated_at_ms = EXCLUDED.updated_at_ms`,
        [topic.tenantKey, topic.topicKey, topic.label ?? null, now.epochMilliseconds],
      );
    },

    deleteTopic: async (tenantKey, topicKey) => {
      await runInTx(client, async (tx) => {
        await tx.query(
          `DELETE FROM ${tables.topicSubscribers} WHERE tenant_key = $1 AND topic_key = $2`,
          [tenantKey, topicKey],
        );
        await tx.query(
          `DELETE FROM ${tables.topics} WHERE tenant_key = $1 AND topic_key = $2`,
          [tenantKey, topicKey],
        );
      });
    },

    subscribe: async (tenantKey, topicKey, subscriber, now) => {
      await client.query(
        `INSERT INTO ${tables.topicSubscribers} (tenant_key, topic_key, principal_id, subscribed_at_ms)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_key, topic_key, principal_id) DO UPDATE SET
           subscribed_at_ms = EXCLUDED.subscribed_at_ms`,
        [tenantKey, topicKey, subscriber.principalId, now.epochMilliseconds],
      );
    },

    unsubscribe: async (tenantKey, topicKey, subscriber) => {
      await client.query(
        `DELETE FROM ${tables.topicSubscribers}
         WHERE tenant_key = $1 AND topic_key = $2 AND principal_id = $3`,
        [tenantKey, topicKey, subscriber.principalId],
      );
    },

    listSubscribers: async (tenantKey, topicKey, cursor, limit) => {
      const params: NotificationsSqlParameter[] = [tenantKey, topicKey];
      let cursorClause = '';
      if (cursor) {
        params.push(cursor);
        cursorClause = ` AND principal_id > $3`;
      }
      params.push(limit + 1);
      const limitParam = `$${params.length}`;
      const rows = await client.query<{ readonly principal_id: string }>(
        `SELECT principal_id FROM ${tables.topicSubscribers}
         WHERE tenant_key = $1 AND topic_key = $2${cursorClause}
         ORDER BY principal_id ASC
         LIMIT ${limitParam}`,
        params,
      );
      const hasMore = rows.length > limit;
      const subscribers: TopicSubscriberRef[] = rows
        .slice(0, limit)
        .map((r) => ({ type: 'principal', principalId: r.principal_id }));
      const last = subscribers[subscribers.length - 1];
      return { subscribers, nextCursor: hasMore && last ? last.principalId : null };
    },

    eraseSubscriber: async (tenantKey, subscriber) => {
      const deleted = await client.query<{ readonly topic_key: string }>(
        `DELETE FROM ${tables.topicSubscribers}
         WHERE tenant_key = $1 AND principal_id = $2
         RETURNING topic_key`,
        [tenantKey, subscriber.principalId],
      );
      return deleted.length;
    },
  };

  const preferences: NotificationPreferenceStorePort = {
    getPreferences: async (scope) => {
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.preferences}
         WHERE tenant_key = $1 AND recipient_key = $2`,
        [scope.tenantKey, scope.recipientKey],
      );
      return rows[0]
        ? fromPreferencesDto(parseDto<PersistedPreferencesDto>(rows[0].dto))
        : undefined;
    },

    updatePreferences: async (scope, patch, expectedVersion, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.preferences}
           WHERE tenant_key = $1 AND recipient_key = $2
           FOR UPDATE`,
          [scope.tenantKey, scope.recipientKey],
        );
        const current: InboxPreferencesDocument = rows[0]
          ? fromPreferencesDto(parseDto<PersistedPreferencesDto>(rows[0].dto))
          : {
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
        await tx.query(
          `INSERT INTO ${tables.preferences} (tenant_key, recipient_key, version, updated_at_ms, dto)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (tenant_key, recipient_key) DO UPDATE SET
             version = EXCLUDED.version,
             updated_at_ms = EXCLUDED.updated_at_ms,
             dto = EXCLUDED.dto`,
          [
            scope.tenantKey,
            scope.recipientKey,
            next.version,
            now.epochMilliseconds,
            JSON.stringify(toPreferencesDto(next)),
          ],
        );
        return { ok: true, document: next };
      });
    },

    eraseRecipient: async (scope) => {
      await client.query(
        `DELETE FROM ${tables.preferences} WHERE tenant_key = $1 AND recipient_key = $2`,
        [scope.tenantKey, scope.recipientKey],
      );
    },
  };

  const outbox: NotificationOutboxStorePort = {
    enqueueIntents: async (intents) => {
      if (intents.length === 0) return;
      await runInTx(client, async (tx) => {
        for (const intent of intents) {
          await insertOutboxIntentRow(tx, tables, toIntentDto(intent), 'upsert');
        }
      });
    },

    claimDueIntents: async (now, limit, leaseDurationMs) => {
      return await runInTx(client, async (tx) => {
        const nowMs = now.epochMilliseconds;
        const leaseUntil = now.add({ milliseconds: leaseDurationMs });
        const leaseUntilMs = leaseUntil.epochMilliseconds;
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE (
             (status IN ('pending', 'deferred') AND next_attempt_at_ms <= $1)
             OR (status = 'leased' AND lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms <= $1)
           )
           ORDER BY next_attempt_at_ms ASC, delivery_id ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED`,
          [nowMs, limit],
        );
        const claimed: PersistedIntentDto[] = [];
        for (const row of rows) {
          const dto = parseDto<PersistedIntentDto>(row.dto);
          const next: PersistedIntentDto = {
            ...dto,
            status: 'leased',
            attemptVersion: dto.attemptVersion + 1,
            leaseToken: crypto.randomUUID(),
            leaseExpiresAtIso: encodeInstant(leaseUntil),
            updatedAtIso: encodeInstant(now),
          };
          await tx.query(
            `UPDATE ${tables.outboxIntents}
             SET status = 'leased', attempt_version = $2, lease_token = $3,
                 lease_expires_at_ms = $4, updated_at_ms = $5, dto = $6::jsonb
             WHERE delivery_id = $1`,
            [
              dto.deliveryId,
              next.attemptVersion,
              next.leaseToken!,
              leaseUntilMs,
              nowMs,
              JSON.stringify(next),
            ],
          );
          claimed.push(next);
        }
        return claimed.map(fromIntentDto);
      });
    },

    markIntentSending: async (deliveryId, leaseToken, expectedVersion, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE delivery_id = $1 AND status = 'leased'
             AND lease_token = $2 AND attempt_version = $3
           FOR UPDATE`,
          [deliveryId, leaseToken, expectedVersion],
        );
        if (!rows[0]) return { ok: false };
        const dto = parseDto<PersistedIntentDto>(rows[0].dto);
        // RFC 0021 §4.5.1: Enforce erasure fence atomically inside markIntentSending transaction
        if (dto.recipientKey) {
          const fenceRows = await tx.query<{ readonly erased_at_ms: unknown }>(
            `SELECT erased_at_ms FROM ${tables.erasureFences}
             WHERE tenant_key = $1 AND recipient_key = $2`,
            [dto.tenantKey, dto.recipientKey],
          );
          if (
            fenceRows[0] &&
            decodeInstant(dto.createdAtIso).epochMilliseconds <= toNumber(fenceRows[0].erased_at_ms)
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
        await tx.query(
          `UPDATE ${tables.outboxIntents}
           SET status = 'sending', attempt_version = $2, attempt_count = $3,
               updated_at_ms = $4, dto = $5::jsonb
           WHERE delivery_id = $1 AND attempt_version = $6`,
          [
            deliveryId,
            next.attemptVersion,
            next.attemptCount,
            now.epochMilliseconds,
            JSON.stringify(next),
            expectedVersion,
          ],
        );
        return { ok: true, intent: fromIntentDto(next) };
      });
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
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE delivery_id = $1 AND lease_token = $2 AND attempt_version = $3
           FOR UPDATE`,
          [deliveryId, leaseToken, expectedVersion],
        );
        if (!rows[0]) return { ok: false };
        const dto = parseDto<PersistedIntentDto>(rows[0].dto);
        const shouldScrub = scrubPayload ??
          (nextStatus === 'accepted' || nextStatus === 'terminal');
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
        const nextAttemptMs = nextAttemptAt
          ? nextAttemptAt.epochMilliseconds
          : decodeInstant(dto.nextAttemptAtIso).epochMilliseconds;
        await tx.query(
          `UPDATE ${tables.outboxIntents}
           SET status = $2, attempt_version = $3, retry_budget_used = $4,
               lease_token = NULL, lease_expires_at_ms = NULL,
               next_attempt_at_ms = $5, updated_at_ms = $6, dto = $7::jsonb
           WHERE delivery_id = $1 AND attempt_version = $8`,
          [
            deliveryId,
            nextStatus,
            next.attemptVersion,
            nextBudget,
            nextAttemptMs,
            now.epochMilliseconds,
            JSON.stringify(next),
            expectedVersion,
          ],
        );
        return { ok: true };
      });
    },

    settleWalletHold: async ({
      deliveryId,
      leaseToken,
      expectedVersion,
      holdUntil,
      outcome,
      now,
    }) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE delivery_id = $1 AND lease_token = $2 AND attempt_version = $3
           FOR UPDATE`,
          [deliveryId, leaseToken, expectedVersion],
        );
        if (!rows[0]) return { ok: false };
        const dto = parseDto<PersistedIntentDto>(rows[0].dto);
        const reasonCode = 'reasonCode' in outcome && outcome.reasonCode
          ? outcome.reasonCode
          : 'reason' in outcome
          ? outcome.reason
          : 'wallet_exhausted';
        const next: PersistedIntentDto = {
          ...dto,
          status: 'deferred',
          attemptVersion: dto.attemptVersion + 1,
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
        await tx.query(
          `UPDATE ${tables.outboxIntents}
           SET status = 'deferred', attempt_version = $2, lease_token = NULL,
               lease_expires_at_ms = NULL, next_attempt_at_ms = $3,
               updated_at_ms = $4, dto = $5::jsonb
           WHERE delivery_id = $1 AND attempt_version = $6`,
          [
            deliveryId,
            next.attemptVersion,
            holdUntil.epochMilliseconds,
            now.epochMilliseconds,
            JSON.stringify(next),
            expectedVersion,
          ],
        );
        return { ok: true };
      });
    },

    reapAbandonedSendingIntents: async (now, limit) => {
      return await runInTx(client, async (tx) => {
        const nowMs = now.epochMilliseconds;
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE status = 'sending' AND lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms <= $1
           ORDER BY lease_expires_at_ms ASC, delivery_id ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED`,
          [nowMs, limit],
        );
        const reaped: PersistedIntentDto[] = [];
        for (const row of rows) {
          const dto = parseDto<PersistedIntentDto>(row.dto);
          const next: PersistedIntentDto = {
            ...dto,
            status: 'ambiguous',
            attemptVersion: dto.attemptVersion + 1,
            leaseToken: undefined,
            leaseExpiresAtIso: undefined,
            lastOutcomeStatus: 'ambiguous_outcome',
            updatedAtIso: encodeInstant(now),
          };
          await tx.query(
            `UPDATE ${tables.outboxIntents}
             SET status = 'ambiguous', attempt_version = $2, lease_token = NULL,
                 lease_expires_at_ms = NULL, updated_at_ms = $3, dto = $4::jsonb
             WHERE delivery_id = $1`,
            [dto.deliveryId, next.attemptVersion, nowMs, JSON.stringify(next)],
          );
          reaped.push(next);
        }
        return reaped.map(fromIntentDto);
      });
    },

    enqueueFanoutTask: async (task) => {
      await insertFanoutRow(client, tables, toFanoutDto(task), 'upsert');
    },

    listPendingFanoutTasks: async (limit) => {
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.fanoutTasks}
         WHERE status = 'pending'
         ORDER BY updated_at_ms ASC, task_id ASC
         LIMIT $1`,
        [limit],
      );
      return rows.map((r) => fromFanoutDto(parseDto<PersistedFanoutDto>(r.dto)));
    },

    claimPendingFanoutTasks: async (now, limit, leaseDurationMs) => {
      return await runInTx(client, async (tx) => {
        const nowMs = now.epochMilliseconds;
        const leaseUntil = now.add({ milliseconds: leaseDurationMs });
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.fanoutTasks}
           WHERE status = 'pending'
             AND (lease_expires_at_ms IS NULL OR lease_expires_at_ms <= $1)
           ORDER BY updated_at_ms ASC, task_id ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED`,
          [nowMs, limit],
        );
        const claimed: FanoutTaskRecord[] = [];
        for (const row of rows) {
          const dto = parseDto<PersistedFanoutDto>(row.dto);
          const next: PersistedFanoutDto = {
            ...dto,
            version: (dto.version ?? 1) + 1,
            leaseToken: crypto.randomUUID(),
            leaseExpiresAtIso: encodeInstant(leaseUntil),
            updatedAtIso: encodeInstant(now),
          };
          await tx.query(
            `UPDATE ${tables.fanoutTasks}
             SET version = $2, lease_token = $3, lease_expires_at_ms = $4,
                 updated_at_ms = $5, dto = $6::jsonb
             WHERE task_id = $1`,
            [
              dto.taskId,
              next.version!,
              next.leaseToken!,
              leaseUntil.epochMilliseconds,
              nowMs,
              JSON.stringify(next),
            ],
          );
          claimed.push(fromFanoutDto(next));
        }
        return claimed;
      });
    },

    advanceFanoutTask: async (taskId, nextCursor, completed, now, _signal, options) => {
      await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.fanoutTasks} WHERE task_id = $1 FOR UPDATE`,
          [taskId],
        );
        if (!rows[0]) return;
        const dto = parseDto<PersistedFanoutDto>(rows[0].dto);
        if (options?.leaseToken !== undefined && dto.leaseToken !== options.leaseToken) return;
        if (
          options?.expectedVersion !== undefined &&
          (dto.version ?? 1) !== options.expectedVersion
        ) {
          return;
        }
        const nextStatus: PersistedFanoutDto['status'] = options?.terminalStatus ??
          (completed ? 'completed' : 'pending');
        const next: PersistedFanoutDto = {
          ...dto,
          cursor: nextCursor,
          status: nextStatus,
          version: (dto.version ?? 1) + 1,
          leaseToken: undefined,
          leaseExpiresAtIso: undefined,
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.fanoutTasks}
           SET status = $2, version = $3, lease_token = NULL, lease_expires_at_ms = NULL,
               updated_at_ms = $4, dto = $5::jsonb
           WHERE task_id = $1`,
          [taskId, nextStatus, next.version!, now.epochMilliseconds, JSON.stringify(next)],
        );
      });
    },

    recordErasureFence: async (tenantKey, recipientKey, erasedAt) => {
      await client.query(
        `INSERT INTO ${tables.erasureFences} (tenant_key, recipient_key, erased_at_ms)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_key, recipient_key) DO UPDATE SET
           erased_at_ms = GREATEST(${tables.erasureFences}.erased_at_ms, EXCLUDED.erased_at_ms)`,
        [tenantKey, recipientKey, erasedAt.epochMilliseconds],
      );
    },

    getErasureFence: async (tenantKey, recipientKey) => {
      const rows = await client.query<{ readonly erased_at_ms: unknown }>(
        `SELECT erased_at_ms FROM ${tables.erasureFences}
         WHERE tenant_key = $1 AND recipient_key = $2`,
        [tenantKey, recipientKey],
      );
      return rows[0]
        ? Temporal.Instant.fromEpochMilliseconds(toNumber(rows[0].erased_at_ms))
        : undefined;
    },

    cancelPendingForOwner: async (tenantKey, bindingIds) => {
      if (bindingIds.length === 0) return 0;
      return await runInTx(client, async (tx) => {
        let cancelled = 0;
        for (const bindingId of bindingIds) {
          const rows = await tx.query<{ readonly dto: unknown }>(
            `SELECT dto FROM ${tables.outboxIntents}
             WHERE tenant_key = $1 AND binding_id = $2 AND status IN ('pending', 'deferred')
             FOR UPDATE`,
            [tenantKey, bindingId],
          );
          for (const row of rows) {
            const dto = parseDto<PersistedIntentDto>(row.dto);
            const next: PersistedIntentDto = {
              ...dto,
              status: 'terminal',
              attemptVersion: dto.attemptVersion + 1,
              lastOutcomeStatus: 'suppressed',
            };
            await tx.query(
              `UPDATE ${tables.outboxIntents}
               SET status = 'terminal', attempt_version = $2, dto = $3::jsonb
               WHERE delivery_id = $1`,
              [dto.deliveryId, next.attemptVersion, JSON.stringify(next)],
            );
            cancelled++;
          }
        }
        return cancelled;
      });
    },

    cancelPendingForNotification: async (tenantKey, notificationId, _signal, options) => {
      const channelFilter = options?.channels ? new Set(options.channels) : undefined;
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE tenant_key = $1 AND notification_id = $2 AND status IN ('pending', 'deferred')
           FOR UPDATE`,
          [tenantKey, notificationId],
        );
        let cancelled = 0;
        for (const row of rows) {
          const dto = parseDto<PersistedIntentDto>(row.dto);
          if (channelFilter && !channelFilter.has(dto.channel ?? 'push')) continue;
          const next: PersistedIntentDto = {
            ...dto,
            status: 'terminal',
            attemptVersion: dto.attemptVersion + 1,
            lastOutcomeStatus: 'suppressed',
            lastOutcomeReasonCode: 'cancelled',
            channelPayload: undefined,
          };
          await tx.query(
            `UPDATE ${tables.outboxIntents}
             SET status = 'terminal', attempt_version = $2, dto = $3::jsonb
             WHERE delivery_id = $1`,
            [dto.deliveryId, next.attemptVersion, JSON.stringify(next)],
          );
          cancelled++;
        }
        return cancelled;
      });
    },

    cancelAndScrubForRecipient: async (tenantKey, recipientKey, now) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE tenant_key = $1 AND recipient_key = $2
             AND status IN ('pending', 'deferred', 'ambiguous')
           FOR UPDATE`,
          [tenantKey, recipientKey],
        );
        let cancelled = 0;
        for (const row of rows) {
          const dto = parseDto<PersistedIntentDto>(row.dto);
          const isPendingOrDeferred = dto.status === 'pending' || dto.status === 'deferred';
          const nextStatus = isPendingOrDeferred ? 'terminal' : dto.status;
          const next: PersistedIntentDto = {
            ...dto,
            status: nextStatus,
            attemptVersion: dto.attemptVersion + 1,
            channelPayload: undefined,
            recipientOwner: undefined,
            ...(isPendingOrDeferred
              ? { lastOutcomeStatus: 'suppressed', lastOutcomeReasonCode: 'cancelled' }
              : {}),
            updatedAtIso: encodeInstant(now),
          };
          await tx.query(
            `UPDATE ${tables.outboxIntents}
             SET status = $2, attempt_version = $3, updated_at_ms = $4, dto = $5::jsonb
             WHERE delivery_id = $1`,
            [
              dto.deliveryId,
              nextStatus,
              next.attemptVersion,
              now.epochMilliseconds,
              JSON.stringify(next),
            ],
          );
          if (isPendingOrDeferred) cancelled += 1;
        }
        return cancelled;
      });
    },

    listQuarantinedIntents: async ({ tenantKey, channel, limit }) => {
      const rows = channel
        ? await client.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE tenant_key = $1 AND status = 'ambiguous' AND channel = $2
           ORDER BY updated_at_ms DESC
           LIMIT $3`,
          [tenantKey, channel, limit],
        )
        : await client.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE tenant_key = $1 AND status = 'ambiguous'
           ORDER BY updated_at_ms DESC
           LIMIT $2`,
          [tenantKey, limit],
        );
      return rows.map((r): QuarantinedIntentSummary => {
        const dto = parseDto<PersistedIntentDto>(r.dto);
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
      });
    },

    releaseQuarantinedIntent: async ({ tenantKey, deliveryId, now, forceFreshAttempt }) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE delivery_id = $1 AND tenant_key = $2 AND status = 'ambiguous'
           FOR UPDATE`,
          [deliveryId, tenantKey],
        );
        if (!rows[0]) return { released: false };
        const dto = parseDto<PersistedIntentDto>(rows[0].dto);
        const next: PersistedIntentDto = {
          ...dto,
          status: 'pending',
          attemptVersion: dto.attemptVersion + 1,
          nextAttemptAtIso: encodeInstant(now),
          ...(forceFreshAttempt
            ? {
              recovery: undefined,
              idempotencyKey: `${dto.idempotencyKey}:r${dto.attemptCount + 1}`,
            }
            : {}),
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.outboxIntents}
           SET status = 'pending', attempt_version = $2, next_attempt_at_ms = $3,
               updated_at_ms = $4, dto = $5::jsonb
           WHERE delivery_id = $1`,
          [
            deliveryId,
            next.attemptVersion,
            now.epochMilliseconds,
            now.epochMilliseconds,
            JSON.stringify(next),
          ],
        );
        const rec = fromIntentDto(next);
        return {
          released: true,
          summary: {
            deliveryId: rec.deliveryId,
            notificationId: rec.notificationId,
            tenantKey: rec.tenantKey,
            channel: rec.channel ?? 'push',
            provider: rec.provider,
            auditRecipientDigest: rec.auditRecipientDigest ??
              (rec.recipientKey ? rec.recipientKey.slice(0, 16) : ''),
            attemptCount: rec.attemptCount,
            ...(next.lastOutcomeReasonCode ? { reasonCode: next.lastOutcomeReasonCode } : {}),
            ...(rec.recovery ? { recovery: rec.recovery } : {}),
            expiresAt: rec.expiresAt,
            updatedAt: rec.updatedAt,
          },
        };
      });
    },

    abandonQuarantinedIntent: async ({ tenantKey, deliveryId, reason, now }) => {
      return await runInTx(client, async (tx) => {
        const rows = await tx.query<{ readonly dto: unknown }>(
          `SELECT dto FROM ${tables.outboxIntents}
           WHERE delivery_id = $1 AND tenant_key = $2 AND status = 'ambiguous'
           FOR UPDATE`,
          [deliveryId, tenantKey],
        );
        if (!rows[0]) return { abandoned: false };
        const dto = parseDto<PersistedIntentDto>(rows[0].dto);
        const next: PersistedIntentDto = {
          ...dto,
          status: 'terminal',
          attemptVersion: dto.attemptVersion + 1,
          channelPayload: undefined,
          lastOutcomeStatus: 'suppressed',
          lastOutcomeReasonCode: reason ?? 'operator_abandoned',
          updatedAtIso: encodeInstant(now),
        };
        await tx.query(
          `UPDATE ${tables.outboxIntents}
           SET status = 'terminal', attempt_version = $2, updated_at_ms = $3, dto = $4::jsonb
           WHERE delivery_id = $1`,
          [deliveryId, next.attemptVersion, now.epochMilliseconds, JSON.stringify(next)],
        );
        const rec = fromIntentDto(next);
        return {
          abandoned: true,
          summary: {
            deliveryId: rec.deliveryId,
            notificationId: rec.notificationId,
            tenantKey: rec.tenantKey,
            channel: rec.channel ?? 'push',
            provider: rec.provider,
            auditRecipientDigest: rec.auditRecipientDigest ??
              (rec.recipientKey ? rec.recipientKey.slice(0, 16) : ''),
            attemptCount: rec.attemptCount,
            reasonCode: next.lastOutcomeReasonCode,
            ...(rec.recovery ? { recovery: rec.recovery } : {}),
            expiresAt: rec.expiresAt,
            updatedAt: rec.updatedAt,
          },
        };
      });
    },
  };

  const ledger: NotificationLedgerStorePort = {
    appendAttempt: async (entry) => {
      const dto = toLedgerDto(entry);
      await client.query(
        `INSERT INTO ${tables.ledger} (
          id, tenant_key, notification_id, channel, provider, outcome_status, recorded_at_ms, dto
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
        ON CONFLICT (id) DO NOTHING`,
        [
          entry.id,
          entry.tenantKey,
          entry.notificationId,
          entry.channel,
          entry.provider ?? null,
          entry.outcomeStatus,
          entry.recordedAt.epochMilliseconds,
          JSON.stringify(dto),
        ],
      );
    },

    listAttempts: async (filter) => {
      const conditions: string[] = [];
      const params: NotificationsSqlParameter[] = [];
      const addCond = (column: string, value: string) => {
        params.push(value);
        conditions.push(`${column} = $${params.length}`);
      };
      if (filter.tenantKey) addCond('tenant_key', filter.tenantKey);
      if (filter.notificationId) addCond('notification_id', filter.notificationId);
      if (filter.channel) addCond('channel', filter.channel);
      if (filter.provider) addCond('provider', filter.provider);
      if (filter.outcomeStatus) addCond('outcome_status', filter.outcomeStatus);

      if (filter.cursor) {
        const curRows = await client.query<{ readonly recorded_at_ms: unknown }>(
          `SELECT recorded_at_ms FROM ${tables.ledger} WHERE id = $1`,
          [filter.cursor],
        );
        if (curRows[0]) {
          const curMs = toNumber(curRows[0].recorded_at_ms);
          params.push(curMs, filter.cursor);
          const msParam = `$${params.length - 1}`;
          const idParam = `$${params.length}`;
          conditions.push(
            `(recorded_at_ms < ${msParam} OR (recorded_at_ms = ${msParam} AND id < ${idParam}))`,
          );
        }
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      params.push(filter.limit + 1);
      const limitParam = `$${params.length}`;
      const rows = await client.query<{ readonly dto: unknown }>(
        `SELECT dto FROM ${tables.ledger}
         ${whereSql}
         ORDER BY recorded_at_ms DESC, id DESC
         LIMIT ${limitParam}`,
        params,
      );
      const hasMore = rows.length > filter.limit;
      const entries: DeliveryLedgerEntry[] = rows
        .slice(0, filter.limit)
        .map((r) => fromLedgerDto(parseDto<PersistedLedgerDto>(r.dto)));
      const last = entries[entries.length - 1];
      return { entries, nextCursor: hasMore && last ? last.id : null };
    },

    deleteByRetention: async (olderThan, limit) => {
      const deleted = await client.query<{ readonly id: string }>(
        `DELETE FROM ${tables.ledger}
         WHERE id IN (
           SELECT id FROM ${tables.ledger}
           WHERE recorded_at_ms < $1
           ORDER BY recorded_at_ms ASC
           LIMIT $2
         )
         RETURNING id`,
        [olderThan.epochMilliseconds, limit],
      );
      return deleted.length;
    },
  };

  const unitOfWork: NotificationUnitOfWorkPort = {
    commitNotificationOperation: async (
      input: CommitNotificationOperationInput,
    ): Promise<CommitNotificationOperationResult> => {
      const idempotencyHash = await sha256Hex(`${input.namespace}:${input.idempotencyKey}`);
      const nowMs = input.now.epochMilliseconds;
      const recipientKey = input.recipientKey ?? input.inboxItem?.recipientKey;

      return await runInTx(client, async (tx) => {
        const inserted = await tx.query<{ readonly notification_id: string }>(
          `INSERT INTO ${tables.operations} (
            tenant_key, namespace, idempotency_hash, op_id, notification_id,
            request_fingerprint, status, created_at_ms
          ) VALUES ($1, $2, $3, $4, $5, $6, 'completed', $7)
          ON CONFLICT (tenant_key, namespace, idempotency_hash) DO NOTHING
          RETURNING notification_id`,
          [
            input.tenantKey,
            input.namespace,
            idempotencyHash,
            input.opId,
            input.notificationId,
            input.requestFingerprint,
            nowMs,
          ],
        );

        if (inserted.length === 0) {
          const existing = await tx.query<{
            readonly notification_id: string;
            readonly request_fingerprint: string;
          }>(
            `SELECT notification_id, request_fingerprint FROM ${tables.operations}
             WHERE tenant_key = $1 AND namespace = $2 AND idempotency_hash = $3`,
            [input.tenantKey, input.namespace, idempotencyHash],
          );
          const row = existing[0];
          if (row && row.request_fingerprint === input.requestFingerprint) {
            return { status: 'duplicate_replay', notificationId: row.notification_id };
          }
          return {
            status: 'idempotency_conflict',
            existingNotificationId: row?.notification_id ?? input.notificationId,
          };
        }

        let erasedFenced = false;
        if (recipientKey) {
          const fenceRows = await tx.query<{ readonly erased_at_ms: unknown }>(
            `SELECT erased_at_ms FROM ${tables.erasureFences}
             WHERE tenant_key = $1 AND recipient_key = $2`,
            [input.tenantKey, recipientKey],
          );
          if (fenceRows[0] && nowMs <= toNumber(fenceRows[0].erased_at_ms)) {
            erasedFenced = true;
          }
        }

        if (!erasedFenced) {
          if (input.inboxItem) {
            await insertInboxRow(tx, tables, input.inboxItem, 'ignore');
          }
          if (input.deliveryIntents) {
            for (const intent of input.deliveryIntents) {
              await insertOutboxIntentRow(tx, tables, toIntentDto(intent), 'ignore');
            }
          }
          if (input.fanoutTask) {
            await insertFanoutRow(tx, tables, toFanoutDto(input.fanoutTask), 'ignore');
          }
        }

        return { status: 'committed', notificationId: input.notificationId };
      });
    },

    reconcilePendingOperations: () => {
      // PostgreSQL commits all operation effects in a single ACID transaction, so there are no
      // unconfirmed split-commit journal records requiring async reconciliation.
      return Promise.resolve({ reconciled: 0, failed: 0 });
    },

    lookupNotificationOperation: async (tenantKey, namespace, idempotencyKey) => {
      const idempotencyHash = await sha256Hex(`${namespace}:${idempotencyKey}`);
      const rows = await client.query<{
        readonly notification_id: string;
        readonly request_fingerprint: string;
        readonly status: 'journaled' | 'reconciling' | 'completed';
      }>(
        `SELECT notification_id, request_fingerprint, status FROM ${tables.operations}
         WHERE tenant_key = $1 AND namespace = $2 AND idempotency_hash = $3`,
        [tenantKey, namespace, idempotencyHash],
      );
      const row = rows[0];
      if (!row) return undefined;
      return {
        notificationId: row.notification_id,
        requestFingerprint: row.request_fingerprint,
        status: row.status,
      };
    },
  };

  const channelStores = createPostgresNotificationChannelStores(client, tables);

  const healthCheck = async (): Promise<{ readonly ok: boolean; readonly details?: string }> => {
    try {
      await client.query('SELECT 1 AS ok');
      return { ok: true };
    } catch (err) {
      return { ok: false, details: err instanceof Error ? err.message : String(err) };
    }
  };

  return {
    tables,
    inbox,
    targets,
    topics,
    preferences,
    outbox,
    ledger,
    unitOfWork,
    ...channelStores,
    healthCheck,
    withTransactionClient: (txClient) => createPostgresNotificationStores(txClient, options),
  };
}
