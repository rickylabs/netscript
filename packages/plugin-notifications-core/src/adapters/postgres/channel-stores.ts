/**
 * PostgreSQL-backed RFC 0021 Layer 2 channel stores: hierarchical suppressions, distributed
 * provider wallet/quota holds, tenant-bound provider message correlation, and webhook deduplication.
 *
 * @module
 */

import type {
  NotificationMessageCorrelationPort,
  NotificationMessageCorrelationRecord,
  NotificationProviderHoldPort,
  NotificationProviderHoldRecord,
  NotificationSuppressionRecord,
  NotificationSuppressionScope,
  NotificationSuppressionStorePort,
  WebhookEventDedupePort,
} from '../../ports/stores/channels.ts';
import type {
  NotificationsSqlClient,
  NotificationsSqlRow,
  PostgresNotificationTables,
} from './schema.ts';

function scopeKeySegment(scope: NotificationSuppressionScope): string {
  if (scope.level === 'all_channels') return 'all_channels';
  if (scope.level === 'channel') return `channel:${scope.channel}`;
  return `category:${scope.channel}:${scope.category}`;
}

function parseJsonValue<T>(raw: unknown): T {
  if (typeof raw === 'string') return JSON.parse(raw) as T;
  return raw as T;
}

function toEpochMs(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'bigint') return Number(raw);
  return Number.parseInt(String(raw ?? '0'), 10);
}

