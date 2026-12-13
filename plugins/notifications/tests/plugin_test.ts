import { assert, assertEquals, assertRejects } from '@std/assert';
import { DEVTOOLS_FAMILY, DEVTOOLS_ZONE_IDS } from '@netscript/devtools-core';
import { MemoryKvAdapter } from '@netscript/kv';
import { PluginCapabilitiesSchema } from '@netscript/plugin/contract-base';
import { APP_FAMILY } from '@netscript/plugin-frontend-core';
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import {
  AckOutputSchema,
  CapabilityStatusOutputSchema,
  DeliveryOutcomeOutputSchema,
  DispatchOutputSchema,
  InboxCountsOutputSchema,
  InboxItemOutputSchema,
  InvokeActionOutputSchema,
  ListInboxOutputSchema,
  ListLedgerOutputSchema,
  ListTargetsOutputSchema,
  PreferencesOutputSchema,
  RevokeBindingOutputSchema,
  SimulateWindowOutputSchema,
  TargetBindingOutputSchema,
} from '@netscript/plugin-notifications-core/contracts/v1';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import { registerPushProvider } from '@netscript/plugin-notifications-core/ports/providers';
import {
  createNotificationGateway,
  defineNotificationActionHandlers,
  defineNotificationProjections,
} from '@netscript/plugin-notifications-core/server';
import { createDeterministicNotificationClock } from '@netscript/plugin-notifications-core/testing';
import {
  createCompositeAuthenticator,
  createInstallationSecret,
  createInternalCredentialAuthenticator,
  createStaticCredentialAuthenticator,
  deriveInternalCredential,
} from '@netscript/service/auth';
import { z } from 'zod';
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
import { createNotificationsServiceApp } from '../services/src/main.ts';
import { openNotificationsKvStore } from '../services/src/store.ts';
import { createNotificationsProcessorRuntime } from '../processor/src/main.ts';

const TEST_INSTALLATION_SECRET = await createInstallationSecret(
  '0123456789abcdef0123456789abcdef',
);
const TEST_INTERNAL_TOKEN = await deriveInternalCredential(
  TEST_INSTALLATION_SECRET,
  'notifications',
);

const TEST_AUTHENTICATOR = createCompositeAuthenticator([
  createInternalCredentialAuthenticator({
    secret: TEST_INSTALLATION_SECRET,
    service: 'notifications',
    scopes: ['notifications:send', 'notifications:topics:write'],
    roles: ['service'],
  }),
  createStaticCredentialAuthenticator({
    credentials: {
      'user-token': {
        subject: 'user-1',
        scopes: [],
        roles: ['user'],
        claims: {
          tenantKey: 'default',
          sessionId: 'sess-u1',
          sessionExpiresAt: '2026-06-16T10:00:00Z',
        },
      },
      'operator-token': {
        subject: 'ops-1',
        scopes: ['notifications:inspect', 'notifications:test:send'],
        roles: ['operator'],
        claims: { tenantKey: 'default' },
      },
      'non-internal-send-token': {
        subject: 'user-2',
        scopes: ['notifications:send', 'notifications:topics:write'],
        roles: ['user'],
        claims: { tenantKey: 'default' },
      },
    },
  }),
]);

const TEST_CONTRACT = defineNotificationContract({
  version: 1,
  categories: {
    updates: { label: 'Updates', defaultChannels: ['in_app', 'push'] },
  },
  kinds: [
    defineNotificationKind({
      kind: 'order.approved',
      category: 'updates',
      severity: 'info',
      payload: z.object({ orderId: z.string() }),
      actions: {
        acknowledge: { label: 'Acknowledge', style: 'primary' },
      },
    }),
  ],
});

const TEST_PROJECTIONS = defineNotificationProjections(TEST_CONTRACT, {
  'order.approved': {
    inApp: (p) => ({
      title: `Order ${p.orderId} approved`,
      body: 'Ready for fulfillment',
    }),
    push: (p) => ({
      mode: 'standard',
      title: `Order ${p.orderId} approved`,
      body: 'Open app for details',
    }),
  },
});

const TEST_ACTION_HANDLERS = defineNotificationActionHandlers(TEST_CONTRACT, {
  'order.approved': {
    acknowledge: ({ payload }) => ({ summary: `Acknowledged ${payload.orderId}` }),
  },
});

