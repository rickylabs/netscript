/**
 * Read-only DevTools data procedures (`kind: 'read'`) for `@netscript/plugin-notifications`.
 *
 * @module
 */

import type { DevToolsProcedureResult, NotificationsConsoleData } from '@netscript/devtools-core';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import type {
  NotificationCircuitBreakerPort,
} from '@netscript/plugin-notifications-core/ports/security';
import type { RegisteredPushProvider } from '@netscript/plugin-notifications-core/ports/providers';

/** Dependencies injected by the host runtime when invoking read-only DevTools procedures. */
export interface NotificationsDevToolsProcedureContext {
  /** Notification stores to query for redacted ledger entries. */
  readonly stores: NotificationStores;
  /** Registered push providers for health probing. */
  readonly providers: readonly RegisteredPushProvider[];
  /** Optional scoped circuit breaker for snapshot reading. */
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  /** Required host-derived tenant scope (never queries cross-tenant when absent). */
  readonly tenantKey: string;
}

/**
 * Read-only DevTools snapshot procedure (`notifications:console-snapshot`) returning bounded
 * redacted provider health, circuit-breaker snapshots, and recent delivery ledger entries
 * strictly scoped to the host-derived `ctx.tenantKey` (`S-M3`).
 */
export async function notificationsConsoleSnapshot(
  ctx: NotificationsDevToolsProcedureContext,
  signal?: AbortSignal,
): Promise<DevToolsProcedureResult<NotificationsConsoleData>> {
  const rawTenantKey = ctx.tenantKey;
  const hasControlOrWhitespace = typeof rawTenantKey === 'string' &&
    Array.from(rawTenantKey).some((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code <= 0x20 || code === 0x7f || /\s/.test(ch);
    });
  if (
    typeof rawTenantKey !== 'string' ||
    rawTenantKey.length === 0 ||
    rawTenantKey === '*' ||
    rawTenantKey !== rawTenantKey.trim() ||
    hasControlOrWhitespace
  ) {
    return {
      ok: false,
      error: {
        code: 'notifications_tenant_scope_required',
        message:
          'A concrete host-derived tenantKey (non-empty, non-wildcard, no padding or control characters) is required for notifications snapshot queries.',
      },
    };
  }
  const tenantKey = rawTenantKey;
  try {
    const providers = await Promise.all(
      ctx.providers.map(async (p) => {
        const health = p.health ? await p.health(signal) : { ok: true, provider: p.provider };
        // Item 15: Scope active endpoint counts strictly to the host-derived tenantKey
        const activeEndpoints = await ctx.stores.targets.countActiveEndpointsForCredential(
          p.provider,
          'v1',
          signal,
          tenantKey,
        );
        // S-M3: Never forward arbitrary provider-supplied detail strings into DevTools
        return {
          provider: p.provider,
          ok: health.ok,
          activeEndpoints,
          details: health.ok ? 'configured' : 'unhealthy',
        };
      }),
    );

    // Item 15: Breaker scopes are shared credential-level diagnostics; explicitly annotate scope
    // and only expose non-PII provider/credential/relayOrigin status metadata.
    const breakerSnapshots = ctx.circuitBreaker
      ? await ctx.circuitBreaker.listSnapshots(signal)
      : [];
    const circuits = breakerSnapshots.map((b) => ({
      provider: b.scope.provider,
      credentialId: `shared:${b.scope.credentialId}`,
      relayOrigin: b.scope.relayOrigin,
      state: b.state,
      failureCount: b.failureCount,
      ...(b.cooldownUntil ? { cooldownUntil: b.cooldownUntil.toString() } : {}),
    }));

    const ledgerPage = await ctx.stores.ledger.listAttempts(
      {
        tenantKey,
        limit: 50,
      },
      signal,
    );

    return {
      ok: true,
      value: {
        providers,
        circuits,
        deliveries: {
          rows: ledgerPage.entries.map((e) => ({
            deliveryId: e.deliveryId,
            notificationId: e.notificationId,
            channel: e.channel,
            ...(e.provider ? { provider: e.provider } : {}),
            ...(e.relayOrigin ? { relayOrigin: e.relayOrigin } : {}),
            outcomeStatus: e.outcomeStatus,
            ...(e.reasonCode ? { reasonCode: e.reasonCode } : {}),
            ...(e.httpStatus !== undefined ? { httpStatus: e.httpStatus } : {}),
            attemptNumber: e.attemptNumber,
            ...(e.traceId ? { traceId: e.traceId } : {}),
            recordedAt: e.recordedAt.toString(),
          })),
          limit: 50,
          truncated: ledgerPage.nextCursor !== null && ledgerPage.nextCursor !== undefined,
        },
      },
    };
  } catch {
    return {
      ok: false,
      error: {
        code: 'notifications_snapshot_unavailable',
        message: 'Unable to read notifications snapshot.',
      },
    };
  }
}
