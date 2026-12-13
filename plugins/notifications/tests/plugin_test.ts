import { assert, assertEquals } from '@std/assert';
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
import { createNotificationsServiceHandler } from '../services/src/main.ts';
import { createNotificationsProcessorRuntime } from '../processor/src/main.ts';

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

Deno.test('services HTTP handler: health, describe, auth-guarded inbox, and DST window simulator', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const service = createNotificationsServiceHandler({ clock });

  const health = await service.fetch(new Request('http://notifications.local/health'));
  assertEquals(health.status, 200);
  const healthBody = await health.json() as { status: string; ready: boolean };
  assertEquals(healthBody.ready, true);

  // Unauthenticated inbox request returns 401
  const unauth = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/inbox'),
  );
  assertEquals(unauth.status, 401);

  // Authenticated inbox request succeeds
  const authInbox = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/inbox', {
      headers: { 'x-netscript-principal-id': 'user-1' },
    }),
  );
  assertEquals(authInbox.status, 200);
  const inboxData = await authInbox.json() as { items: unknown[] };
  assertEquals(inboxData.items.length, 0);

  // Operator DST window simulator
  const sim = await service.fetch(
    new Request('http://notifications.local/api/v1/notifications/operator/simulate-window', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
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

Deno.test('background processor runtime: serves /health 503 starting -> 200 ready -> 503 draining', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const runtime = createNotificationsProcessorRuntime({ clock });

  const beforeStart = runtime.fetchHealth(new Request('http://proc.local/health'));
  assertEquals(beforeStart.status, 503);

  runtime.start(60_000);
  try {
    const whileReady = runtime.fetchHealth(new Request('http://proc.local/health'));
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

  const afterStop = runtime.fetchHealth(new Request('http://proc.local/health'));
  assertEquals(afterStop.status, 503);
});