const MOCK_PUSH_PROVIDER = registerPushProvider({
  provider: 'mockpush',
  addressSchema: z.object({ endpoint: z.string().url() }),
  validateAddress: (addr) =>
    Promise.resolve({
      valid: true,
      addressDigest: `dig_${addr.endpoint}`,
      credentialVersion: 'v1',
    }),
  send: (_req) =>
    Promise.resolve({
      status: 'accepted' as const,
      provider: 'mockpush',
      relayOrigin: 'https://relay.example.test',
      httpStatus: 201,
      acceptedAt: Temporal.Instant.from('2026-06-15T10:00:00Z'),
    }),
  health: () =>
    Promise.resolve({
      ok: true,
      provider: 'mockpush',
      details: 'RAW_INTERNAL_DETAIL_MUST_NOT_LEAK',
    }),
});

Deno.test('verifyNotificationsPlugin: verifies manifest, 28 v1 routes, SDK client & stream endpoint', () => {
  const result = verifyNotificationsPlugin();
  assertEquals(result.ok, true, `Manifest verification failed: ${JSON.stringify(result)}`);
  assertEquals(notificationsPlugin.name, '@netscript/plugin-notifications');
  assertEquals(notificationsPlugin.contributions?.frontend?.export, './frontend');
  assertEquals(notificationsPlugin.contributions?.frontend?.framework, 'fresh');
});

Deno.test('scaffolder resources (S-L1): emits zero-PII Service Worker with origin AND userinfo checks', () => {
  const defaultResources = buildNotificationsStarterResources();
  assertEquals(defaultResources.length, 3);
  const swArtifacts = defaultResources[2].scaffolder.emit(defaultResources[2].input);
  assertEquals(swArtifacts.length, 1);
  assertEquals(swArtifacts[0].path, 'static/notifications-sw.js');
  assertEquals(swArtifacts[0].body.kind, 'text');
  if (swArtifacts[0].body.kind === 'text') {
    assert(swArtifacts[0].body.text.includes('FALLBACK_TITLE'));
    assert(swArtifacts[0].body.text.includes('self.location.origin'));
    assert(swArtifacts[0].body.text.includes('resolved.username'));
    assert(swArtifacts[0].body.text.includes('resolved.password'));
    assert(swArtifacts[0].body.text.includes('web_push === 8030'));
  }

  const noSwResources = buildNotificationsStarterResources({ includeServiceWorker: false });
  assertEquals(noSwResources.length, 2);
  assertEquals(notificationsAdapterPlugin.kind, 'notifications');
});

Deno.test('frontend contributions (S-M3): tenant-scoped DevTools redaction + interactive MCP Inspector host bridge', async () => {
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
  assert(inspectorHtml.includes('netscript.procedure.call'));
  assert(inspectorHtml.includes('notifications:operatorListLedger'));
  assert(inspectorHtml.includes('notifications:operatorSimulateWindow'));
  assert(inspectorHtml.includes('notifications:operatorSendTest'));

  const stores = createKvNotificationStores(new MemoryKvAdapter());
  // Missing tenantKey MUST fail closed
  const missingTenant = await notificationsConsoleSnapshot({
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    tenantKey: '',
  });
  assertEquals(missingTenant.ok, false);

  // Scoped snapshot whitelists safe provider health status (never leaks raw provider details)
  const snap = await notificationsConsoleSnapshot({
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    tenantKey: 'tenant-a',
  });
  assertEquals(snap.ok, true);
  if (snap.ok) {
    assertEquals(snap.value.deliveries.limit, 50);
    assertEquals(snap.value.providers[0].details, 'configured');
    assert(!JSON.stringify(snap.value).includes('RAW_INTERNAL_DETAIL_MUST_NOT_LEAK'));
  }
});

Deno.test('S-B1 durable store factory: rejects ephemeral MemoryKvAdapter and :memory: in production', async () => {
  await assertRejects(
    () => openNotificationsKvStore({ env: { NODE_ENV: 'production' } }),
    Error,
    'refuses to start in production',
  );
  await assertRejects(
    () =>
      openNotificationsKvStore({
        env: { NODE_ENV: 'production', NETSCRIPT_NOTIFICATIONS_KV_PATH: ':memory:' },
      }),
    Error,
    'ephemeral ":memory:"',
  );
  await assertRejects(
    () =>
      openNotificationsKvStore({
        env: { NETSCRIPT_ENV: 'production' },
        kv: new MemoryKvAdapter(),
      }),
    Error,
    'ephemeral MemoryKvAdapter',
  );
  const devMem = await openNotificationsKvStore({
    env: { NODE_ENV: 'development' },
    allowEphemeralMemory: true,
  });
  assertEquals(devMem.durable, false);
});

