/**
 * Notifications HTTP API service (`plugins/notifications/services/src/main.ts`).
 *
 * Thin Archetype-5 service wiring `@netscript/plugin-notifications-core` KV stores, gateway,
 * providers, fail-closed request authentication (`NotificationsServiceAuthPort`), Zod schema
 * validation across the full v1 contract, and real `/health` + `/health/ready` probing.
 *
 * @module
 */

import { type KvStore, MemoryKvAdapter } from '@netscript/kv';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import {
  CapabilityRegisterInputSchema,
  CapabilityRevokeInputSchema,
  CapabilityStatusInputSchema,
  DispatchInputSchema,
  IdInputSchema,
  InvokeActionInputSchema,
  ListInboxInputSchema,
  ListLedgerInputSchema,
  MarkIdsInputSchema,
  OperatorSendTestInputSchema,
  RegisterTargetInputSchema,
  SimulateWindowInputSchema,
  SnoozeInputSchema,
  TopicMemberInputSchema,
  UpdatePreferencesInputSchema,
  UpsertTopicInputSchema,
} from '@netscript/plugin-notifications-core/contracts/v1';
import { evaluateDeliveryWindow } from '@netscript/plugin-notifications-core/domain/delivery';
import {
  DEFAULT_TENANT_KEY,
  type InboxItemRecord,
  type InboxPreferencesPatch,
  normalizeTenantKey,
  type NotificationPlatform,
  type NotificationRecipient,
} from '@netscript/plugin-notifications-core/domain/target';
import type { JsonObject } from '@netscript/plugin-notifications-core/contract';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import {
  type CapabilityProofVerifierPort,
  sha256Hex,
} from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import {
  DEFAULT_MAX_BINDINGS_PER_CAPABILITY,
  DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
  type NotificationGateway,
} from '@netscript/plugin-notifications-core/server';
import { createWebPushProvider } from '@netscript/push-webpush';
import { createFcmProvider } from '@netscript/push-fcm';
import { PLUGIN_PACKAGE_VERSION } from '../../src/package-metadata.generated.ts';
import { openNotificationsKvStore } from './store.ts';

/** Authenticated caller identity resolved by the host auth boundary (never raw spoofed headers). */
export type NotificationsAuthResult =
  | {
    /** Caller is authenticated. */
    readonly authenticated: true;
    /** Authenticated principal identifier. */
    readonly principalId: string;
    /** Authoritative tenant key bound to the session/token. */
    readonly tenantKey?: string;
    /** Granted permission scopes (e.g. `notifications:inspect`, `notifications:test:send`). */
    readonly scopes?: readonly string[];
  }
  | {
    /** Caller is unauthenticated. */
    readonly authenticated: false;
  };

/** Fail-closed request authentication port injected by the host composition root. */
export interface NotificationsServiceAuthPort {
  /** Verify credentials on `request` (bearer token, session cookie, or signed internal token). */
  readonly authenticate: (request: Request) => Promise<NotificationsAuthResult>;
}

