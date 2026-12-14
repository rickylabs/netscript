/**
 * Host composition helpers for `plugins/notifications`:
 * - Default KV-backed rolling rate budget (`createKvNotificationRateBudget`)
 * - Built-in default notification gateway (`createDefaultNotificationsGateway`)
 * - Host auth resolution aligned with `@netscript/plugin-auth-core` session contract &
 *   `@netscript/service/auth` internal credentials (`resolveHostAuthFromEnv`)
 * - Fail-closed remote authority verifier (`resolveHostAuthorityVerifierFromEnv`)
 *
 * @module
 */

import type { KvStore } from '@netscript/kv';
import {
  defineNotificationContract,
  defineNotificationKind,
  type NotificationContract,
  type NotificationKindDef,
} from '@netscript/plugin-notifications-core/contract';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import type {
  NotificationRateBudgetPort,
  TargetAuthorityVerifierPort,
} from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import {
  createNotificationGateway,
  defineNotificationProjections,
  type InboxEventPublisherPort,
  type NotificationGateway,
} from '@netscript/plugin-notifications-core/server';
import {
  type AuthenticatorPort,
  createStaticCredentialAuthenticator,
  isInternalServicePrincipal,
  type Principal,
} from '@netscript/service/auth';
import { z } from 'zod';

const FAIL_CLOSED_AUTHENTICATOR: AuthenticatorPort = {
  authenticate: () => Promise.resolve({ ok: false, reason: 'authenticator_not_configured' }),
};

type GenericNotificationPayload = {
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
};

/** Built-in default contract used when a host installs `plugins/notifications` without a custom domain contract. */
export const DEFAULT_NOTIFICATIONS_CONTRACT: NotificationContract<
  {
    readonly general: {
      readonly label: string;
      readonly defaultChannels: readonly ('in_app' | 'push')[];
    };
  },
  readonly [NotificationKindDef<'notification.generic', 'general', GenericNotificationPayload>]
> = defineNotificationContract({
  version: 1,
  categories: {
    general: { label: 'General', defaultChannels: ['in_app', 'push'] as const },
  },
  kinds: [
    defineNotificationKind({
      kind: 'notification.generic' as const,
      category: 'general' as const,
      severity: 'info',
      payload: z.object({
        title: z.string().min(1),
        body: z.string().optional(),
        href: z.string().optional(),
      }),
    }),
  ],
});

const DEFAULT_NOTIFICATIONS_PROJECTIONS = defineNotificationProjections(
  DEFAULT_NOTIFICATIONS_CONTRACT,
  {
    'notification.generic': {
      inApp: (p: GenericNotificationPayload) => ({
        title: p.title,
        ...(p.body !== undefined ? { body: p.body } : {}),
        ...(p.href !== undefined ? { href: p.href } : {}),
      }),
      push: (p: GenericNotificationPayload) => ({
        mode: 'standard' as const,
        title: p.title,
        ...(p.body !== undefined ? { body: p.body } : {}),
      }),
    },
  },
);

/**
 * Create a default {@linkcode NotificationGateway} backed by the built-in
 * `notification.generic` contract so installed API `/dispatch` and processor `fanout.expand`
 * operate out of the box when no custom app contract is injected.
 */
export function createDefaultNotificationsGateway(options: {
  readonly stores: NotificationStores;
  readonly providers: readonly RegisteredPushProvider[];
  readonly clock: NotificationClockPort;
  readonly appOrigin: string;
  readonly rateBudget?: NotificationRateBudgetPort;
  readonly eventPublisher?: InboxEventPublisherPort;
}): NotificationGateway<typeof DEFAULT_NOTIFICATIONS_CONTRACT> {
  return createNotificationGateway({
    contract: DEFAULT_NOTIFICATIONS_CONTRACT,
    projections: DEFAULT_NOTIFICATIONS_PROJECTIONS,
    stores: options.stores,
    providers: options.providers,
    clock: options.clock,
    appOrigin: options.appOrigin,
    ...(options.rateBudget ? { rateBudget: options.rateBudget } : {}),
    ...(options.eventPublisher ? { eventPublisher: options.eventPublisher } : {}),
  });
}

/**
 * Create a KV-backed true sliding-window {@linkcode NotificationRateBudgetPort} enforced by default
 * on installed gateways, test-push, and capability-enrollment endpoints (`Item 8`).
 */