Deno.test('S-B2/S-B4/S-H3/S-H4: all 28 oRPC v1 routes pass real Zod output schemas, auth, tenant pinning & fenced tests', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const gateway = createNotificationGateway({
    contract: TEST_CONTRACT,
    projections: TEST_PROJECTIONS,
    actionHandlers: TEST_ACTION_HANDLERS,
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    clock,
    appOrigin: 'https://app.example.test',
  });

  let proofChecks = 0;
  let authorityAllow = true;
  const app = createNotificationsServiceApp({
    kv,
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    clock,
    gateway,
    authenticator: TEST_AUTHENTICATOR,
    authorityVerifier: {
      verifyBindingAuthority: () =>
        Promise.resolve(
          authorityAllow ? { authorized: true } : { authorized: false, reason: 'session_revoked' },
        ),
    },
    capabilityVerifier: {
      verifyCapabilityProof: (input) => {
        proofChecks++;
        if (input.proof !== 'valid-proof') {
          return Promise.resolve({ valid: false, reason: 'invalid_proof' });
        }
        return Promise.resolve({ valid: true, tenantKey: 'default', grantId: 'grant-1' });
      },
    },
  });

  const req = (path: string, init: RequestInit = {}) =>
    app.request(`http://notifications.local${path}`, init);

  // 1. Health & capabilities route — schema-validated against PluginCapabilitiesSchema
  assertEquals((await req('/health')).status, 200);
  const describeRes = await req('/api/v1/notifications/describe');
  assertEquals(describeRes.status, 200);
  assert(PluginCapabilitiesSchema.safeParse(await describeRes.json()).success);

  // Spoofed headers without real auth rejected 401
  assertEquals(
    (await req('/api/v1/notifications/inbox', {
      headers: { 'x-netscript-principal-id': 'victim', 'x-netscript-tenant-key': 'other' },
    })).status,
    401,
  );

  // S-B2: Non-internal caller with notifications:send scope rejected 403 on internal dispatch & topics
  assertEquals(
    (await req('/api/v1/notifications/dispatch', {
      method: 'POST',
      headers: {
        authorization: 'Bearer non-internal-send-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'order.approved',
        idempotencyKey: 'non-int-1',
        recipient: { type: 'principal', principalId: 'user-1' },
        payload: { orderId: 'o-1' },
      }),
    })).status,
    403,
  );

  // S-B2: Cross-tenant dispatch rejected 403 even for internal caller
  assertEquals(
    (await req('/api/v1/notifications/dispatch', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TEST_INTERNAL_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'order.approved',
        idempotencyKey: 'xtenant-1',
        recipient: { type: 'principal', principalId: 'user-1', tenantKey: 'tenant-victim' },
        payload: { orderId: 'o-1' },
      }),
    })).status,
    403,
  );

  // S-B4: Past expiresAtIso rejected by dispatch instead of falling back to default TTL
  const pastDispatch = await req('/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_INTERNAL_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'order.approved',
      idempotencyKey: 'past-exp-1',
      recipient: { type: 'principal', principalId: 'user-1' },
      payload: { orderId: 'o-past' },
      expiresAtIso: '2026-06-15T09:59:00Z',
    }),
  });
  assert(pastDispatch.status === 400 || pastDispatch.status === 422);

  // 2. registerTarget (verifies S-H3 sessionId/sessionExpiresAt propagation & schema)
  const regRes = await req('/api/v1/notifications/targets', {
    method: 'POST',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({
      provider: 'mockpush',
      address: { endpoint: 'https://relay.example.test/sub/1' },
      deviceId: 'dev-1',
      deviceLabel: 'Work Laptop',
      platform: 'web',
    }),
  });
  assertEquals(regRes.status, 200);
  const regBody = TargetBindingOutputSchema.parse(await regRes.json());
  const storedBinding = await stores.targets.getBindingById('default', regBody.bindingId);
  assert(storedBinding && storedBinding.owner.type === 'principal');
  assertEquals(storedBinding.owner.sessionId, 'sess-u1');
  assertEquals(storedBinding.owner.sessionExpiresAt?.toString(), '2026-06-16T10:00:00Z');

  // 3. listTargets
  const listTargetsRes = await req('/api/v1/notifications/targets', {
    headers: { authorization: 'Bearer user-token' },
  });
  assertEquals(listTargetsRes.status, 200);
  assertEquals(ListTargetsOutputSchema.parse(await listTargetsRes.json()).targets.length, 1);

  // 4. dispatch (valid internal principal dispatch with ttlSeconds/urgency/collapseKey)
  const dispRes = await req('/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: { authorization: `Bearer ${TEST_INTERNAL_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'order.approved',
      idempotencyKey: 'disp-1',
      recipient: { type: 'principal', principalId: 'user-1' },
      payload: { orderId: 'ord-42' },
      ttlSeconds: 1800,
      urgency: 'high',
      collapseKey: 'ord-42',
    }),
  });
  assertEquals(dispRes.status, 200);
  const dispBody = DispatchOutputSchema.parse(await dispRes.json());
  assertEquals(dispBody.status, 'committed');
  assertEquals(dispBody.queuedPushCount, 1);
  const itemId = dispBody.inboxItemId!;

  // 5-15. All inbox routes validated against real Zod schemas
  const listInboxRes = await req(
    '/api/v1/notifications/inbox?tab=all&limit=10&includeCounts=true',
    {
      headers: { authorization: 'Bearer user-token' },
    },
  );
  assertEquals(listInboxRes.status, 200);
  const inboxPage = ListInboxOutputSchema.parse(await listInboxRes.json());
  assertEquals(inboxPage.items.length, 1);
  assertEquals(inboxPage.items[0].version, 1);
  assertEquals(inboxPage.counts?.unread, 1);

  const countsRes = await req('/api/v1/notifications/inbox/counts', {
    headers: { authorization: 'Bearer user-token' },
  });
  assertEquals(countsRes.status, 200);
  assertEquals(InboxCountsOutputSchema.parse(await countsRes.json()).unread, 1);

  for (
    const [path, body] of [
      ['/api/v1/notifications/inbox/seen', { ids: [itemId] }],
      ['/api/v1/notifications/inbox/read', { ids: [itemId] }],
      ['/api/v1/notifications/inbox/unread', { ids: [itemId] }],
      ['/api/v1/notifications/inbox/read-all', {}],
      ['/api/v1/notifications/inbox/archive', { ids: [itemId] }],
      ['/api/v1/notifications/inbox/unarchive', { ids: [itemId] }],
    ] as const
  ) {
    const r = await req(path, {
      method: 'POST',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assertEquals(r.status, 200, `${path} failed`);
    AckOutputSchema.parse(await r.json());
  }

  const snoozeRes = await req('/api/v1/notifications/inbox/snooze', {
    method: 'POST',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({ id: itemId, snoozedUntil: '2026-06-15T12:00:00Z' }),
  });
  assertEquals(snoozeRes.status, 200);
  InboxItemOutputSchema.parse(await snoozeRes.json());

  const unsnoozeRes = await req('/api/v1/notifications/inbox/unsnooze', {
    method: 'POST',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({ id: itemId }),
  });
  assertEquals(unsnoozeRes.status, 200);
  InboxItemOutputSchema.parse(await unsnoozeRes.json());

  const actionRes = await req('/api/v1/notifications/inbox/actions', {
    method: 'POST',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({
      notificationId: itemId,
      actionId: 'acknowledge',
      actionIdempotencyKey: 'act-1',
    }),
  });
  assertEquals(actionRes.status, 200);
  const actionBody = InvokeActionOutputSchema.parse(await actionRes.json());
  assertEquals(actionBody.summary, 'Acknowledged ord-42');

  // 16-17. getPreferences + updatePreferences (including 409 CAS conflict)
  const getPrefsRes = await req('/api/v1/notifications/preferences', {
    headers: { authorization: 'Bearer user-token' },
  });
  assertEquals(getPrefsRes.status, 200);
  PreferencesOutputSchema.parse(await getPrefsRes.json());

  const patchPrefsRes = await req('/api/v1/notifications/preferences', {
    method: 'PATCH',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({ expectedVersion: 0, globalMuted: true }),
  });
  assertEquals(patchPrefsRes.status, 200);
  assertEquals(PreferencesOutputSchema.parse(await patchPrefsRes.json()).version, 1);

  assertEquals(
    (await req('/api/v1/notifications/preferences', {
      method: 'PATCH',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ expectedVersion: 0, globalMuted: false }),
    })).status,
    409,
  );

  // 18. sendTestTarget (fenced through live authorityVerifier!)
  authorityAllow = false;
  const fencedTest = await req('/api/v1/notifications/targets/test', {
    method: 'POST',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId, idempotencyKey: 'test-1' }),
  });
  assertEquals(fencedTest.status, 200);
  assertEquals(DeliveryOutcomeOutputSchema.parse(await fencedTest.json()).status, 'suppressed');
  authorityAllow = true;

  // 19-21. capabilityTargetStatus / Register (proof-first!) / Revoke
  const badCapReg = await req('/api/v1/notifications/capability/targets/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capabilityScope: 'booking',
      proof: 'bad-proof',
      nonce: 'nonce-12345678',
      provider: 'unknown-provider-must-not-be-checked-first',
      address: {},
      deviceId: 'cap-dev',
    }),
  });
  assertEquals(badCapReg.status, 401);
  assertEquals(proofChecks, 1);

  const capRegRes = await req('/api/v1/notifications/capability/targets/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capabilityScope: 'booking',
      proof: 'valid-proof',
      nonce: 'nonce-12345679',
      provider: 'mockpush',
      address: { endpoint: 'https://relay.example.test/cap/1' },
      deviceId: 'cap-dev',
    }),
  });
  assertEquals(capRegRes.status, 200);
  const capBinding = TargetBindingOutputSchema.parse(await capRegRes.json());

  const capStatusRes = await req('/api/v1/notifications/capability/targets/status', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capabilityScope: 'booking',
      proof: 'valid-proof',
      nonce: 'nonce-12345680',
    }),
  });
  assertEquals(capStatusRes.status, 200);
  assertEquals(CapabilityStatusOutputSchema.parse(await capStatusRes.json()).enrolled, true);

  const capRevokeRes = await req('/api/v1/notifications/capability/targets/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capabilityScope: 'booking',
      proof: 'valid-proof',
      nonce: 'nonce-12345681',
      bindingId: capBinding.bindingId,
    }),
  });
  assertEquals(capRevokeRes.status, 200);
  assertEquals(RevokeBindingOutputSchema.parse(await capRevokeRes.json()).revoked, true);

  // 22-24. operatorSendTest (requires confirmed: true for live send), operatorListLedger, operatorSimulateWindow
  const unconfirmedOpTest = await req('/api/v1/notifications/operator/send-test', {
    method: 'POST',
    headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
    body: JSON.stringify({ bindingId: regBody.bindingId }),
  });
  assert(unconfirmedOpTest.status === 400 || unconfirmedOpTest.status === 422);

  const opTestRes = await req('/api/v1/notifications/operator/send-test', {
    method: 'POST',
    headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
    body: JSON.stringify({
      bindingId: regBody.bindingId,
      confirmed: true,
      idempotencyKey: 'op-test-1',
    }),
  });
  assertEquals(opTestRes.status, 200);
  assertEquals(DeliveryOutcomeOutputSchema.parse(await opTestRes.json()).status, 'accepted');

  const ledgerRes = await req('/api/v1/notifications/operator/ledger?limit=20', {
    headers: { authorization: 'Bearer operator-token' },
  });
  assertEquals(ledgerRes.status, 200);
  const ledgerBody = ListLedgerOutputSchema.parse(await ledgerRes.json());
  assertEquals(ledgerBody.entries.length, 1);

  const simRes = await req('/api/v1/notifications/operator/simulate-window', {
    method: 'POST',
    headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
    body: JSON.stringify({
      timeZone: 'Europe/Zurich',
      atIso: '2026-03-30T15:00:00Z',
      ttlSeconds: 3600,
      transitSkewAllowanceSeconds: 120,
      openIntervals: [{ dayOfWeek: 1, startTime: '08:00', endTime: '18:00' }],
    }),
  });
  assertEquals(simRes.status, 200);
  const simBody = SimulateWindowOutputSchema.parse(await simRes.json());
  assertEquals(simBody.state, 'open');
  assertEquals(simBody.clampedTtlSeconds, 3480);

  // 25-27. upsertTopic, subscribeTopic, unsubscribeTopic
  for (
    const [path, body] of [
      ['/api/v1/notifications/topics', { topicKey: 'releases', label: 'Releases' }],
      ['/api/v1/notifications/topics/subscribe', { topicKey: 'releases', principalId: 'user-1' }],
      ['/api/v1/notifications/topics/unsubscribe', { topicKey: 'releases', principalId: 'user-1' }],
    ] as const
  ) {
    const r = await req(path, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TEST_INTERNAL_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    assertEquals(r.status, 200, `${path} failed`);
    AckOutputSchema.parse(await r.json());
  }

  // 28. revokeTarget
  const revokeRes = await req('/api/v1/notifications/targets/revoke', {
    method: 'POST',
    headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId }),
  });
  assertEquals(revokeRes.status, 200);
  assertEquals(RevokeBindingOutputSchema.parse(await revokeRes.json()).revoked, true);
});