/** Options constructing the Notifications HTTP request handler. */
export interface CreateNotificationsServiceHandlerOptions {
  /** Backing `@netscript/kv` store (shared durable store in production). */
  readonly kv?: KvStore;
  /** Pre-constructed notification stores (overrides `kv` when provided). */
  readonly stores?: NotificationStores;
  /** Registered push provider adapters (e.g. Web Push, FCM). */
  readonly providers?: readonly RegisteredPushProvider[];
  /** Injectable clock port (defaults to `Temporal.Now.instant()`). */
  readonly clock?: NotificationClockPort;
  /** Allowlisted application origin for validating `href` and `navigate` URLs. */
  readonly appOrigin?: string;
  /** Fail-closed authentication port (required for all protected & operator routes). */
  readonly authenticator?: NotificationsServiceAuthPort;
  /** Optional capability proof verifier for account-free push target routes. */
  readonly capabilityVerifier?: CapabilityProofVerifierPort;
  /** Optional typed gateway enabling `/inbox/actions` and `/dispatch`. */
  // deno-lint-ignore no-explicit-any
  readonly gateway?: NotificationGateway<any>;
  /** Optional per-owner binding cap overrides (defaults: 20 principal / 5 capability). */
  readonly maxBindingsPerPrincipal?: number;
  readonly maxBindingsPerCapability?: number;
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

const FAIL_CLOSED_AUTHENTICATOR: NotificationsServiceAuthPort = {
  authenticate: () => Promise.resolve({ authenticated: false }),
};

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

/** Serialize an internal {@linkcode InboxItemRecord} to a client-safe DTO (stripping tenant/recipient keys). */
function toClientInboxItem(item: InboxItemRecord): Record<string, unknown> {
  return {
    id: item.id,
    kind: item.kind,
    contractVersion: item.contractVersion,
    category: item.category,
    severity: item.severity,
    title: item.title,
    ...(item.body !== undefined ? { body: item.body } : {}),
    ...(item.href !== undefined ? { href: item.href } : {}),
    ...(item.icon !== undefined ? { icon: item.icon } : {}),
    ...(item.avatarUrl !== undefined ? { avatarUrl: item.avatarUrl } : {}),
    ...(item.groupKey !== undefined ? { groupKey: item.groupKey } : {}),
    ...(item.tags !== undefined ? { tags: item.tags } : {}),
    payload: item.payload,
    ...(item.actions !== undefined
      ? {
        actions: item.actions.map((a) => ({
          id: a.id,
          label: a.label,
          style: a.style,
          ...(a.confirm !== undefined ? { confirm: a.confirm } : {}),
          state: a.state,
          ...(a.resultSummary !== undefined ? { resultSummary: a.resultSummary } : {}),
        })),
      }
      : {}),
    deliveredChannels: item.deliveredChannels,
    createdAt: item.createdAt.toString(),
    seenAt: item.seenAt?.toString() ?? null,
    readAt: item.readAt?.toString() ?? null,
    archivedAt: item.archivedAt?.toString() ?? null,
    snoozedUntil: item.snoozedUntil?.toString() ?? null,
  };
}

async function readJsonBody(
  request: Request,
): Promise<
  { readonly ok: true; readonly data: unknown } | {
    readonly ok: false;
    readonly response: Response;
  }
> {
  try {
    const data = await request.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: Response.json(
        { error: 'VALIDATION_ERROR', message: 'Malformed JSON request body.' },
        { status: 400 },
      ),
    };
  }
}

function validationError(issues: readonly { readonly message: string }[]): Response {
  return Response.json(
    {
      error: 'VALIDATION_ERROR',
      message: issues.map((i) => i.message).join('; '),
    },
    { status: 400 },
  );
}

/**
 * Create the Notifications HTTP service handler covering health, inbox, preferences, targets,
 * capability targets, topics, dispatch, and scope-guarded operator routes.
 */