export function createKvNotificationRateBudget(
  kv: KvStore,
  options: {
    /** Maximum requests per recipient per sliding window (default `20`). */
    readonly maxPerWindow?: number;
    /** Sliding window duration in milliseconds (default `60_000` = 1 minute). */
    readonly windowMs?: number;
  } = {},
): NotificationRateBudgetPort {
  const maxPerWindow = Math.max(1, options.maxPerWindow ?? 20);
  const windowMs = Math.max(1_000, options.windowMs ?? 60_000);

  return {
    checkAndConsume: async ({ tenantKey, recipientKey, channel, now }) => {
      const nowMs = now.epochMilliseconds;
      const cutoffMs = nowMs - windowMs;
      const key = ['ns_notif_rl', tenantKey, recipientKey, channel];
      for (let attempt = 0; attempt < 8; attempt++) {
        const entry = await kv.get<{ readonly timestampsMs: readonly number[] }>(key);
        const active = (entry?.value.timestampsMs ?? []).filter((ts) => ts > cutoffMs);
        if (active.length >= maxPerWindow) {
          const oldestActiveMs = active[0] ?? nowMs;
          const retryMs = Math.max(1_000, oldestActiveMs + windowMs - nowMs);
          return {
            allowed: false,
            retryAfter: Temporal.Duration.from({ milliseconds: retryMs }),
          };
        }
        const nextTimestamps = [...active, nowMs];
        if (kv.atomic) {
          const res = await kv.atomic(
            [{ key, versionstamp: entry?.versionstamp ?? null }],
            [{ type: 'set', key, value: { timestampsMs: nextTimestamps } }],
          );
          if (res.ok) return { allowed: true };
        } else {
          await kv.set(key, { timestampsMs: nextTimestamps });
          return { allowed: true };
        }
      }
      return { allowed: false, retryAfter: Temporal.Duration.from({ seconds: 5 }) };
    },
  };
}

/** Resolved host authentication bundle pairing an authenticator with its internal-caller predicate. */
export interface ResolvedHostAuth {
  /** Authoritative request authenticator (fail-closed if unconfigured). */
  readonly authenticator: AuthenticatorPort;
  /** Internal-caller predicate recognizing both NetScript installation credentials & configured internal tokens. */
  readonly isInternalCaller: (principal: Principal) => boolean;
}

const INTERNAL_ENV_SUBJECT = 'service:notifications-internal';

/**
 * Resolve host authentication from environment variables:
 * - `NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN`: static internal service bearer recognized by
 *   `isInternalCaller` so internal `/dispatch` and `/topics/*` succeed without `403`.
 * - `NETSCRIPT_AUTH_SERVICE_URL` / `services__auth-api__http__0`: delegates session verification
 *   to `@netscript/plugin-auth`'s canonical `/api/v1/auth/session` contract (`authenticated: true`,
 *   `session: { id, userId, state: 'active', expiresAt, ... }`).
 * - Fails closed when neither is configured.
 */
export function resolveHostAuthFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  fetchFn: typeof fetch = globalThis.fetch,
): ResolvedHostAuth {
  const internalToken = env.NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN?.trim();
  const authServiceUrl = (
    env.NETSCRIPT_AUTH_SERVICE_URL ??
      env.services__auth_api__http__0 ??
      env['services__auth-api__http__0']
  )?.trim()?.replace(/\/$/, '');

  const staticInternalPrincipals = new WeakSet<Principal>();

  const staticAuth = internalToken
    ? createStaticCredentialAuthenticator({
      credentials: {
        [internalToken]: {
          subject: INTERNAL_ENV_SUBJECT,
          scopes: [
            'notifications:send',
            'notifications:topics:write',
            'notifications:inspect',
            'notifications:test:send',
          ],
          roles: ['service', 'internal'],
          claims: {
            audience: 'internal',
            tenantKey: env.NETSCRIPT_NOTIFICATIONS_DEFAULT_TENANT?.trim() || 'default',
          },
        },
      },
    })
    : undefined;

  const isInternalCaller = (principal: Principal): boolean =>
    isInternalServicePrincipal(principal) || staticInternalPrincipals.has(principal);

  if (!staticAuth && !authServiceUrl) {
    return { authenticator: FAIL_CLOSED_AUTHENTICATOR, isInternalCaller };
  }

  return {
    isInternalCaller,
    authenticator: {
      authenticate: async (req) => {
        if (staticAuth) {
          const res = await staticAuth.authenticate(req);
          if (res.ok) {
            staticInternalPrincipals.add(res.principal);
            return res;
          }
        }
        if (!authServiceUrl) {
          return { ok: false, reason: 'invalid_credential' };
        }
        try {
          const headers = new Headers();
          const incomingHeaders = req.headers();
          const authHeader = incomingHeaders.get('authorization');
          const cookieHeader = incomingHeaders.get('cookie');
          if (authHeader) headers.set('authorization', authHeader);
          if (cookieHeader) headers.set('cookie', cookieHeader);
          if (!authHeader && !cookieHeader) {
            return { ok: false, reason: 'missing_credential' };
          }
          const sessionRes = await fetchFn(`${authServiceUrl}/api/v1/auth/session`, {
            method: 'GET',
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(5_000),
          });
          if (!sessionRes.ok) {
            return { ok: false, reason: 'session_unauthenticated' };
          }
          const body = (await sessionRes.json()) as {
            readonly authenticated?: boolean;
            readonly tenantKey?: string;
            readonly claims?: Readonly<Record<string, unknown>>;
            readonly session?: {
              readonly id?: string;
              readonly userId?: string;
              readonly state?: string;
              readonly expiresAt?: string;
              readonly tenantKey?: string;
              readonly tenantId?: string;
              readonly organizationId?: string;
              readonly claims?: Readonly<Record<string, unknown>>;
            };
          };
          // Canonical `@netscript/plugin-auth-core` SessionResponseSchema uses `session.userId`,
          // `session.state === 'active'`, and a required non-expired ISO `session.expiresAt`!
          const session = body.session;
          if (
            body.authenticated !== true ||
            !session ||
            typeof session.userId !== 'string' ||
            session.userId.length === 0 ||
            session.state !== 'active' ||
            typeof session.expiresAt !== 'string' ||
            session.expiresAt.length === 0
          ) {
            return { ok: false, reason: 'session_inactive' };
          }
          let parsedExpiresAt: Temporal.Instant;
          try {
            parsedExpiresAt = Temporal.Instant.from(session.expiresAt);
          } catch {
            return { ok: false, reason: 'session_invalid_expiry' };
          }
          if (Temporal.Instant.compare(parsedExpiresAt, Temporal.Now.instant()) <= 0) {
            return { ok: false, reason: 'session_expired' };
          }
          const rawSessionClaims = session.claims ?? {};
          const rawBodyClaims = body.claims ?? {};
          const pickNonEmptyString = (...values: readonly unknown[]): string | undefined => {
            for (const v of values) {
              if (typeof v === 'string' && v.trim().length > 0) return v.trim();
            }
            return undefined;
          };
          const resolvedTenantKey = pickNonEmptyString(
            rawSessionClaims.tenantKey,
            rawSessionClaims.tenantId,
            rawSessionClaims.organizationId,
            session.tenantKey,
            session.tenantId,
            session.organizationId,
            rawBodyClaims.tenantKey,
            rawBodyClaims.tenantId,
            rawBodyClaims.organizationId,
            body.tenantKey,
          ) ?? 'default';
          const principal: Principal = {
            subject: session.userId,
            scopes: [],
            roles: ['user'],
            scheme: 'custom',
            claims: {
              ...rawBodyClaims,
              ...rawSessionClaims,
              tenantKey: resolvedTenantKey,
              ...(session.id ? { sessionId: session.id } : {}),
              sessionExpiresAt: session.expiresAt,
            },
          };
          return { ok: true, principal };
        } catch {
          return { ok: false, reason: 'auth_service_unreachable' };
        }
      },
    },
  };
}

