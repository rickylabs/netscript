/**
 * Notifications HTTP API service (`plugins/notifications/services/src/main.ts`).
 *
 * Thin Archetype-5 service wiring `@netscript/plugin-notifications-core` KV stores, gateway,
 * providers, and closed v1 contract handlers onto a standard HTTP runtime with `/health` and
 * `/health/ready`.
 *
 * @module
 */

import { type KvStore, MemoryKvAdapter } from '@netscript/kv';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import { evaluateDeliveryWindow } from '@netscript/plugin-notifications-core/domain/delivery';
import { DEFAULT_TENANT_KEY } from '@netscript/plugin-notifications-core/domain/target';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import { sha256Hex } from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import { createWebPushProvider } from '@netscript/push-webpush';
import { createFcmProvider } from '@netscript/push-fcm';
import { PLUGIN_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';

/** Options constructing the Notifications HTTP request handler. */
export interface CreateNotificationsServiceHandlerOptions {
  /** Backing `@netscript/kv` store (defaults to in-memory for local/test usage). */
  readonly kv?: KvStore;
  /** Pre-constructed notification stores (overrides `kv` when provided). */
  readonly stores?: NotificationStores;
  /** Registered push provider adapters (e.g. Web Push, FCM). */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Injectable clock port (defaults to `Temporal.Now.instant()`). */
  readonly clock?: NotificationClockPort;
  /** Allowlisted application origin for validating `href` and `navigate` URLs. */
  readonly appOrigin?: string;
}

/** Running Notifications HTTP service handle. */
export interface NotificationsServiceHandle {
  /** Standard Fetch API request handler (testable directly without binding a TCP port). */
  readonly fetch: (request: Request) => Promise<Response>;
  /** Underlying notification stores. */
  readonly stores: NotificationStores;
  /** Registered push providers. */
  readonly providers: readonly RegisteredPushProvider[];
}

function defaultClock(): NotificationClockPort {
  return {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
}

/** Resolve push providers from explicit environment variables without ambient crashes. */
export function resolveConfiguredProvidersFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  clock: NotificationClockPort,
  appOrigin: string,
): RegisteredPushProvider[] {
  const providers: RegisteredPushProvider[] = [];

  const vapidPub = env.NETSCRIPT_NOTIFICATIONS_VAPID_PUBLIC_KEY;
  const vapidPriv = env.NETSCRIPT_NOTIFICATIONS_VAPID_PRIVATE_KEY;
  const vapidSub = env.NETSCRIPT_NOTIFICATIONS_VAPID_SUBJECT;
  if (vapidPub && vapidPriv && vapidSub) {
    providers.push(
      createWebPushProvider({
        publicKey: vapidPub,
        privateKey: vapidPriv,
        subject: vapidSub,
        keyVersion: env.NETSCRIPT_NOTIFICATIONS_VAPID_KEY_VERSION ?? 'v1',
        appOrigin,
        clock,
      }),
    );
  }

  const fcmProject = env.NETSCRIPT_NOTIFICATIONS_FCM_PROJECT_ID;
  const fcmEmail = env.NETSCRIPT_NOTIFICATIONS_FCM_CLIENT_EMAIL;
  const fcmKeyPem = env.NETSCRIPT_NOTIFICATIONS_FCM_PRIVATE_KEY_PEM;
  if (fcmProject && fcmEmail && fcmKeyPem) {
    providers.push(
      createFcmProvider({
        credentials: {
          projectId: fcmProject,
          clientEmail: fcmEmail,
          privateKeyPem: fcmKeyPem.replaceAll('\\n', '\n'),
          ...(env.NETSCRIPT_NOTIFICATIONS_FCM_PRIVATE_KEY_ID
            ? { privateKeyId: env.NETSCRIPT_NOTIFICATIONS_FCM_PRIVATE_KEY_ID }
            : {}),
        },
        appOrigin,
        clock,
      }),
    );
  }

  return providers;
}

/** Create the Notifications HTTP service handler covering health, inbox, preferences, targets & operator routes. */
export function createNotificationsServiceHandler(
  options: CreateNotificationsServiceHandlerOptions = {},
): NotificationsServiceHandle {
  const clock = options.clock ?? defaultClock();
  const stores = options.stores ?? createKvNotificationStores(options.kv ?? new MemoryKvAdapter());
  const providers = options.providers ?? [];

  async function resolvePrincipalScope(request: Request): Promise<
    | {
      readonly ok: true;
      readonly tenantKey: string;
      readonly principalId: string;
      readonly recipientKey: string;
    }
    | { readonly ok: false; readonly response: Response }
  > {
    const principalId = request.headers.get('x-netscript-principal-id')?.trim();
    if (!principalId) {
      return {
        ok: false,
        response: Response.json(
          { error: 'UNAUTHORIZED', message: 'Authenticated principal required.' },
          { status: 401 },
        ),
      };
    }
    const tenantKey = request.headers.get('x-netscript-tenant-key')?.trim() || DEFAULT_TENANT_KEY;
    const recipientKey = await sha256Hex(`${tenantKey}:principal:${principalId}`);
    return { ok: true, tenantKey, principalId, recipientKey };
  }

  async function fetchHandler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'GET' && (path === '/health' || path === '/health/ready')) {
      return Response.json({
        status: 'ok',
        ready: true,
        service: 'notifications-api',
        version: PLUGIN_PACKAGE_VERSION,
        providers: providers.map((p) => p.provider),
      });
    }

    if (method === 'GET' && (path === '/describe' || path === '/api/v1/notifications/describe')) {
      return Response.json({
        plugin: '@netscript/plugin-notifications',
        version: PLUGIN_PACKAGE_VERSION,
        contractVersion: 'v1',
        providers: providers.map((p) => p.provider),
        streamTopics: ['notifications.inbox'],
      });
    }

    const basePath = path.startsWith('/api/v1/notifications')
      ? path.slice('/api/v1/notifications'.length) || '/'
      : path;

    if (method === 'GET' && basePath === '/inbox') {
      const auth = await resolvePrincipalScope(request);
      if (!auth.ok) return auth.response;
      const tabParam = url.searchParams.get('tab') ?? 'all';
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? '25') || 25));
      const cursor = url.searchParams.get('cursor');
      const res = await stores.inbox.list({
        scope: auth,
        tab: tabParam as 'all' | 'unread' | 'snoozed' | 'archived',
        cursor,
        limit,
        includeCounts: true,
        now: clock.now(),
      });
      return Response.json({
        items: res.items.map((item) => ({
          ...item,
          createdAt: item.createdAt.toString(),
          seenAt: item.seenAt?.toString() ?? null,
          readAt: item.readAt?.toString() ?? null,
          archivedAt: item.archivedAt?.toString() ?? null,
          snoozedUntil: item.snoozedUntil?.toString() ?? null,
          updatedAt: item.updatedAt.toString(),
        })),
        nextCursor: res.nextCursor ?? null,
        counts: res.counts,
      });
    }

    if (method === 'GET' && basePath === '/inbox/counts') {
      const auth = await resolvePrincipalScope(request);
      if (!auth.ok) return auth.response;
      const counts = await stores.inbox.getCounts(auth);
      return Response.json(counts);
    }

    if (method === 'POST' && basePath === '/inbox/read') {
      const auth = await resolvePrincipalScope(request);
      if (!auth.ok) return auth.response;
      const body = await request.json() as { readonly ids?: readonly string[] };
      const updated = await stores.inbox.markRead(auth, body.ids ?? [], clock.now());
      return Response.json({ ok: true, updated });
    }

    if (method === 'POST' && basePath === '/inbox/archive') {
      const auth = await resolvePrincipalScope(request);
      if (!auth.ok) return auth.response;
      const body = await request.json() as { readonly ids?: readonly string[] };
      const updated = await stores.inbox.archive(auth, body.ids ?? [], clock.now());
      return Response.json({ ok: true, updated });
    }

    if (method === 'GET' && basePath === '/preferences') {
      const auth = await resolvePrincipalScope(request);
      if (!auth.ok) return auth.response;
      const prefs = await stores.preferences.getPreferences(auth);
      return Response.json(
        prefs ? { ...prefs, updatedAt: prefs.updatedAt.toString() } : {
          version: 0,
          globalMuted: false,
          channels: {},
          categories: {},
          updatedAt: clock.now().toString(),
        },
      );
    }

    if (method === 'POST' && basePath === '/operator/simulate-window') {
      const body = await request.json() as {
        readonly timeZone: string;
        readonly atIso: string;
        readonly openIntervals: readonly {
          readonly dayOfWeek: 1 | 2 | 3 | 4 | 5 | 6 | 7;
          readonly startTime: string;
          readonly endTime: string;
        }[];
        readonly expiresAtIso?: string;
      };
      const evalRes = evaluateDeliveryWindow({
        now: Temporal.Instant.from(body.atIso),
        schedules: [{ timeZone: body.timeZone, openIntervals: body.openIntervals }],
        ...(body.expiresAtIso ? { expiresAt: Temporal.Instant.from(body.expiresAtIso) } : {}),
      });
      return Response.json({
        state: evalRes.state,
        ...(evalRes.state === 'open' ? { windowEnd: evalRes.windowEnd.toString() } : {}),
        ...(evalRes.state === 'closed' && evalRes.nextOpenAt
          ? { nextOpenAt: evalRes.nextOpenAt.toString() }
          : {}),
        ...(evalRes.state === 'invalid_schedule' ? { reason: evalRes.reason } : {}),
      });
    }

    if (method === 'GET' && basePath === '/operator/ledger') {
      const tenantKey = url.searchParams.get('tenantKey') ?? undefined;
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? '50') || 50));
      const page = await stores.ledger.listAttempts({ tenantKey, limit });
      return Response.json({
        entries: page.entries.map((e) => ({ ...e, recordedAt: e.recordedAt.toString() })),
        nextCursor: page.nextCursor ?? null,
      });
    }

    return Response.json({ error: 'NOT_FOUND', path }, { status: 404 });
  }

  return { fetch: fetchHandler, stores, providers };
}

if (import.meta.main) {
  const env = Deno.env.toObject();
  const port = Number.parseInt(env.PORT ?? '8094', 10);
  const appOrigin = env.NETSCRIPT_NOTIFICATIONS_APP_ORIGIN ?? `http://localhost:${port}`;
  const clock = defaultClock();
  const providers = resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const handle = createNotificationsServiceHandler({ clock, providers, appOrigin });
  Deno.serve({ port }, handle.fetch);
}
