/**
 * Authenticated per-recipient Durable Streams publisher and authorizing SSE stream proxy mount
 * for `plugins/notifications` (`S-B3`).
 *
 * @module
 */

import {
  notificationsInboxStreamEndpoint,
} from '@netscript/plugin-notifications-core/contracts/v1';
import type {
  NotificationRevocationSourcePort,
  TargetAuthorityVerifierPort,
} from '@netscript/plugin-notifications-core/ports/security';
import { sha256Hex } from '@netscript/plugin-notifications-core/ports/security';
import { buildRecipientInboxStreamPath } from '@netscript/plugin-notifications-core/sdk';
import {
  type InboxEventPublisherPort,
  projectWireInboxItem,
} from '@netscript/plugin-notifications-core/server';
import {
  createServiceStreamProducer,
  defineStreamSchema,
  type DurableStreamProducer,
  getStreamsAuth,
  getStreamsUrl,
  type StreamProducerClockPort,
  type StreamProducerRandomPort,
  type StreamProducerReconnectPolicyV1,
  type StreamProducerTransportPort,
} from '@netscript/plugin-streams-core';
import {
  bindStreamProxy,
  type StreamProxyClockPort,
  type StreamProxyMount,
  type StreamProxyRevocationSource,
} from '@netscript/plugin-streams-core/proxy';
import type { Principal } from '@netscript/service/auth';
import { z } from 'zod';

const InboxStreamEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  notificationId: z.string().optional(),
  item: z.record(z.string(), z.unknown()).optional(),
  recordedAt: z.string(),
});

const INBOX_STREAM_SCHEMA = defineStreamSchema({
  inboxEvent: {
    schema: InboxStreamEventSchema,
    type: 'inbox_event',
    primaryKey: 'id',
  },
});

/** Verified grant attached to an authorized per-recipient inbox SSE reader. */
export interface NotificationsStreamGrant {
  /** Verified tenant key from authenticated principal claims. */
  readonly tenantKey: string;
  /** Verified principal subject ID. */
  readonly principalId: string;
  /** Redacted SHA-256 recipient key (`sha256(tenant:principal:id)`). */
  readonly recipientKey: string;
  /** Optional authenticated session ID for session-level revocation checks. */
  readonly sessionId?: string;
  /** Optional authenticated session expiry instant carried into periodic SSE rechecks. */
  readonly sessionExpiresAt?: Temporal.Instant;
}

/** Extract normalized tenant & session metadata from an authenticated `@netscript/service` Principal. */
export function resolvePrincipalIdentity(principal: Principal): {
  readonly tenantKey: string;
  readonly principalId: string;
  readonly sessionId?: string;
  readonly sessionExpiresAt?: Temporal.Instant;
} {
  const claims = principal.claims ?? {};
  const rawTenant = claims.tenantKey ?? claims.tenantId ?? claims.organizationId;
  const tenantKey = typeof rawTenant === 'string' && rawTenant.trim().length > 0
    ? rawTenant.trim()
    : 'default';
  const sessionId = typeof claims.sessionId === 'string' && claims.sessionId.trim().length > 0
    ? claims.sessionId.trim()
    : undefined;
  let sessionExpiresAt: Temporal.Instant | undefined;
  if (typeof claims.sessionExpiresAt === 'string') {
    try {
      sessionExpiresAt = Temporal.Instant.from(claims.sessionExpiresAt);
    } catch {
      sessionExpiresAt = undefined;
    }
  }
  return {
    tenantKey,
    principalId: principal.subject,
    ...(sessionId ? { sessionId } : {}),
    ...(sessionExpiresAt ? { sessionExpiresAt } : {}),
  };
}

/** Options constructing {@linkcode createNotificationsStreamsPublisher}. */
export interface CreateNotificationsStreamsPublisherOptions {
  /**
   * Reserved for future per-publisher base URL override (`#2654`).
   *
   * Note: `@netscript/plugin-streams-core`'s `createServiceStreamProducer` currently resolves
   * the streams URL from `DURABLE_STREAMS_URL` / `services__streams__http__0` via `getStreamsUrl()`;
   * passing `baseUrl` here does not override that resolver yet.
   */
  readonly baseUrl?: string;
  /**
   * Reserved for future per-publisher auth header override (`#2654`).
   *
   * Note: `@netscript/plugin-streams-core`'s `createServiceStreamProducer` currently resolves
   * auth headers from `STREAMS_SECRET` / `DURABLE_STREAMS_SECRET` via `getStreamsAuth()`;
   * passing `auth` here does not override that resolver yet.
   */
  readonly auth?: Readonly<Record<string, string>>;
  /**
   * Producer identifier passed to `createServiceStreamProducer`.
   *
   * When omitted, generates a fresh lifetime-scoped identifier
   * (`notifications-api-<uuid>`) per publisher instance so process restarts and multi-replica
   * hosts do not collide on `(epoch 0, seq 0)` (`#2925`). When passing a fixed `producerId`
   * across restarts, supply a monotonically increasing `initialEpoch`.
   */
  readonly producerId?: string;
  /**
   * Persisted session epoch forwarded to `createServiceStreamProducer` (`#2338`, `#2925`).
   * Required for restart safety when reusing a stable `producerId`.
   */
  readonly initialEpoch?: number;
  /** Optional custom Durable Streams protocol transport adapter (enables in-memory tests, `#2925`). */
  readonly transport?: StreamProducerTransportPort;
  /** Optional backoff clock adapter forwarded to `createServiceStreamProducer`. */
  readonly clock?: StreamProducerClockPort;
  /** Optional reconnect jitter random adapter forwarded to `createServiceStreamProducer`. */
  readonly random?: StreamProducerRandomPort;
  /** Optional reconnect policy overrides forwarded to `createServiceStreamProducer`. */
  readonly reconnectPolicy?: Partial<StreamProducerReconnectPolicyV1>;
  /** Optional lifecycle abort signal forwarded to `createServiceStreamProducer`. */
  readonly signal?: AbortSignal;
}

