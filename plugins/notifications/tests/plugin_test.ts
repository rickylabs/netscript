import { assert, assertEquals, assertRejects } from '@std/assert';
import { DEVTOOLS_FAMILY, DEVTOOLS_ZONE_IDS } from '@netscript/devtools-core';
import { APP_FAMILY } from '@netscript/plugin-frontend-core';
import { MemoryKvAdapter } from '@netscript/kv';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import { createDeterministicNotificationClock } from '@netscript/plugin-notifications-core/testing';
import { notificationsPlugin, verifyNotificationsPlugin } from '../mod.ts';
import {
  buildNotificationsStarterResources,
  notificationsAdapterPlugin,
} from '../src/adapter/plugin.ts';
import {
  frontendEnvelopes,
  notificationsAppEnvelope,
  notificationsDevToolsEnvelope,
  notificationsInspectorResource,
} from '../frontend/mod.ts';
import inspectorHtml from '../frontend/inspector-html.ts';
import { notificationsConsoleSnapshot } from '../frontend/procedures.ts';
import {
  createNotificationsServiceHandler,
  type NotificationsServiceAuthPort,
} from '../services/src/main.ts';
import { openNotificationsKvStore } from '../services/src/store.ts';
import { createNotificationsProcessorRuntime } from '../processor/src/main.ts';

const TEST_AUTHENTICATOR: NotificationsServiceAuthPort = {
  authenticate: (request) => {
    const token = request.headers.get('authorization');
    if (token === 'Bearer user-token') {
      return Promise.resolve({
        authenticated: true,
        principalId: 'user-1',
        tenantKey: 'tenant-a',
        scopes: [],
      });
    }
    if (token === 'Bearer operator-token') {
      return Promise.resolve({
        authenticated: true,
        principalId: 'ops-1',
        tenantKey: 'tenant-a',
        scopes: ['notifications:inspect', 'notifications:test:send'],
      });
    }
    return Promise.resolve({ authenticated: false });
  },
};

Deno.test('verifyNotificationsPlugin: passes official manifest verification', () => {
  const result = verifyNotificationsPlugin();
  assertEquals(result.ok, true, `Manifest verification failed: ${JSON.stringify(result)}`);
  assertEquals(notificationsPlugin.name, '@netscript/plugin-notifications');
  assertEquals(notificationsPlugin.contributions?.frontend?.export, './frontend');
  assertEquals(notificationsPlugin.contributions?.frontend?.framework, 'fresh');
});

Deno.test('scaffolder resources: emits starter contract & zero-PII Service Worker with opt-out', () => {
  const defaultResources = buildNotificationsStarterResources();
  assertEquals(defaultResources.length, 3);
  const swArtifacts = defaultResources[2].scaffolder.emit(defaultResources[2].input);
  assertEquals(swArtifacts.length, 1);
  assertEquals(swArtifacts[0].path, 'static/notifications-sw.js');
  assertEquals(swArtifacts[0].body.kind, 'text');
  if (swArtifacts[0].body.kind === 'text') {
    assert(swArtifacts[0].body.text.includes('FALLBACK_TITLE'));
    assert(swArtifacts[0].body.text.includes('self.location.origin'));
    assert(swArtifacts[0].body.text.includes('web_push === 8030'));
  }

  const noSwResources = buildNotificationsStarterResources({ includeServiceWorker: false });
  assertEquals(noSwResources.length, 2);
  assertEquals(notificationsAdapterPlugin.kind, 'notifications');
});

Deno.test('frontend contributions: read-only DevTools + authorized MCP App inspector', async () => {
  assertEquals(frontendEnvelopes.length, 2);
  assertEquals(notificationsDevToolsEnvelope.contract, DEVTOOLS_FAMILY);
  assert((DEVTOOLS_ZONE_IDS as readonly string[]).includes('notifications.console/v1'));
  assertEquals(notificationsAppEnvelope.contract, APP_FAMILY);
  assertEquals(
    notificationsInspectorResource.resourceUri,
    'ui://netscript-notifications/inspector',
  );
  assertEquals(notificationsInspectorResource.htmlAssetExport, './mcp-apps/inspector');
  assert(inspectorHtml.startsWith('<!doctype html>'));

  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const snap = await notificationsConsoleSnapshot({ stores, providers: [] });
  assertEquals(snap.ok, true);
  if (snap.ok) {
    assertEquals(snap.value.deliveries.limit, 50);
    assertEquals(snap.value.deliveries.rows.length, 0);
  }
});