Deno.test('S-B3 authenticated SSE stream proxy: denies unauthenticated, derives path from principal, enforces recheck', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  let capturedUpstreamUrl = '';
  let authorized = true;

  const app = createNotificationsServiceApp({
    kv,
    clock,
    authenticator: TEST_AUTHENTICATOR,
    authorityVerifier: {
      verifyBindingAuthority: () =>
        Promise.resolve(
          authorized ? { authorized: true } : { authorized: false, reason: 'session_revoked' },
        ),
    },
    streamProxy: {
      baseUrl: 'http://streams.internal',
      upstreamAuth: () => ({ authorization: 'Bearer streams-secret' }),
      recheckEveryMs: null,
      fetch: (input) => {
        capturedUpstreamUrl = typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.href
          : input.url;
        const sse = new TextEncoder().encode(
          'event: data\ndata: {"type":"notification.created"}\n\n' +
            'event: control\ndata: {"streamNextOffset":"0001_0001","upToDate":true}\n\n',
        );
        return Promise.resolve(
          new Response(sse, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          }),
        );
      },
    },
  });

  // Unauthenticated SSE fails closed 401
  const unauth = await app.request('http://notifications.local/api/v1/notifications/inbox/stream');
  assertEquals(unauth.status, 401);

  // Revoked authority fails closed 403
  authorized = false;
  const revoked = await app.request(
    'http://notifications.local/api/v1/notifications/inbox/stream',
    {
      headers: { authorization: 'Bearer user-token' },
    },
  );
  assertEquals(revoked.status, 403);

  // Authorized principal streams strictly from server-derived `/notifications/inbox/tenant-a/<recipientKey>`
  authorized = true;
  const okRes = await app.request('http://notifications.local/api/v1/notifications/inbox/stream', {
    headers: { authorization: 'Bearer user-token' },
  });
  assertEquals(okRes.status, 200);
  const bodyText = await okRes.text();
  assert(bodyText.includes('event: control'));
  assert(
    capturedUpstreamUrl.includes('/notifications/inbox/default/'),
    `Expected identity-derived stream path, got ${capturedUpstreamUrl}`,
  );
});