export function createNotificationsServiceHandler(
  options: CreateNotificationsServiceHandlerOptions = {},
): NotificationsServiceHandle {
  const clock = options.clock ?? defaultClock();
  const kv = options.kv ?? new MemoryKvAdapter();
  const stores = options.stores ?? createKvNotificationStores(kv);
  const providers = options.providers ?? [];
  const providerMap = new Map(providers.map((p) => [p.provider, p]));
  const authenticator = options.authenticator ?? FAIL_CLOSED_AUTHENTICATOR;
  const authConfigured = options.authenticator !== undefined;
  const appOrigin = options.appOrigin ?? 'https://localhost';
  const maxPrincipalBindings = options.maxBindingsPerPrincipal ??
    DEFAULT_MAX_BINDINGS_PER_PRINCIPAL;
  const maxCapabilityBindings = options.maxBindingsPerCapability ??
    DEFAULT_MAX_BINDINGS_PER_CAPABILITY;

  async function requireAuth(
    request: Request,
    requiredScope?: string,
  ): Promise<
    | {
      readonly ok: true;
      readonly tenantKey: string;
      readonly principalId: string;
      readonly recipientKey: string;
      readonly scopes: readonly string[];
    }
    | { readonly ok: false; readonly response: Response }
  > {
    const auth = await authenticator.authenticate(request);
    if (!auth.authenticated) {
      return {
        ok: false,
        response: Response.json(
          { error: 'UNAUTHORIZED', message: 'Authentication required.' },
          { status: 401 },
        ),
      };
    }
    const scopes = auth.scopes ?? [];
    if (requiredScope && !scopes.includes(requiredScope)) {
      return {
        ok: false,
        response: Response.json(
          { error: 'FORBIDDEN', message: `Missing required scope "${requiredScope}".` },
          { status: 403 },
        ),
      };
    }
    const tenantKey = normalizeTenantKey(auth.tenantKey ?? DEFAULT_TENANT_KEY);
    const recipientKey = await sha256Hex(`${tenantKey}:principal:${auth.principalId}`);
    return { ok: true, tenantKey, principalId: auth.principalId, recipientKey, scopes };
  }

  async function fetchHandler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'GET' && (path === '/health' || path === '/health/ready')) {
      let kvOk = true;
      try {
        await kv.get(['ns_notif_health_probe']);
      } catch {
        kvOk = false;
      }
      const providerChecks = await Promise.all(
        providers.map(async (p) =>
          p.health
            ? await p.health().catch(() => ({ ok: false, provider: p.provider }))
            : { ok: true, provider: p.provider }
        ),
      );
      const providersOk = providerChecks.every((c) => c.ok);
      const ready = kvOk && providersOk && authConfigured;
      return Response.json(
        {
          status: ready ? 'ok' : 'degraded',
          ready,
          kvReady: kvOk,
          authConfigured,
          providersReady: providersOk,
          service: 'notifications-api',
          version: PLUGIN_PACKAGE_VERSION,
          providers: providers.map((p) => p.provider),
        },
        { status: ready ? 200 : 503 },
      );
    }

    if (method === 'GET' && (path === '/describe' || path === '/api/v1/notifications/describe')) {
      return Response.json({
        plugin: '@netscript/plugin-notifications',
        version: PLUGIN_PACKAGE_VERSION,
        contractVersion: 'v1',
        appOrigin,
        providers: providers.map((p) => p.provider),
        streamTopics: ['notifications.inbox'],
      });
    }

    const basePath = path.startsWith('/api/v1/notifications')
      ? path.slice('/api/v1/notifications'.length) || '/'
      : path;

    // ── Inbox Routes ──────────────────────────────────────────────────────
    if (method === 'GET' && basePath === '/inbox') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const parsed = ListInboxInputSchema.safeParse({
        tab: url.searchParams.get('tab') ?? 'all',
        cursor: url.searchParams.get('cursor') ?? undefined,
        limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined,
        includeCounts: url.searchParams.get('includeCounts') === 'true',
      });
      if (!parsed.success) return validationError(parsed.error.issues);
      const res = await stores.inbox.list({
        scope: auth,
        tab: parsed.data.tab ?? 'all',
        cursor: parsed.data.cursor,
        limit: parsed.data.limit ?? 25,
        includeCounts: parsed.data.includeCounts ?? true,
        now: clock.now(),
      });
      return Response.json({
        items: res.items.map(toClientInboxItem),
        nextCursor: res.nextCursor ?? null,
        ...(res.counts ? { counts: res.counts } : {}),
      });
    }

    if (method === 'GET' && basePath === '/inbox/counts') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      return Response.json(await stores.inbox.getCounts(auth));
    }

    if (
      method === 'POST' &&
      (basePath === '/inbox/seen' ||
        basePath === '/inbox/read' ||
        basePath === '/inbox/unread' ||
        basePath === '/inbox/archive' ||
        basePath === '/inbox/unarchive')
    ) {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = MarkIdsInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const now = clock.now();
      const updated = basePath === '/inbox/seen'
        ? await stores.inbox.markSeen(auth, parsed.data.ids, now)
        : basePath === '/inbox/read'
        ? await stores.inbox.markRead(auth, parsed.data.ids, now)
        : basePath === '/inbox/unread'
        ? await stores.inbox.markUnread(auth, parsed.data.ids, now)
        : basePath === '/inbox/archive'
        ? await stores.inbox.archive(auth, parsed.data.ids, now)
        : await stores.inbox.unarchive(auth, parsed.data.ids, now);
      return Response.json({ ok: true, updated });
    }

    if (method === 'POST' && basePath === '/inbox/read-all') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const updated = await stores.inbox.markAllRead(auth, clock.now());
      return Response.json({ ok: true, updated });
    }

    if (method === 'POST' && basePath === '/inbox/snooze') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = SnoozeInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      let snoozedUntil: Temporal.Instant;
      try {
        snoozedUntil = Temporal.Instant.from(parsed.data.snoozedUntil);
      } catch {
        return validationError([{ message: 'Invalid ISO-8601 snoozedUntil instant.' }]);
      }
      const item = await stores.inbox.snooze(auth, parsed.data.id, snoozedUntil, clock.now());
      if (!item) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      return Response.json({ item: toClientInboxItem(item) });
    }

    if (method === 'POST' && basePath === '/inbox/unsnooze') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = IdInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const item = await stores.inbox.unsnooze(auth, parsed.data.id, clock.now());
      if (!item) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      return Response.json({ item: toClientInboxItem(item) });
    }

    if (method === 'POST' && basePath === '/inbox/actions') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      if (!options.gateway) {
        return Response.json(
          { error: 'UNAVAILABLE', message: 'Action gateway not configured.' },
          { status: 503 },
        );
      }
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = InvokeActionInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const res = await options.gateway.invokeAction({
        tenantKey: auth.tenantKey,
        principalId: auth.principalId,
        notificationId: parsed.data.notificationId,
        actionId: parsed.data.actionId,
        actionIdempotencyKey: parsed.data.actionIdempotencyKey,
        input: parsed.data.input,
      });
      if (!res.ok) {
        const status = res.code === 'NOT_FOUND'
          ? 404
          : res.code === 'IDEMPOTENCY_CONFLICT' || res.code === 'IN_PROGRESS'
          ? 409
          : res.code === 'VALIDATION_FAILED'
          ? 400
          : 500;
        return Response.json({ error: res.code, message: res.message }, { status });
      }
      return Response.json({
        ok: true,
        replayed: res.replayed,
        ...(res.summary !== undefined ? { summary: res.summary } : {}),
        item: toClientInboxItem(res.item),
      });
    }

    // ── Preferences Routes ────────────────────────────────────────────────
    if (method === 'GET' && basePath === '/preferences') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const prefs = await stores.preferences.getPreferences(auth);
      return Response.json(
        prefs
          ? {
            version: prefs.version,
            globalMuted: prefs.globalMuted,
            channels: prefs.channels,
            categories: prefs.categories,
            ...(prefs.locale ? { locale: prefs.locale } : {}),
            ...(prefs.quietHours ? { quietHours: prefs.quietHours } : {}),
            updatedAt: prefs.updatedAt.toString(),
          }
          : {
            version: 0,
            globalMuted: false,
            channels: {},
            categories: {},
            updatedAt: clock.now().toString(),
          },
      );
    }

    if (method === 'PATCH' && basePath === '/preferences') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = UpdatePreferencesInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const { expectedVersion, ...patch } = parsed.data;
      const prefsPatch: InboxPreferencesPatch = {
        ...(patch.globalMuted !== undefined ? { globalMuted: patch.globalMuted } : {}),
        ...(patch.locale !== undefined ? { locale: patch.locale } : {}),
        ...(patch.channels !== undefined ? { channels: patch.channels } : {}),
        ...(patch.categories !== undefined ? { categories: patch.categories } : {}),
        ...(patch.quietHours !== undefined && patch.quietHours !== null
          ? {
            quietHours: {
              ...patch.quietHours,
              daysOfWeek: patch.quietHours.daysOfWeek as readonly (
                | 1
                | 2
                | 3
                | 4
                | 5
                | 6
                | 7
              )[],
            },
          }
          : patch.quietHours === null
          ? { quietHours: undefined }
          : {}),
      };
      const updated = await stores.preferences.updatePreferences(
        auth,
        prefsPatch,
        expectedVersion,
        clock.now(),
      );
      if (!updated.ok) {
        return Response.json(
          { error: 'PREFERENCES_VERSION_CONFLICT', currentVersion: updated.current.version },
          { status: 409 },
        );
      }
      const doc = updated.document;
      return Response.json({
        version: doc.version,
        globalMuted: doc.globalMuted,
        channels: doc.channels,
        categories: doc.categories,
        ...(doc.locale ? { locale: doc.locale } : {}),
        ...(doc.quietHours ? { quietHours: doc.quietHours } : {}),
        updatedAt: doc.updatedAt.toString(),
      });
    }

    // ── Principal Target Routes ───────────────────────────────────────────
    if (method === 'GET' && basePath === '/targets') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const bindings = await stores.targets.listActiveBindingsForOwner(auth.tenantKey, {
        type: 'principal',
        principalId: auth.principalId,
      });
      return Response.json({
        targets: bindings.map(({ binding, endpoint }) => ({
          bindingId: binding.id,
          provider: endpoint.provider,
          deviceId: binding.deviceId,
          ...(binding.deviceLabel ? { deviceLabel: binding.deviceLabel } : {}),
          ...(binding.platform ? { platform: binding.platform } : {}),
          status: binding.status,
          createdAt: binding.createdAt.toString(),
        })),
      });
    }

    if (method === 'POST' && basePath === '/targets') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = RegisterTargetInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const provider = providerMap.get(parsed.data.provider);
      if (!provider) {
        return Response.json(
          {
            error: 'VALIDATION_ERROR',
            message: `Unknown push provider "${parsed.data.provider}".`,
          },
          { status: 400 },
        );
      }
      const validated = await provider.validateUnknownAddress(parsed.data.address);
      if (!validated.valid) {
        return Response.json(
          { error: 'VALIDATION_ERROR', message: validated.reason },
          { status: 400 },
        );
      }
      const reg = await stores.targets.registerEndpointAndBinding({
        tenantKey: auth.tenantKey,
        provider: provider.provider,
        addressDigest: validated.addressDigest,
        credentialVersion: validated.credentialVersion,
        address: validated.address,
        owner: { type: 'principal', principalId: auth.principalId },
        deviceId: parsed.data.deviceId,
        ...(parsed.data.deviceLabel ? { deviceLabel: parsed.data.deviceLabel } : {}),
        ...(parsed.data.platform ? { platform: parsed.data.platform } : {}),
        maxBindingsPerOwner: maxPrincipalBindings,
        now: clock.now(),
      });
      if (!reg.ok) {
        return Response.json(
          { error: reg.code, activeCount: reg.activeCount, cap: reg.cap },
          { status: 409 },
        );
      }
      return Response.json({
        bindingId: reg.binding.id,
        provider: reg.endpoint.provider,
        deviceId: reg.binding.deviceId,
        ...(reg.binding.deviceLabel ? { deviceLabel: reg.binding.deviceLabel } : {}),
        ...(reg.binding.platform ? { platform: reg.binding.platform } : {}),
        status: reg.binding.status,
        createdAt: reg.binding.createdAt.toString(),
      });
    }

    if (method === 'POST' && basePath === '/targets/revoke') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = IdInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const existing = await stores.targets.getBindingById(auth.tenantKey, parsed.data.id);
      if (
        !existing ||
        existing.owner.type !== 'principal' ||
        existing.owner.principalId !== auth.principalId
      ) {
        return Response.json({ revoked: false });
      }
      const rev = await stores.targets.revokeBinding(auth.tenantKey, existing.id, clock.now());
      return Response.json({ revoked: rev.revoked });
    }

    if (method === 'POST' && basePath === '/targets/test') {
      const auth = await requireAuth(request);
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = IdInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const binding = await stores.targets.getBindingById(auth.tenantKey, parsed.data.id);
      if (
        !binding ||
        binding.status !== 'active' ||
        binding.owner.type !== 'principal' ||
        binding.owner.principalId !== auth.principalId
      ) {
        return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      }
      const endpoint = await stores.targets.getEndpointById(auth.tenantKey, binding.endpointId);
      const provider = endpoint ? providerMap.get(endpoint.provider) : undefined;
      if (!endpoint || !provider) {
        return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      }
      const now = clock.now();
      const outcome = await provider.sendUnknown({
        deliveryId: `test_${crypto.randomUUID().replaceAll('-', '')}`,
        idempotencyKey: `test_${crypto.randomUUID().replaceAll('-', '')}`,
        address: endpoint.address,
        endpointGeneration: endpoint.generation,
        credentialVersion: endpoint.credentialVersion,
        payload: {
          mode: 'declarative',
          title: 'Test notification',
          body: 'Push delivery is configured and active on this device.',
          navigate: '/',
        },
        ttlSeconds: 300,
        effectiveDeadline: now.add({ seconds: 300 }),
        urgency: 'high',
      });
      return Response.json({
        status: outcome.status,
        provider: endpoint.provider,
        ...('httpStatus' in outcome && outcome.httpStatus !== undefined
          ? { httpStatus: outcome.httpStatus }
          : {}),
      });
    }

    // ── Capability Target Routes (Account-Free Proof Verifier) ────────────
    if (
      method === 'POST' &&
      (basePath === '/capability/targets/status' ||
        basePath === '/capability/targets/register' ||
        basePath === '/capability/targets/revoke')
    ) {
      if (!options.capabilityVerifier) {
        return Response.json(
          { error: 'UNAVAILABLE', message: 'Capability proof verifier not configured.' },
          { status: 503 },
        );
      }
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;

      if (basePath === '/capability/targets/status') {
        const parsed = CapabilityStatusInputSchema.safeParse(json.data);
        if (!parsed.success) return validationError(parsed.error.issues);
        const verified = await options.capabilityVerifier.verifyCapabilityProof({
          capabilityScope: parsed.data.capabilityScope,
          operation: 'status',
          audience: appOrigin,
          proof: parsed.data.proof,
          nonce: parsed.data.nonce,
          now: clock.now(),
        });
        if (!verified.valid) {
          return Response.json({ error: 'FORBIDDEN', reason: verified.reason }, { status: 403 });
        }
        const active = await stores.targets.listActiveBindingsForOwner(verified.tenantKey, {
          type: 'capability',
          capabilityScope: parsed.data.capabilityScope,
          grantId: verified.grantId,
        });
        return Response.json({
          subscribed: active.length > 0,
          activeBindingCount: active.length,
        });
      }

      if (basePath === '/capability/targets/register') {
        const parsed = CapabilityRegisterInputSchema.safeParse(json.data);
        if (!parsed.success) return validationError(parsed.error.issues);
        const provider = providerMap.get(parsed.data.provider);
        if (!provider) {
          return Response.json({ error: 'VALIDATION_ERROR', message: 'Unknown provider.' }, {
            status: 400,
          });
        }
        const addr = await provider.validateUnknownAddress(parsed.data.address);
        if (!addr.valid) {
          return Response.json({ error: 'VALIDATION_ERROR', message: addr.reason }, {
            status: 400,
          });
        }
        const verified = await options.capabilityVerifier.verifyCapabilityProof({
          capabilityScope: parsed.data.capabilityScope,
          operation: 'register',
          audience: appOrigin,
          proof: parsed.data.proof,
          nonce: parsed.data.nonce,
          targetDigest: addr.addressDigest,
          now: clock.now(),
        });
        if (!verified.valid) {
          return Response.json({ error: 'FORBIDDEN', reason: verified.reason }, { status: 403 });
        }
        const reg = await stores.targets.registerEndpointAndBinding({
          tenantKey: verified.tenantKey,
          provider: provider.provider,
          addressDigest: addr.addressDigest,
          credentialVersion: addr.credentialVersion,
          address: addr.address,
          owner: {
            type: 'capability',
            capabilityScope: parsed.data.capabilityScope,
            grantId: verified.grantId,
            ...(verified.grantExpiresAt ? { grantExpiresAt: verified.grantExpiresAt } : {}),
          },
          deviceId: parsed.data.deviceId,
          ...(parsed.data.deviceLabel ? { deviceLabel: parsed.data.deviceLabel } : {}),
          ...(parsed.data.platform
            ? { platform: parsed.data.platform as NotificationPlatform }
            : {}),
          maxBindingsPerOwner: maxCapabilityBindings,
          now: clock.now(),
        });
        if (!reg.ok) {
          return Response.json(
            { error: reg.code, activeCount: reg.activeCount, cap: reg.cap },
            { status: 409 },
          );
        }
        return Response.json({
          bindingId: reg.binding.id,
          provider: reg.endpoint.provider,
          deviceId: reg.binding.deviceId,
          status: reg.binding.status,
          createdAt: reg.binding.createdAt.toString(),
        });
      }

      // /capability/targets/revoke
      const parsed = CapabilityRevokeInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const verified = await options.capabilityVerifier.verifyCapabilityProof({
        capabilityScope: parsed.data.capabilityScope,
        operation: 'revoke',
        audience: appOrigin,
        proof: parsed.data.proof,
        nonce: parsed.data.nonce,
        bindingId: parsed.data.bindingId,
        now: clock.now(),
      });
      if (!verified.valid) {
        return Response.json({ error: 'FORBIDDEN', reason: verified.reason }, { status: 403 });
      }
      const existing = await stores.targets.getBindingById(
        verified.tenantKey,
        parsed.data.bindingId,
      );
      if (
        !existing ||
        existing.owner.type !== 'capability' ||
        existing.owner.capabilityScope !== parsed.data.capabilityScope ||
        existing.owner.grantId !== verified.grantId
      ) {
        return Response.json({ revoked: false });
      }
      const rev = await stores.targets.revokeBinding(verified.tenantKey, existing.id, clock.now());
      return Response.json({ revoked: rev.revoked });
    }

    // ── Operator Routes (Authenticated + Scoped + Tenant-Pinned, B4) ──────
    if (method === 'GET' && basePath === '/operator/ledger') {
      const auth = await requireAuth(request, 'notifications:inspect');
      if (!auth.ok) return auth.response;
      const parsed = ListLedgerInputSchema.safeParse({
        notificationId: url.searchParams.get('notificationId') ?? undefined,
        channel: url.searchParams.get('channel') ?? undefined,
        provider: url.searchParams.get('provider') ?? undefined,
        cursor: url.searchParams.get('cursor') ?? undefined,
        limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined,
      });
      if (!parsed.success) return validationError(parsed.error.issues);
      const page = await stores.ledger.listAttempts({
        // Strictly pinned to authenticated operator's tenantKey (never query string!)
        tenantKey: auth.tenantKey,
        ...(parsed.data.notificationId ? { notificationId: parsed.data.notificationId } : {}),
        ...(parsed.data.channel ? { channel: parsed.data.channel } : {}),
        ...(parsed.data.provider ? { provider: parsed.data.provider } : {}),
        cursor: parsed.data.cursor,
        limit: parsed.data.limit ?? 50,
      });
      return Response.json({
        entries: page.entries.map((e) => ({ ...e, recordedAt: e.recordedAt.toString() })),
        nextCursor: page.nextCursor ?? null,
      });
    }

    if (method === 'POST' && basePath === '/operator/simulate-window') {
      const auth = await requireAuth(request, 'notifications:inspect');
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = SimulateWindowInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      let nowInstant: Temporal.Instant;
      let expiresAtInstant: Temporal.Instant | undefined;
      try {
        nowInstant = Temporal.Instant.from(parsed.data.atIso);
        expiresAtInstant = parsed.data.expiresAtIso
          ? Temporal.Instant.from(parsed.data.expiresAtIso)
          : undefined;
      } catch {
        return validationError([{ message: 'Invalid ISO-8601 instant in simulate-window.' }]);
      }
      const evalRes = evaluateDeliveryWindow({
        now: nowInstant,
        schedules: parsed.data.openIntervals
          ? [{
            timeZone: parsed.data.timeZone,
            openIntervals: parsed.data.openIntervals.map((i) => ({
              dayOfWeek: i.dayOfWeek as 1 | 2 | 3 | 4 | 5 | 6 | 7,
              startTime: i.startTime,
              endTime: i.endTime,
            })),
          }]
          : [],
        ...(expiresAtInstant
          ? { expiresAt: expiresAtInstant }
          : parsed.data.ttlSeconds
          ? { expiresAt: nowInstant.add({ seconds: parsed.data.ttlSeconds }) }
          : {}),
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

    if (method === 'POST' && basePath === '/operator/send-test') {
      const auth = await requireAuth(request, 'notifications:test:send');
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = OperatorSendTestInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const binding = await stores.targets.getBindingById(auth.tenantKey, parsed.data.bindingId);
      if (!binding || binding.status !== 'active') {
        return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      }
      const endpoint = await stores.targets.getEndpointById(auth.tenantKey, binding.endpointId);
      const provider = endpoint ? providerMap.get(endpoint.provider) : undefined;
      if (!endpoint || !provider) {
        return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
      }
      if (parsed.data.dryRun) {
        return Response.json({
          status: 'suppressed',
          provider: endpoint.provider,
          reasonCode: 'dry_run',
        });
      }
      const now = clock.now();
      const outcome = await provider.sendUnknown({
        deliveryId: `optest_${crypto.randomUUID().replaceAll('-', '')}`,
        idempotencyKey: `optest_${crypto.randomUUID().replaceAll('-', '')}`,
        address: endpoint.address,
        endpointGeneration: endpoint.generation,
        credentialVersion: endpoint.credentialVersion,
        payload: {
          mode: 'declarative',
          title: 'Operator test push',
          body: 'Diagnostic push verified from NetScript Inspector.',
          navigate: '/',
        },
        ttlSeconds: 300,
        effectiveDeadline: now.add({ seconds: 300 }),
        urgency: 'high',
      });
      return Response.json({
        status: outcome.status,
        provider: endpoint.provider,
        ...('httpStatus' in outcome && outcome.httpStatus !== undefined
          ? { httpStatus: outcome.httpStatus }
          : {}),
      });
    }

    // ── Internal Dispatch & Topics Routes (Scope-Guarded) ─────────────────
    if (method === 'POST' && basePath === '/dispatch') {
      const auth = await requireAuth(request, 'notifications:send');
      if (!auth.ok) return auth.response;
      if (!options.gateway) {
        return Response.json(
          { error: 'UNAVAILABLE', message: 'Notification gateway not configured.' },
          { status: 503 },
        );
      }
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = DispatchInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      const receipt = await options.gateway.send({
        kind: parsed.data.kind,
        idempotencyKey: parsed.data.idempotencyKey,
        recipient: parsed.data.recipient as NotificationRecipient,
        ...(parsed.data.channels ? { channels: parsed.data.channels } : {}),
        ...(parsed.data.locale ? { locale: parsed.data.locale } : {}),
        payload: parsed.data.payload as JsonObject,
      });
      return Response.json(receipt);
    }

    if (method === 'POST' && basePath === '/topics') {
      const auth = await requireAuth(request, 'notifications:topics:write');
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = UpsertTopicInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      await stores.topics.upsertTopic(
        { tenantKey: auth.tenantKey, topicKey: parsed.data.topicKey, label: parsed.data.label },
        clock.now(),
      );
      return Response.json({ ok: true, updated: 1 });
    }

    if (
      method === 'POST' && (basePath === '/topics/subscribe' || basePath === '/topics/unsubscribe')
    ) {
      const auth = await requireAuth(request, 'notifications:topics:write');
      if (!auth.ok) return auth.response;
      const json = await readJsonBody(request);
      if (!json.ok) return json.response;
      const parsed = TopicMemberInputSchema.safeParse(json.data);
      if (!parsed.success) return validationError(parsed.error.issues);
      if (basePath === '/topics/subscribe') {
        await stores.topics.subscribe(
          auth.tenantKey,
          parsed.data.topicKey,
          { type: 'principal', principalId: parsed.data.principalId },
          clock.now(),
        );
      } else {
        await stores.topics.unsubscribe(
          auth.tenantKey,
          parsed.data.topicKey,
          { type: 'principal', principalId: parsed.data.principalId },
        );
      }
      return Response.json({ ok: true, updated: 1 });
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
  const { kv } = await openNotificationsKvStore({ env });
  const providers = resolveConfiguredProvidersFromEnv(env, clock, appOrigin);
  const handle = createNotificationsServiceHandler({ kv, clock, providers, appOrigin });
  Deno.serve({ port }, handle.fetch);
}