/**
 * Create a real {@linkcode InboxEventPublisherPort} backed by `@netscript/plugin-streams-core`'s
 * `createServiceStreamProducer` targeting per-recipient stream paths
 * `/notifications/inbox/{tenantKey}/{recipientKey}`.
 */
const MAX_CACHED_STREAM_PRODUCERS = 512;

export function createNotificationsStreamsPublisher(
  options: CreateNotificationsStreamsPublisherOptions = {},
): InboxEventPublisherPort {
  const producers = new Map<string, DurableStreamProducer<typeof INBOX_STREAM_SCHEMA>>();
  const resolvedProducerId = options.producerId?.trim() ||
    `notifications-api-${crypto.randomUUID()}`;

  function getOrCreateProducer(
    streamPath: string,
  ): DurableStreamProducer<typeof INBOX_STREAM_SCHEMA> {
    let existing = producers.get(streamPath);
    if (existing) {
      // Refresh LRU recency on hit
      producers.delete(streamPath);
      producers.set(streamPath, existing);
      return existing;
    }
    if (producers.size >= MAX_CACHED_STREAM_PRODUCERS) {
      const oldestKey = producers.keys().next().value;
      if (oldestKey !== undefined) producers.delete(oldestKey);
    }
    existing = createServiceStreamProducer({
      streamPath,
      schema: INBOX_STREAM_SCHEMA,
      producerId: resolvedProducerId,
      ...(options.initialEpoch !== undefined ? { initialEpoch: options.initialEpoch } : {}),
      ...(options.transport ? { transport: options.transport } : {}),
      ...(options.clock ? { clock: options.clock } : {}),
      ...(options.random ? { random: options.random } : {}),
      ...(options.reconnectPolicy ? { reconnectPolicy: options.reconnectPolicy } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    producers.set(streamPath, existing);
    return existing;
  }

  return {
    publish: async (event) => {
      const streamPath = buildRecipientInboxStreamPath(event.tenantKey, event.recipientKey);
      const producer = getOrCreateProducer(streamPath);
      const wireItem: Record<string, unknown> | undefined = event.item
        ? { ...projectWireInboxItem(event.item) }
        : undefined;
      producer.upsert('inboxEvent', {
        id: `${event.type}:${
          event.notificationId ?? 'batch'
        }:${event.recordedAt.epochMilliseconds}`,
        type: event.type,
        ...(event.notificationId ? { notificationId: event.notificationId } : {}),
        ...(wireItem ? { item: wireItem } : {}),
        recordedAt: event.recordedAt.toString(),
      });
      await producer.flush();
    },
  };
}

/** Resolve whether Durable Streams env discovery is active. */
export function isDurableStreamsConfigured(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return Boolean(
    env.DURABLE_STREAMS_URL?.trim() ||
      env.services__streams__http__0?.trim() ||
      env.services__streams__https__0?.trim(),
  );
}

/** Options constructing {@linkcode createNotificationsStreamProxyMount}. */
export interface CreateNotificationsStreamProxyMountOptions {
  /** Authoritative fail-closed live verifier invoked on admission and every recheck. */
  readonly authorityVerifier: TargetAuthorityVerifierPort;
  /** Optional real-time revocation source for immediate cross-gateway stream teardown. */
  readonly revocationSource?: NotificationRevocationSourcePort;
  /** Optional periodic idle recheck interval in ms (default `30_000`). */
  readonly recheckEveryMs?: number | null;
  /** Optional Durable Streams base URL override (defaults to `getStreamsUrl()`). */
  readonly baseUrl?: string | (() => string);
  /** Optional upstream auth headers override (defaults to `getStreamsAuth()`). */
  readonly upstreamAuth?: () =>
    | Readonly<Record<string, string>>
    | Promise<Readonly<Record<string, string>>>;
  /** Optional fetch override for upstream SSE transport in tests. */
  readonly fetch?: typeof fetch;
  /** Optional deterministic clock port for stream proxy timers. */
  readonly clock?: StreamProxyClockPort;
  /** Optional cross-origin allowlist for cookie SSE clients. */
  readonly allowedOrigins?: readonly string[];
}

/**
 * Build the canonical `StreamProxyMount` for `GET /api/v1/notifications/inbox/stream` using
 * `@netscript/plugin-streams-core/proxy` (`bindStreamProxy`).
 *
 * Security guarantees (`S-B3`):
 * - Stream path is derived EXCLUSIVELY from authenticated `(tenantKey, principalId)`.
 * - Fails closed on admission AND on every `post-subscribe`, `before-delivery`, `idle-interval`,
 *   `expiry`, and `revocation-signal` recheck via `TargetAuthorityVerifierPort`.
 * - Enforces per-recipient reader concurrency caps and bounded SSE delivery-unit framing.
 */
export function createNotificationsStreamProxyMount(
  options: CreateNotificationsStreamProxyMountOptions,
): StreamProxyMount {
  const adaptedRevocationSource: StreamProxyRevocationSource<NotificationsStreamGrant> | undefined =
    options.revocationSource
      ? {
        subscribe: (grant, emit) => {
          return options.revocationSource!.subscribe((event) => {
            const matches = event.tenantKey === grant.tenantKey && (
              (event.kind === 'principal' && event.principalId === grant.principalId) ||
              (event.kind === 'session' &&
                grant.sessionId !== undefined &&
                event.sessionId === grant.sessionId)
            );
            if (matches) {
              emit({ action: 'recheck', reason: 'revocation_signal' });
            }
            return Promise.resolve();
          });
        },
      }
      : undefined;

  return bindStreamProxy(notificationsInboxStreamEndpoint, {
    defaultOffset: 'now',
    authorize: async ({ principal, signal }) => {
      if (!principal) {
        return { allow: false, status: 401, reason: 'unauthenticated' };
      }
      const identity = resolvePrincipalIdentity(principal);
      const now = Temporal.Now.instant();
      const authRes = await options.authorityVerifier.verifyBindingAuthority(
        {
          id: `sse:${identity.principalId}`,
          version: 1,
          tenantKey: identity.tenantKey,
          endpointId: 'sse',
          endpointGeneration: 1,
          owner: {
            type: 'principal',
            principalId: identity.principalId,
            ...(identity.sessionId ? { sessionId: identity.sessionId } : {}),
            ...(identity.sessionExpiresAt ? { sessionExpiresAt: identity.sessionExpiresAt } : {}),
          },
          deviceId: 'sse',
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
        now,
        signal,
      );
      if (!authRes.authorized) {
        return { allow: false, status: 403, reason: authRes.reason };
      }
      const recipientKey = await sha256Hex(
        `${identity.tenantKey}:principal:${identity.principalId}`,
      );
      return {
        allow: true,
        grant: {
          tenantKey: identity.tenantKey,
          principalId: identity.principalId,
          recipientKey,
          ...(identity.sessionId ? { sessionId: identity.sessionId } : {}),
          ...(identity.sessionExpiresAt ? { sessionExpiresAt: identity.sessionExpiresAt } : {}),
        },
        ...(authRes.effectiveExpiresAt
          ? { expiresAtMs: authRes.effectiveExpiresAt.epochMilliseconds }
          : {}),
      };
    },

    recheck: async ({ grant, signal }) => {
      const now = Temporal.Now.instant();
      const authRes = await options.authorityVerifier.verifyBindingAuthority(
        {
          id: `sse:${grant.principalId}`,
          version: 1,
          tenantKey: grant.tenantKey,
          endpointId: 'sse',
          endpointGeneration: 1,
          owner: {
            type: 'principal',
            principalId: grant.principalId,
            ...(grant.sessionId ? { sessionId: grant.sessionId } : {}),
            ...(grant.sessionExpiresAt ? { sessionExpiresAt: grant.sessionExpiresAt } : {}),
          },
          deviceId: 'sse',
          status: 'active',
          createdAt: now,
          updatedAt: now,
        },
        now,
        signal,
      );
      if (!authRes.authorized) {
        return { allow: false, reason: authRes.reason };
      }
      return {
        allow: true,
        ...(authRes.effectiveExpiresAt
          ? { expiresAtMs: authRes.effectiveExpiresAt.epochMilliseconds }
          : {}),
      };
    },

    resolvePath: ({ grant }) => buildRecipientInboxStreamPath(grant.tenantKey, grant.recipientKey),

    ...(adaptedRevocationSource ? { revocationSource: adaptedRevocationSource } : {}),
    ...(options.recheckEveryMs !== undefined ? { recheckEveryMs: options.recheckEveryMs } : {}),
    ...(options.baseUrl !== undefined
      ? { baseUrl: options.baseUrl }
      : { baseUrl: () => getStreamsUrl() }),
    ...(options.upstreamAuth !== undefined
      ? { upstreamAuth: options.upstreamAuth }
      : { upstreamAuth: () => getStreamsAuth() ?? {} }),
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.clock ? { clock: options.clock } : {}),
    ...(options.allowedOrigins ? { allowedOrigins: options.allowedOrigins } : {}),
    maxReadersPerKey: {
      key: (grant) => `${grant.tenantKey}:${grant.recipientKey}`,
      max: 16,
    },
  });
}