/**
 * Build a fail-closed live {@linkcode TargetAuthorityVerifierPort} from
 * `NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL`.
 *
 * Never grants authority from a `/health` endpoint (Item 1): requires an explicit authority
 * verification endpoint returning `{ authorized: true, effectiveExpiresAtIso?: string }`,
 * and returns `undefined` when unconfigured so the processor remains unready and fails closed.
 */
export function resolveHostAuthorityVerifierFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  fetchFn: typeof fetch = globalThis.fetch,
): TargetAuthorityVerifierPort | undefined {
  const authorityUrl = env.NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL?.trim();
  if (!authorityUrl) return undefined;
  const internalToken = env.NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN?.trim();

  return {
    verifyBindingAuthority: async (binding, now, signal) => {
      if (binding.owner.type === 'principal' && binding.owner.sessionExpiresAt) {
        if (Temporal.Instant.compare(binding.owner.sessionExpiresAt, now) <= 0) {
          return { authorized: false, reason: 'session_expired' };
        }
      }
      if (binding.owner.type === 'capability' && binding.owner.grantExpiresAt) {
        if (Temporal.Instant.compare(binding.owner.grantExpiresAt, now) <= 0) {
          return { authorized: false, reason: 'grant_revoked' };
        }
      }
      try {
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        if (internalToken) headers['authorization'] = `Bearer ${internalToken}`;
        const timeoutSignal = AbortSignal.timeout(5_000);
        const res = await fetchFn(authorityUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tenantKey: binding.tenantKey,
            bindingId: binding.id,
            owner: binding.owner.type === 'principal'
              ? {
                type: 'principal',
                principalId: binding.owner.principalId,
                ...(binding.owner.sessionId ? { sessionId: binding.owner.sessionId } : {}),
              }
              : {
                type: 'capability',
                capabilityScope: binding.owner.capabilityScope,
                grantId: binding.owner.grantId,
              },
            nowIso: now.toString(),
          }),
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
        });
        if (!res.ok) return { authorized: false, reason: 'authority_unavailable' };
        const data = (await res.json()) as {
          readonly authorized?: boolean;
          readonly reason?:
            | 'session_revoked'
            | 'session_expired'
            | 'membership_removed'
            | 'grant_revoked'
            | 'authority_unavailable';
          readonly effectiveExpiresAtIso?: string;
        };
        if (data.authorized !== true) {
          return {
            authorized: false,
            reason: data.reason ?? 'membership_removed',
          };
        }
        let effectiveExpiresAt: Temporal.Instant | undefined;
        if (typeof data.effectiveExpiresAtIso === 'string') {
          try {
            effectiveExpiresAt = Temporal.Instant.from(data.effectiveExpiresAtIso);
          } catch {
            effectiveExpiresAt = undefined;
          }
        }
        return {
          authorized: true,
          ...(effectiveExpiresAt ? { effectiveExpiresAt } : {}),
        };
      } catch {
        return { authorized: false, reason: 'authority_unavailable' };
      }
    },
  };
}