/** Create PostgreSQL-backed RFC 0021 Layer 2 channel stores. */
export function createPostgresNotificationChannelStores(
  sql: NotificationsSqlClient,
  t: PostgresNotificationTables,
): {
  readonly suppressions: NotificationSuppressionStorePort;
  readonly providerHolds: NotificationProviderHoldPort;
  readonly messageCorrelations: NotificationMessageCorrelationPort;
  readonly webhookDedupe: WebhookEventDedupePort;
} {
  const rowToSup = (row: NotificationsSqlRow): NotificationSuppressionRecord => ({
    tenantKey: String(row.tenant_key),
    channel: String(row.channel) as 'email' | 'sms',
    recipientDigest: String(row.recipient_digest),
    reason: String(row.reason) as NotificationSuppressionRecord['reason'],
    scope: parseJsonValue<NotificationSuppressionScope>(row.scope_json),
    ...(row.source_provider ? { sourceProvider: String(row.source_provider) } : {}),
    ...(row.source_event_id ? { sourceEventId: String(row.source_event_id) } : {}),
    createdAt: Temporal.Instant.fromEpochMilliseconds(toEpochMs(row.created_at_ms)),
  });

  const rowToHold = (row: NotificationsSqlRow): NotificationProviderHoldRecord => ({
    tenantKey: String(row.tenant_key),
    channel: String(row.channel) as 'email' | 'sms',
    provider: String(row.provider),
    routeIdentity: String(row.route_identity),
    reasonCode: String(row.reason_code) as 'wallet_exhausted' | 'quota_exhausted',
    holdUntil: Temporal.Instant.fromEpochMilliseconds(toEpochMs(row.hold_until_ms)),
    updatedAt: Temporal.Instant.fromEpochMilliseconds(toEpochMs(row.updated_at_ms)),
  });

  const suppressions: NotificationSuppressionStorePort = {
    isSuppressed: async ({ tenantKey, channel, recipientDigest, category }) => {
      const scopeKeys = [
        'all_channels',
        `channel:${channel}`,
        ...(category ? [`category:${channel}:${category}`] : []),
      ];
      const placeholders = scopeKeys.map((_, idx) => `$${idx + 4}`).join(', ');
      const rows = await sql.query(
        `SELECT tenant_key, channel, recipient_digest, reason, scope_json, source_provider, source_event_id, created_at_ms
         FROM ${t.suppressions}
         WHERE tenant_key = $1 AND channel = $2 AND recipient_digest = $3
           AND scope_key IN (${placeholders})
         ORDER BY created_at_ms DESC
         LIMIT 1`,
        [tenantKey, channel, recipientDigest, ...scopeKeys],
      );
      return rows[0] ? rowToSup(rows[0]) : undefined;
    },

    recordSuppression: async (record) => {
      await sql.query(
        `INSERT INTO ${t.suppressions}
          (tenant_key, channel, recipient_digest, scope_key, reason, scope_json, source_provider, source_event_id, created_at_ms)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
         ON CONFLICT (tenant_key, channel, recipient_digest, scope_key)
         DO UPDATE SET
           reason = EXCLUDED.reason,
           scope_json = EXCLUDED.scope_json,
           source_provider = EXCLUDED.source_provider,
           source_event_id = EXCLUDED.source_event_id,
           created_at_ms = EXCLUDED.created_at_ms`,
        [
          record.tenantKey,
          record.channel,
          record.recipientDigest,
          scopeKeySegment(record.scope),
          record.reason,
          JSON.stringify(record.scope),
          record.sourceProvider ?? null,
          record.sourceEventId ?? null,
          record.createdAt.epochMilliseconds,
        ],
      );
    },

    listSuppressions: async ({ tenantKey, channel, limit }) => {
      const rows = channel
        ? await sql.query(
          `SELECT tenant_key, channel, recipient_digest, reason, scope_json, source_provider, source_event_id, created_at_ms
           FROM ${t.suppressions}
           WHERE tenant_key = $1 AND channel = $2
           ORDER BY created_at_ms DESC
           LIMIT $3`,
          [tenantKey, channel, limit],
        )
        : await sql.query(
          `SELECT tenant_key, channel, recipient_digest, reason, scope_json, source_provider, source_event_id, created_at_ms
           FROM ${t.suppressions}
           WHERE tenant_key = $1
           ORDER BY created_at_ms DESC
           LIMIT $2`,
          [tenantKey, limit],
        );
      return { items: rows.map(rowToSup), nextCursor: null };
    },

    removeSuppression: async ({ tenantKey, channel, recipientDigest, scope }) => {
      const rows = scope
        ? await sql.query(
          `DELETE FROM ${t.suppressions}
           WHERE tenant_key = $1 AND channel = $2 AND recipient_digest = $3 AND scope_key = $4
           RETURNING scope_key`,
          [tenantKey, channel, recipientDigest, scopeKeySegment(scope)],
        )
        : await sql.query(
          `DELETE FROM ${t.suppressions}
           WHERE tenant_key = $1 AND channel = $2 AND recipient_digest = $3
           RETURNING scope_key`,
          [tenantKey, channel, recipientDigest],
        );
      return rows.length;
    },
  };

  const providerHolds: NotificationProviderHoldPort = {
    setHold: async (record) => {
      await sql.query(
        `INSERT INTO ${t.providerHolds}
          (tenant_key, channel, provider, route_identity, reason_code, hold_until_ms, updated_at_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_key, channel, provider, route_identity)
         DO UPDATE SET
           reason_code = EXCLUDED.reason_code,
           hold_until_ms = GREATEST(${t.providerHolds}.hold_until_ms, EXCLUDED.hold_until_ms),
           updated_at_ms = EXCLUDED.updated_at_ms`,
        [
          record.tenantKey,
          record.channel,
          record.provider,
          record.routeIdentity,
          record.reasonCode,
          record.holdUntil.epochMilliseconds,
          record.updatedAt.epochMilliseconds,
        ],
      );
    },

    checkHold: async ({ tenantKey, channel, provider, routeIdentity, now }) => {
      const rows = await sql.query(
        `SELECT tenant_key, channel, provider, route_identity, reason_code, hold_until_ms, updated_at_ms
         FROM ${t.providerHolds}
         WHERE tenant_key = $1 AND channel = $2 AND provider = $3 AND route_identity = $4
           AND hold_until_ms > $5`,
        [tenantKey, channel, provider, routeIdentity, now.epochMilliseconds],
      );
      return rows[0] ? rowToHold(rows[0]) : undefined;
    },

    listActiveHolds: async ({ tenantKey, channel, now }) => {
      const rows = channel
        ? await sql.query(
          `SELECT tenant_key, channel, provider, route_identity, reason_code, hold_until_ms, updated_at_ms
           FROM ${t.providerHolds}
           WHERE tenant_key = $1 AND channel = $2 AND hold_until_ms > $3
           ORDER BY hold_until_ms DESC`,
          [tenantKey, channel, now.epochMilliseconds],
        )
        : await sql.query(
          `SELECT tenant_key, channel, provider, route_identity, reason_code, hold_until_ms, updated_at_ms
           FROM ${t.providerHolds}
           WHERE tenant_key = $1 AND hold_until_ms > $2
           ORDER BY hold_until_ms DESC`,
          [tenantKey, now.epochMilliseconds],
        );
      return rows.map(rowToHold);
    },

    releaseHold: async ({ tenantKey, channel, provider, routeIdentity }) => {
      const rows = await sql.query(
        `DELETE FROM ${t.providerHolds}
         WHERE tenant_key = $1 AND channel = $2 AND provider = $3 AND route_identity = $4
         RETURNING route_identity`,
        [tenantKey, channel, provider, routeIdentity],
      );
      return rows.length > 0;
    },
  };

  const messageCorrelations: NotificationMessageCorrelationPort = {
    recordCorrelation: async (record) => {
      await sql.query(
        `INSERT INTO ${t.messageCorrelations}
          (provider, provider_account_id, provider_message_id, tenant_key, channel, notification_id, delivery_id, category, recipient_digest, created_at_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (provider, provider_account_id, provider_message_id) DO NOTHING`,
        [
          record.provider,
          record.providerAccountId,
          record.providerMessageId,
          record.tenantKey,
          record.channel,
          record.notificationId,
          record.deliveryId,
          record.category,
          record.recipientDigest,
          record.createdAt.epochMilliseconds,
        ],
      );
    },

    findByProviderMessageId: async ({ provider, providerAccountId, providerMessageId }) => {
      const rows = await sql.query(
        `SELECT provider, provider_account_id, provider_message_id, tenant_key, channel, notification_id, delivery_id, category, recipient_digest, created_at_ms
         FROM ${t.messageCorrelations}
         WHERE provider = $1 AND provider_account_id = $2 AND provider_message_id = $3`,
        [provider, providerAccountId, providerMessageId],
      );
      const r = rows[0];
      if (!r) return undefined;
      const rec: NotificationMessageCorrelationRecord = {
        provider: String(r.provider),
        providerAccountId: String(r.provider_account_id),
        providerMessageId: String(r.provider_message_id),
        tenantKey: String(r.tenant_key),
        channel: String(r.channel) as 'email' | 'sms',
        notificationId: String(r.notification_id),
        deliveryId: String(r.delivery_id),
        category: String(r.category),
        recipientDigest: String(r.recipient_digest),
        createdAt: Temporal.Instant.fromEpochMilliseconds(toEpochMs(r.created_at_ms)),
      };
      return rec;
    },
  };

  const webhookDedupe: WebhookEventDedupePort = {
    claimEvent: async ({ provider, providerAccountId, eventId, now, ttlSeconds }) => {
      const expiresAtMs = ttlSeconds ? now.epochMilliseconds + ttlSeconds * 1_000 : null;
      const rows = await sql.query(
        `INSERT INTO ${t.webhookDedupe}
          (provider, provider_account_id, event_id, claimed_at_ms, expires_at_ms)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (provider, provider_account_id, event_id) DO NOTHING
         RETURNING event_id`,
        [provider, providerAccountId, eventId, now.epochMilliseconds, expiresAtMs],
      );
      return rows.length > 0;
    },
  };

  return { suppressions, providerHolds, messageCorrelations, webhookDedupe };
}