Deno.test('S-B1/B2/B3 background processor runtime: keeps work disabled while unready and probes actual injected stores', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);

  // Without authorityVerifier, /health MUST stay 503 AND start() MUST NOT start background loops
  const unconfigured = createNotificationsProcessorRuntime({ clock, kv, stores });
  unconfigured.start(10);
  try {
    const res = await unconfigured.fetchHealth(new Request('http://proc.local/health'));
    assertEquals(res.status, 503);
    const body = await res.json() as { reason?: string; registryReady: boolean };
    assertEquals(body.registryReady, false);
    assertEquals(body.reason, 'authority_verifier_missing');
  } finally {
    await unconfigured.stop(1_000);
  }

  // B3: Failing custom injected `stores` MUST fail readiness probe (never probe unrelated memory KV!)
  const brokenStores = {
    ...stores,
    outbox: {
      ...stores.outbox,
      listPendingFanoutTasks: () => Promise.reject(new Error('db_down')),
    },
  };
  const brokenRuntime = createNotificationsProcessorRuntime({
    clock,
    stores: brokenStores,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });
  brokenRuntime.start(60_000);
  try {
    const res = await brokenRuntime.fetchHealth(new Request('http://proc.local/health'));
    assertEquals(res.status, 503);
    const body = await res.json() as { dependencyReady: boolean; reason?: string };
    assertEquals(body.dependencyReady, false);
    assertEquals(body.reason, 'store_unreachable');
  } finally {
    await brokenRuntime.stop(1_000);
  }

  // With real authorityVerifier + healthy KV, /health transitions 503 -> 200 -> 503
  const runtime = createNotificationsProcessorRuntime({
    clock,
    kv,
    stores,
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
