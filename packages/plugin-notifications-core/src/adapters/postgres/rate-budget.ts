/**
 * PostgreSQL-backed rolling-window {@linkcode NotificationRateBudgetPort} (`#2912`), enabling
 * PostgreSQL-only notifications hosts to run without Deno KV or Redis.
 *
 * @module
 */

import type { NotificationRateBudgetPort } from '../../ports/security/mod.ts';
import {
  type NotificationsSqlClient,
  type PostgresNotificationSchemaOptions,
  resolvePostgresNotificationTables,
} from './schema.ts';

/** Options constructing {@linkcode createPostgresNotificationRateBudget}. */
export interface PostgresNotificationRateBudgetOptions extends PostgresNotificationSchemaOptions {
  /** Maximum allowed dispatches per `(tenantKey, recipientKey, channel)` per window (default `60`). */
  readonly maxPerWindow?: number;
  /** Fixed window duration in seconds (default `60`). */
  readonly windowSeconds?: number;
}

/**
 * Create a PostgreSQL-backed {@linkcode NotificationRateBudgetPort} backed by the
 * `rate_limits` table created by {@linkcode buildNotificationsPostgresSchemaStatements} (`#2912`).
 */
export function createPostgresNotificationRateBudget(
  sql: NotificationsSqlClient,
  options: PostgresNotificationRateBudgetOptions = {},
): NotificationRateBudgetPort {
  const tables = resolvePostgresNotificationTables(options);
  const maxPerWindow = Math.max(1, Math.floor(options.maxPerWindow ?? 60));
  const windowSeconds = Math.max(1, Math.floor(options.windowSeconds ?? 60));
  const windowMs = windowSeconds * 1_000;

  return {
    checkAndConsume: async ({ tenantKey, recipientKey, channel, now }) => {
      const nowMs = now.epochMilliseconds;
      const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
      const rows = await sql.query<{ readonly count: number }>(
        `INSERT INTO ${tables.rateLimits}
          (tenant_key, recipient_key, channel, window_start_ms, count)
         VALUES ($1, $2, $3, $4, 1)
         ON CONFLICT (tenant_key, recipient_key, channel, window_start_ms)
         DO UPDATE SET count = ${tables.rateLimits}.count + 1
         RETURNING count`,
        [tenantKey, recipientKey, channel, windowStartMs],
      );
      const count = Number(rows[0]?.count ?? 1);
      if (count > maxPerWindow) {
        const remainingMs = Math.max(1_000, windowStartMs + windowMs - nowMs);
        return {
          allowed: false,
          retryAfter: Temporal.Duration.from({ seconds: Math.ceil(remainingMs / 1_000) }),
        };
      }
      return { allowed: true };
    },
  };
}