Deno.test('B1 durable store factory: refuses ephemeral memory store in production', async () => {
  await assertRejects(
    () => openNotificationsKvStore({ env: { NODE_ENV: 'production' } }),
    Error,
    'refuses to start in production',
  );
  const devStore = await openNotificationsKvStore({ env: { NODE_ENV: 'development' } });
  assertEquals(devStore.durable, false);
});

Deno.test('services HTTP handler (B4/H1/H2): fail-closed auth, operator scopes, DTO redaction & 400 validation', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const service = createNotificationsServiceHandler({
    clock,
    authenticator: TEST_AUTHENTICATOR,
  });

  // Health reports 200 when KV + authenticator configured
  const health = await service.fetch(new Request('http://notifications.local/health'));
  assertEquals(health.status, 200);
  const healthBody = await health.json() as { status: string; ready: boolean };
  assertEquals(healthBody.ready, true);

  // H1: Spoofed x-netscript-principal-id header without real auth MUST be rejected 401
  const spoofed = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/inbox', {
      headers: { 'x-netscript-principal-id': 'victim-user', 'x-netscript-tenant-key': 'other' },
    }),
  );
  assertEquals(spoofed.status, 401);

  // B4: Unauthenticated operator routes return 401; non-operator user returns 403
  const opUnauth = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/operator/ledger'),
  );
  assertEquals(opUnauth.status, 401);

  const opForbidden = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/operator/ledger', {
      headers: { authorization: 'Bearer user-token' },
    }),
  );
  assertEquals(opForbidden.status, 403);

  // Authenticated principal inbox & preferences PATCH CAS
  const authInbox = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/inbox', {
      headers: { authorization: 'Bearer user-token' },
    }),
  );
  assertEquals(authInbox.status, 200);
  const inboxData = await authInbox.json() as { items: unknown[] };
  assertEquals(inboxData.items.length, 0);

  const patchOk = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/preferences', {
      method: 'PATCH',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion: 0, globalMuted: true }),
    }),
  );
  assertEquals(patchOk.status, 200);
  const patchConflict = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/preferences', {
      method: 'PATCH',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion: 0, globalMuted: false }),
    }),
  );
  assertEquals(patchConflict.status, 409);

  // Malformed JSON returns 400 VALIDATION_ERROR (never unhandled 500)
  const badJson = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/inbox/read', {
      method: 'POST',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: '{not-valid-json',
    }),
  );
  assertEquals(badJson.status, 400);

  // Authenticated operator DST window simulator succeeds
  const sim = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/operator/simulate-window', {
      method: 'POST',
      headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        timeZone: 'Europe/Zurich',
        atIso: '2026-03-27T18:00:00Z',
        openIntervals: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }],
      }),
    }),
  );
  assertEquals(sim.status, 200);
  const simBody = await sim.json() as { state: string; nextOpenAt?: string };
  assertEquals(simBody.state, 'closed');
  assertEquals(simBody.nextOpenAt, '2026-03-30T06:00:00Z');
});

Deno.test('background processor runtime (B2/B3): refuses ready without authority verifier, probes live when configured', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');

  // B2/B3: Without authorityVerifier, /health MUST stay 503 even after start()
  const unconfigured = createNotificationsProcessorRuntime({ clock });
  unconfigured.start(60_000);
  try {
    const res = await unconfigured.fetchHealth(new Request('http://proc.local/health'));
    assertEquals(res.status, 503);
    const body = await res.json() as { reason?: string; registryReady: boolean };
    assertEquals(body.registryReady, false);
    assertEquals(body.reason, 'authority_verifier_missing');
  } finally {
    await unconfigured.stop(1_000);
  }

  // With real authorityVerifier + healthy KV, /health transitions 503 -> 200 -> 503
  const runtime = createNotificationsProcessorRuntime({
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  const beforeStart = await runtime.fetchHealth(new Request('http://proc.local/health'));
  assertEquals(beforeStart.status, 503);

  runtime.start(60_000);
  try {
    const whileReady = await runtime.fetchHealth(new Request('http://proc.local/health'));
    assertEquals(whileReady.status, 200);
    const body = await whileReady.json() as {
      state: string;
      registryReady: boolean;
      dependencyReady: boolean;
    };
    assertEquals(body.state, 'ready');
    assertEquals(body.registryReady, true);
    assertEquals(body.dependencyReady, true);
  } finally {
    await runtime.stop(1_000);
  }

  const afterStop = await runtime.fetchHealth(new Request('http://proc.local/health'));
  assertEquals(afterStop.status, 503);
});
