import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DEFAULT_TENANT_KEY } from '@netscript/plugin-notifications-core/domain/target';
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
import {
  createDeterministicNotificationClock,
  createFakePushProvider,
} from '@netscript/plugin-notifications-core/testing';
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
import { createPluginInboxDataSource } from '@netscript/plugin-notifications-core/sdk';
import { createNotificationsServiceApp } from '../services/src/main.ts';
import {
  resolveHostAuthFromEnv,
  resolveHostAuthorityVerifierFromEnv,
} from '../services/src/host-wiring.ts';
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

Deno.test('verifyNotificationsPlugin: verifies manifest, 36 v1 routes, SDK client & stream endpoint', () => {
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
  assert(inspectorHtml.includes('ui/initialize'));
  assert(inspectorHtml.includes('tools/call'));
  assert(inspectorHtml.includes('notifications:operatorListLedger'));
  assert(inspectorHtml.includes('notifications:operatorSimulateWindow'));
  assert(inspectorHtml.includes('notifications:operatorSendTest'));

  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const now = Temporal.Instant.from('2026-06-15T10:00:00Z');
  // Seed endpoints in two different tenants to verify Item 15 tenant-scoped counts
  await stores.targets.registerEndpointAndBinding({
    tenantKey: 'tenant-a',
    provider: 'mockpush',
    addressDigest: 'dig-a',
    credentialVersion: 'v1',
    address: { endpoint: 'https://push.example/a' },
    owner: { type: 'principal', principalId: 'u-a', sessionId: 's-a' },
    deviceId: 'd-a',
    maxBindingsPerOwner: 20,
    now,
  });
  await stores.targets.registerEndpointAndBinding({
    tenantKey: 'tenant-b',
    provider: 'mockpush',
    addressDigest: 'dig-b',
    credentialVersion: 'v1',
    address: { endpoint: 'https://push.example/b' },
    owner: { type: 'principal', principalId: 'u-b', sessionId: 's-b' },
    deviceId: 'd-b',
    maxBindingsPerOwner: 20,
    now,
  });
  // Missing or wildcard `*` tenantKey MUST fail closed (Item 15)
  const missingTenant = await notificationsConsoleSnapshot({
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    tenantKey: '',
  });
  assertEquals(missingTenant.ok, false);
  const wildcardTenant = await notificationsConsoleSnapshot({
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    tenantKey: '*',
  });
  assertEquals(wildcardTenant.ok, false);
  for (const badTenant of [' tenant-a ', 'tenant-a\u0001', 'tenant-a\u007f', 'tenant-a\u0085']) {
    const res = await notificationsConsoleSnapshot({
      stores,
      providers: [MOCK_PUSH_PROVIDER],
      tenantKey: badTenant,
    });
    assertEquals(res.ok, false, `Expected tenantKey ${JSON.stringify(badTenant)} to be rejected`);
  }

  // Scoped snapshot whitelists safe provider health status & isolates tenant endpoint counts
  const snap = await notificationsConsoleSnapshot({
    stores,
    providers: [MOCK_PUSH_PROVIDER],
    tenantKey: 'tenant-a',
  });
  assertEquals(snap.ok, true);
  if (snap.ok) {
    assertEquals(snap.value.deliveries.limit, 50);
    assertEquals(snap.value.providers[0].details, 'configured');
    assertEquals(snap.value.providers[0].activeEndpoints, 1);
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

Deno.test('S-B2/S-B4/S-H3/S-H4: all 28 version 1 routes pass real Zod output schemas, auth, tenant pinning & fenced tests', async () => {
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

  // B3: Failing custom injected `stores` MUST fail readiness probe (both healthCheck & outbox fallback!)
  const brokenStores = {
    ...stores,
    healthCheck: undefined,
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

Deno.test('Pass-2 Recheck (Items 1, 2, 3, 8): host ctx.kv, canonical Auth session, internal token, authority URL, strict recipient, canonical Streams SDK batch & test-send idempotency', async () => {
  // Item 1a: openNotificationsKvStore uses canonical PluginServiceContext `ctx.kv`
  const denoKv = await Deno.openKv(':memory:');
  try {
    const { DenoKvAdapter } = await import('@netscript/kv');
    const prodStore = await openNotificationsKvStore({
      env: { NODE_ENV: 'production' },
      ctx: { kv: new DenoKvAdapter(denoKv) },
    });
    assertEquals(prodStore.durable, true);
    await assertRejects(
      () =>
        openNotificationsKvStore({
          env: { NODE_ENV: 'production' },
          ctx: { kv: new MemoryKvAdapter() },
        }),
      Error,
      'ephemeral host MemoryKvAdapter',
    );
  } finally {
    denoKv.close();
  }

  // Item 1b: resolveHostAuthFromEnv parses canonical Auth `/api/v1/auth/session` AND accepts internal token
  let sessionState: 'active' | 'revoked' = 'active';
  const hostAuth = resolveHostAuthFromEnv(
    {
      NETSCRIPT_AUTH_SERVICE_URL: 'http://auth.internal',
      NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN: 'installed-internal-secret',
    },
    (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      assert(url.endsWith('/api/v1/auth/session'), `Expected canonical session path, got ${url}`);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            authenticated: true,
            session: {
              id: 'sess-canonical-1',
              userId: 'user-canonical-1',
              state: sessionState,
              expiresAt: '2027-01-01T00:00:00Z',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    },
  );

  // Item 1c: resolveHostAuthorityVerifierFromEnv NEVER uses `/health` and requires explicit authority URL
  assertEquals(
    resolveHostAuthorityVerifierFromEnv({ NETSCRIPT_AUTH_SERVICE_URL: 'http://auth.internal' }),
    undefined,
  );
  let authorityDecision = true;
  const hostVerifier = resolveHostAuthorityVerifierFromEnv(
    { NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL: 'http://authority.internal/verify' },
    () =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            authorityDecision ? { authorized: true } : { authorized: false, reason: 'revoked' },
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
  );
  assert(hostVerifier !== undefined);
  const sampleBinding = {
    id: 'b1',
    version: 1,
    tenantKey: 'default',
    endpointId: 'e1',
    endpointGeneration: 1,
    owner: { type: 'principal' as const, principalId: 'user-canonical-1' },
    deviceId: 'd1',
    status: 'active' as const,
    createdAt: Temporal.Instant.from('2026-06-15T10:00:00Z'),
    updatedAt: Temporal.Instant.from('2026-06-15T10:00:00Z'),
  };
  assertEquals(
    (await hostVerifier.verifyBindingAuthority(
      sampleBinding,
      Temporal.Instant.from('2026-06-15T10:00:00Z'),
    )).authorized,
    true,
  );
  authorityDecision = false;
  assertEquals(
    (await hostVerifier.verifyBindingAuthority(
      sampleBinding,
      Temporal.Instant.from('2026-06-15T10:00:00Z'),
    )).authorized,
    false,
  );

  // Build app WITHOUT custom gateway (verifying default gateway + hostAuth + isInternalCaller)
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  let providerSendCalls = 0;
  const countingProvider = registerPushProvider({
    provider: 'mock-push',
    addressSchema: z.object({ endpoint: z.string().url() }),
    validateAddress: (addr) =>
      Promise.resolve({
        valid: true,
        addressDigest: `dig_${addr.endpoint}`,
        credentialVersion: 'v1',
      }),
    send: () => {
      providerSendCalls++;
      return Promise.resolve({
        status: 'accepted' as const,
        provider: 'mock-push',
        httpStatus: 201,
        relayOrigin: 'https://push.example',
        acceptedAt: clock.now(),
      });
    },
    health: () => Promise.resolve({ ok: true, provider: 'mock-push', credentialId: 'vapid-count' }),
  });

  const canonicalItem = {
    id: 'ntf-sse-1',
    version: 1,
    kind: 'notification.generic',
    category: 'general',
    severity: 'info',
    title: 'Canonical batch event',
    payload: { title: 'Canonical batch event' },
    deliveredChannels: ['in_app'],
    createdAt: '2026-06-15T10:00:00Z',
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: '2026-06-15T10:00:00Z',
  };

  const app = createNotificationsServiceApp({
    kv,
    stores,
    providers: [countingProvider],
    clock,
    authenticator: hostAuth.authenticator,
    isInternalCaller: hostAuth.isInternalCaller,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
    streamProxy: {
      baseUrl: 'http://streams.internal',
      fetch: () =>
        Promise.resolve(
          new Response(
            [
              `event: data`,
              `data: ${
                JSON.stringify([
                  {
                    type: 'inbox_event',
                    key: 'ntf-sse-1',
                    headers: {
                      operation: 'upsert',
                      correlationId: 'corr-1',
                      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                    },
                    value: { type: 'notification.created', item: canonicalItem },
                  },
                ])
              }`,
              ``,
              `event: control`,
              `data: {"streamNextOffset":"0001_0001","upToDate":true}`,
              ``,
              ``,
            ].join('\n'),
            { status: 200, headers: { 'content-type': 'text/event-stream' } },
          ),
        ),
    },
  });

  // Installed internal token succeeds with default gateway (200, NOT 403!)
  const dispatchOk = await app.request('http://notifications.local/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: {
      authorization: 'Bearer installed-internal-secret',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      kind: 'notification.generic',
      recipient: { type: 'principal', principalId: 'user-canonical-1' },
      payload: { title: 'Default gateway works!' },
      idempotencyKey: 'default-gw-1',
    }),
  });
  assertEquals(dispatchOk.status, 200);

  // Item 2: Extra cross-variant field on DispatchRecipientSchema MUST fail validation (400/422)
  const badRecipient = await app.request(
    'http://notifications.local/api/v1/notifications/dispatch',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer installed-internal-secret',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'notification.generic',
        recipient: { type: 'principal', principalId: 'user-canonical-1', topicKey: 'stray' },
        payload: { title: 'Should fail' },
        idempotencyKey: 'bad-recipient-1',
      }),
    },
  );
  assert(badRecipient.status === 400 || badRecipient.status === 422);

  // Canonical Auth session authenticates user inbox reads
  const userInbox = await app.request('http://notifications.local/api/v1/notifications/inbox', {
    headers: { cookie: 'ns_session=valid' },
  });
  assertEquals(userInbox.status, 200);
  const inboxBody = await userInbox.json() as { items: readonly { title: string }[] };
  assertEquals(inboxBody.items.length, 1);
  assertEquals(inboxBody.items[0].title, 'Default gateway works!');

  // Revoked canonical Auth session is rejected (401)
  sessionState = 'revoked';
  const revokedInbox = await app.request('http://notifications.local/api/v1/notifications/inbox', {
    headers: { cookie: 'ns_session=revoked' },
  });
  assertEquals(revokedInbox.status, 401);
  sessionState = 'active';

  // Item 3: Browser SDK decodes canonical Durable Streams batch into item.upserted (ZERO resync.required!)
  const { createNotificationsClient } = await import('@netscript/plugin-notifications-core/sdk');
  const { DEFAULT_NOTIFICATIONS_CONTRACT } = await import('../services/src/host-wiring.ts');
  const sdkClient = createNotificationsClient({
    baseUrl: 'http://notifications.local/api/v1/notifications',
    getAuthHeaders: () => ({ cookie: 'ns_session=valid' }),
    fetch: (input: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(app.request(input instanceof Request ? input : new Request(input, init))),
  });
  const sdk = createPluginInboxDataSource(sdkClient, DEFAULT_NOTIFICATIONS_CONTRACT);
  const receivedEvents: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const unsubscribe = sdk.subscribe((ev) => {
      receivedEvents.push(ev.type);
      if (ev.type === 'item.upserted') {
        assertEquals(ev.item.id, 'ntf-sse-1');
        unsubscribe();
        resolve();
      } else if (ev.type === 'resync.required') {
        unsubscribe();
        reject(new Error('Unexpected resync.required on canonical Durable Streams batch'));
      }
    });
  });
  assert(receivedEvents.includes('item.upserted'));
  assert(!receivedEvents.includes('resync.required'));

  // Item 8: Repeat operator test-send with same idempotencyKey replays without calling provider twice
  const reg = await stores.targets.registerEndpointAndBinding({
    tenantKey: 'default',
    provider: 'mock-push',
    addressDigest: 'test-idemp-dig',
    credentialVersion: 'v1',
    address: { endpoint: 'https://push.example/idemp' },
    owner: { type: 'principal', principalId: 'user-canonical-1', sessionId: 'sess-canonical-1' },
    deviceId: 'dev-idemp',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assert(reg.ok);
  const testSendApp = createNotificationsServiceApp({
    kv,
    stores,
    providers: [countingProvider],
    clock,
    authenticator: TEST_AUTHENTICATOR,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });
  const sendTestOnce = (idemKey: string) =>
    testSendApp.request('http://notifications.local/api/v1/notifications/operator/send-test', {
      method: 'POST',
      headers: {
        authorization: 'Bearer operator-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        bindingId: reg.binding.id,
        title: 'Idempotent test',
        confirmed: true,
        idempotencyKey: idemKey,
      }),
    });
  const r1 = await sendTestOnce('op-idem-1');
  assertEquals(r1.status, 200);
  const r2 = await sendTestOnce('op-idem-1');
  assertEquals(r2.status, 200);
  assertEquals(
    providerSendCalls,
    1,
    'Repeated idempotencyKey must replay without second provider send',
  );

  // Item 8: Default KV rate budget enforces 429 when operator exceeds rolling window cap
  const { createKvNotificationRateBudget } = await import('../services/src/host-wiring.ts');
  const rateKv = new MemoryKvAdapter();
  const tightApp = createNotificationsServiceApp({
    kv,
    stores,
    providers: [countingProvider],
    clock,
    authenticator: TEST_AUTHENTICATOR,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
    rateBudget: createKvNotificationRateBudget(rateKv, { maxPerWindow: 1, windowMs: 60_000 }),
  });
  const t1 = await tightApp.request(
    'http://notifications.local/api/v1/notifications/operator/send-test',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer operator-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        bindingId: reg.binding.id,
        title: 'Rate limit #1',
        confirmed: true,
        idempotencyKey: 'op-rate-1',
      }),
    },
  );
  assertEquals(t1.status, 200);
  const t2 = await tightApp.request(
    'http://notifications.local/api/v1/notifications/operator/send-test',
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer operator-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        bindingId: reg.binding.id,
        title: 'Rate limit #2',
        confirmed: true,
        idempotencyKey: 'op-rate-2',
      }),
    },
  );
  assertEquals(t2.status, 429);
});

Deno.test('Sol 6.2 Final Verify (Items 1, 3, 8): auth tenant claims + mandatory expiresAt, FIFO multi-frame Streams ordering, concurrent test-send dedup, dry-run/live separation & true sliding window', async () => {
  // Item 1: resolveHostAuthFromEnv preserves session.claims.tenantKey and rejects missing expiresAt
  let mockSessionPayload: Record<string, unknown> = {
    authenticated: true,
    session: {
      id: 'sess-tb',
      userId: 'u-tb',
      state: 'active',
      expiresAt: '2027-01-01T00:00:00Z',
      claims: { tenantKey: 'tenant-b' },
    },
  };
  const auth = resolveHostAuthFromEnv(
    { NETSCRIPT_AUTH_SERVICE_URL: 'http://auth.internal' },
    () =>
      Promise.resolve(
        new Response(JSON.stringify(mockSessionPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
  );
  const fakeHeaders = new Headers({ cookie: 'ns_session=ok' });
  const fakeReq = {
    method: 'GET',
    path: '/api/v1/notifications/inbox',
    header: (name: string) => fakeHeaders.get(name) ?? undefined,
    headers: () => fakeHeaders,
    cookie: (name: string) => (name === 'ns_session' ? 'ok' : undefined),
  };
  const okAuth = await auth.authenticator.authenticate(fakeReq);
  assert(okAuth.ok);
  assertEquals(okAuth.principal.claims?.tenantKey, 'tenant-b');

  // Missing expiresAt MUST fail closed!
  mockSessionPayload = {
    authenticated: true,
    session: { id: 'sess-no-exp', userId: 'u-tb', state: 'active' },
  };
  const noExpAuth = await auth.authenticator.authenticate(fakeReq);
  assertEquals(noExpAuth.ok, false);

  // Item 3: Multi-frame control batch (upsert frame followed by delete+counts frame) MUST emit strictly in FIFO order!
  const { createNotificationsClient } = await import('@netscript/plugin-notifications-core/sdk');
  const { DEFAULT_NOTIFICATIONS_CONTRACT, createKvNotificationRateBudget } = await import(
    '../services/src/host-wiring.ts'
  );
  const item = {
    id: 'ntf-order-1',
    version: 1,
    kind: 'notification.generic',
    category: 'general',
    severity: 'info',
    title: 'Ordering probe',
    payload: { title: 'Ordering probe' },
    deliveredChannels: ['in_app'],
    createdAt: '2026-06-15T10:00:00Z',
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: '2026-06-15T10:00:00Z',
  };
  const multiFrameSse = [
    'event: data',
    `data: ${
      JSON.stringify([{
        type: 'inbox_event',
        key: 'ntf-order-1',
        headers: { operation: 'upsert' },
        value: { type: 'notification.created', item },
      }])
    }`,
    '',
    'event: data',
    `data: ${
      JSON.stringify([
        {
          type: 'inbox_event',
          key: 'ntf-order-1',
          headers: { operation: 'delete' },
          value: { type: 'item.removed', notificationId: 'ntf-order-1' },
        },
        {
          type: 'inbox_event',
          key: 'counts',
          headers: { operation: 'upsert' },
          value: { type: 'inbox.counts', counts: { all: 0, unread: 0, snoozed: 0, archived: 0 } },
        },
      ])
    }`,
    '',
    'event: control',
    'data: {"streamNextOffset":"0002_0001","upToDate":true}',
    '',
    '',
  ].join('\n');

  const orderingClient = createNotificationsClient({
    baseUrl: 'http://notifications.local/api/v1/notifications',
    fetch: () =>
      Promise.resolve(
        new Response(multiFrameSse, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      ),
  });
  const orderingSdk = createPluginInboxDataSource(orderingClient, DEFAULT_NOTIFICATIONS_CONTRACT);
  const observedOrder: string[] = [];
  await new Promise<void>((resolve) => {
    const unsub = orderingSdk.subscribe((ev) => {
      observedOrder.push(ev.type);
      if (observedOrder.length === 3) {
        unsub();
        resolve();
      }
    });
  });
  assertEquals(observedOrder, ['item.upserted', 'item.removed', 'counts.updated']);

  // Item 8: Concurrent test-sends with same key invoke provider ONCE, and dry-run never aliases live send!
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:59.999Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  let providerCalls = 0;
  const slowProvider = registerPushProvider({
    provider: 'mockpush',
    addressSchema: z.object({ endpoint: z.string().url() }),
    validateAddress: (addr) =>
      Promise.resolve({
        valid: true,
        addressDigest: `dig_${addr.endpoint}`,
        credentialVersion: 'v1',
      }),
    send: async () => {
      providerCalls++;
      await new Promise<void>((r) => setTimeout(r, 30));
      return {
        status: 'accepted' as const,
        provider: 'mockpush',
        relayOrigin: 'https://relay.example.test',
        httpStatus: 201,
        acceptedAt: clock.now(),
      };
    },
    health: () => Promise.resolve({ ok: true, provider: 'mockpush' }),
  });
  const reg = await stores.targets.registerEndpointAndBinding({
    tenantKey: 'default',
    provider: 'mockpush',
    addressDigest: 'dig-conc',
    credentialVersion: 'v1',
    address: { endpoint: 'https://push.example/conc' },
    owner: { type: 'principal', principalId: 'u-1', sessionId: 's-1' },
    deviceId: 'd-conc',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assert(reg.ok);
  const app = createNotificationsServiceApp({
    kv,
    stores,
    providers: [slowProvider],
    clock,
    authenticator: TEST_AUTHENTICATOR,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  // 1) Dry run with key `same-key`, then confirmed live send with SAME key -> live send MUST NOT replay dry run!
  const dryRes = await app.request(
    'http://notifications.local/api/v1/notifications/operator/send-test',
    {
      method: 'POST',
      headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        bindingId: reg.binding.id,
        dryRun: true,
        idempotencyKey: 'same-key',
      }),
    },
  );
  assertEquals(dryRes.status, 200);
  const dryBody = await dryRes.json() as { status: string; reasonCode?: string };
  assertEquals(dryBody.reasonCode, 'dry_run');
  assertEquals(providerCalls, 0);

  const [c1, c2] = await Promise.all([
    app.request('http://notifications.local/api/v1/notifications/operator/send-test', {
      method: 'POST',
      headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        bindingId: reg.binding.id,
        confirmed: true,
        idempotencyKey: 'same-key',
      }),
    }),
    app.request('http://notifications.local/api/v1/notifications/operator/send-test', {
      method: 'POST',
      headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        bindingId: reg.binding.id,
        confirmed: true,
        idempotencyKey: 'same-key',
      }),
    }),
  ]);
  assertEquals(c1.status, 200);
  assertEquals(c2.status, 200);
  assertEquals((await c1.json() as { status: string }).status, 'accepted');
  assertEquals((await c2.json() as { status: string }).status, 'accepted');
  assertEquals(
    providerCalls,
    1,
    'Concurrent identical test-sends must invoke provider exactly once',
  );

  // Item 8: True sliding-window rate limiter rejects 2 calls 1ms apart across minute boundary!
  const rl = createKvNotificationRateBudget(new MemoryKvAdapter(), {
    maxPerWindow: 1,
    windowMs: 60_000,
  });
  const b1 = await rl.checkAndConsume({
    tenantKey: 'default',
    recipientKey: 'rk-win',
    channel: 'push',
    now: Temporal.Instant.from('2026-06-15T10:00:59.999Z'),
  });
  assertEquals(b1.allowed, true);
  const b2 = await rl.checkAndConsume({
    tenantKey: 'default',
    recipientKey: 'rk-win',
    channel: 'push',
    now: Temporal.Instant.from('2026-06-15T10:01:00.000Z'),
  });
  assertEquals(
    b2.allowed,
    false,
    'Sliding window must reject calls 1ms apart across minute boundary',
  );

  // Item 8: Non-atomic KV adapter still deduplicates concurrent identical test-sends (provider called ONCE!)
  const memBacking = new MemoryKvAdapter();
  const nonAtomicKv = {
    get: <T = unknown>(k: Parameters<MemoryKvAdapter['get']>[0]) => memBacking.get<T>(k),
    set: (k: Parameters<MemoryKvAdapter['set']>[0], v: unknown) => memBacking.set(k, v),
    delete: (k: Parameters<MemoryKvAdapter['delete']>[0]) => memBacking.delete(k),
    has: (k: Parameters<MemoryKvAdapter['has']>[0]) => memBacking.has(k),
    list: <T = unknown>(o: Parameters<MemoryKvAdapter['list']>[0]) => memBacking.list<T>(o),
    close: () => memBacking.close(),
    [Symbol.asyncDispose]: () => memBacking[Symbol.asyncDispose](),
  };
  let nonAtomicCalls = 0;
  let signalProviderEntered!: () => void;
  const providerEntered = new Promise<void>((r) => {
    signalProviderEntered = r;
  });
  let releaseProvider!: () => void;
  const providerGate = new Promise<void>((r) => {
    releaseProvider = r;
  });
  const nonAtomicProvider = registerPushProvider({
    provider: 'mockpush',
    addressSchema: z.object({ endpoint: z.string().url() }),
    validateAddress: (addr) =>
      Promise.resolve({
        valid: true,
        addressDigest: `dig_${addr.endpoint}`,
        credentialVersion: 'v1',
      }),
    send: async () => {
      nonAtomicCalls++;
      signalProviderEntered();
      await providerGate;
      return {
        status: 'accepted' as const,
        provider: 'mockpush',
        relayOrigin: 'https://relay.example.test',
        httpStatus: 201,
        acceptedAt: clock.now(),
      };
    },
    health: () => Promise.resolve({ ok: true, provider: 'mockpush' }),
  });
  const nonAtomicStores = createKvNotificationStores(memBacking);
  const naReg = await nonAtomicStores.targets.registerEndpointAndBinding({
    tenantKey: 'default',
    provider: 'mockpush',
    addressDigest: 'dig-na',
    credentialVersion: 'v1',
    address: { endpoint: 'https://push.example/na' },
    owner: { type: 'principal', principalId: 'u-na', sessionId: 's-na' },
    deviceId: 'd-na',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assert(naReg.ok);
  const nonAtomicApp = createNotificationsServiceApp({
    kv: nonAtomicKv,
    stores: nonAtomicStores,
    providers: [nonAtomicProvider],
    clock,
    authenticator: TEST_AUTHENTICATOR,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });
  const na1Promise = nonAtomicApp.request(
    'http://notifications.local/api/v1/notifications/operator/send-test',
    {
      method: 'POST',
      headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        bindingId: naReg.binding.id,
        confirmed: true,
        idempotencyKey: 'na-k1',
      }),
    },
  );
  const na2Promise = nonAtomicApp.request(
    'http://notifications.local/api/v1/notifications/operator/send-test',
    {
      method: 'POST',
      headers: { authorization: 'Bearer operator-token', 'content-type': 'application/json' },
      body: JSON.stringify({
        bindingId: naReg.binding.id,
        confirmed: true,
        idempotencyKey: 'na-k1',
      }),
    },
  );
  // Wait until the live provider call is actively blocked in-flight
  await providerEntered;

  // Item 8 security boundary: while provider is blocked in-flight, a DIFFERENT principal calling
  // the registered `POST /api/v1/notifications/targets/test` with the same bindingId and
  // idempotencyKey MUST immediately receive a binding-specific 404 NOT_FOUND (NOT join!).
  const unauthJoin = await nonAtomicApp.request(
    'http://notifications.local/api/v1/notifications/targets/test',
    {
      method: 'POST',
      headers: { authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ id: naReg.binding.id, idempotencyKey: 'na-k1' }),
    },
  );
  assertEquals(
    unauthJoin.status,
    404,
    'Non-owner principal must never join an in-flight test-send singleflight promise',
  );
  const unauthBody = await unauthJoin.json() as {
    code?: string;
    data?: { resourceType?: string; resourceId?: string };
  };
  assertEquals(unauthBody.code, 'NOT_FOUND');
  assertEquals(unauthBody.data?.resourceType, 'push_binding');
  assertEquals(unauthBody.data?.resourceId, naReg.binding.id);

  // Now release the blocked provider and verify both authorized callers coalesce to 1 provider call
  releaseProvider();
  const [na1, na2] = await Promise.all([na1Promise, na2Promise]);
  assertEquals(na1.status, 200);
  assertEquals(na2.status, 200);
  assertEquals(nonAtomicCalls, 1, 'Non-atomic KV concurrent test-sends must invoke provider once');
});

Deno.test('Stage 5 regressions (H2, M1, M5, DevTools credentialVersion): repeated test sends, HTTP actorId self-exclusion, env config alignment & custom credentialVersion count', async () => {
  const clock = createDeterministicNotificationClock('2026-06-21T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  let testPushCalls = 0;

  const customProvider = registerPushProvider({
    provider: 'webpush',
    credentialVersion: 'kid-custom-2',
    addressSchema: z.object({ endpoint: z.string() }),
    validateAddress: (addr) =>
      Promise.resolve({
        valid: true as const,
        addressDigest: `dig:${addr.endpoint}`,
        credentialVersion: 'kid-custom-2',
      }),
    send: () => {
      testPushCalls++;
      return Promise.resolve({
        status: 'accepted' as const,
        provider: 'webpush',
        httpStatus: 201,
        relayOrigin: 'https://push.example.test',
        acceptedAt: clock.now(),
      });
    },
  });

  const app = createNotificationsServiceApp({
    kv,
    stores,
    providers: [customProvider],
    clock,
    authenticator: {
      authenticate: (req) => {
        const auth = req.headers().get('authorization');
        if (auth === 'Bearer alice') {
          return Promise.resolve({
            ok: true as const,
            principal: {
              subject: 'alice',
              scopes: ['notifications:send'],
              roles: ['user'],
              scheme: 'bearer' as const,
              claims: { tenantKey: 'acme' },
            },
          });
        }
        return Promise.resolve({ ok: false as const, reason: 'invalid_credential' });
      },
    },
    isInternalCaller: (p) => p.scopes.includes('notifications:send'),
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  const regRes = await app.request('http://notifications.local/api/v1/notifications/targets', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({
      provider: 'webpush',
      deviceId: 'dev-h2',
      address: { endpoint: 'https://push.example.test/h2' },
    }),
  });
  assertEquals(regRes.status, 200);
  const regBody = await regRes.json() as { bindingId: string };

  // H2: Consecutive test sends WITHOUT caller idempotencyKey MUST deliver every time!
  const t1 = await app.request('http://notifications.local/api/v1/notifications/targets/test', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId }),
  });
  const t2 = await app.request('http://notifications.local/api/v1/notifications/targets/test', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId }),
  });
  assertEquals(t1.status, 200);
  assertEquals(t2.status, 200);
  assertEquals(testPushCalls, 2, 'Omitted idempotencyKey must deliver on every test click');

  // H2: Caller-supplied key deduplicates within 5m TTL, then expires and delivers again!
  const d1 = await app.request('http://notifications.local/api/v1/notifications/targets/test', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId, idempotencyKey: 'same-key' }),
  });
  const d2 = await app.request('http://notifications.local/api/v1/notifications/targets/test', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId, idempotencyKey: 'same-key' }),
  });
  assertEquals(d1.status, 200);
  assertEquals(d2.status, 200);
  assertEquals(testPushCalls, 3, 'Duplicate caller idempotencyKey within TTL must deduplicate');

  clock.advance({ minutes: 6 });
  const d3 = await app.request('http://notifications.local/api/v1/notifications/targets/test', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({ id: regBody.bindingId, idempotencyKey: 'same-key' }),
  });
  assertEquals(d3.status, 200);
  assertEquals(
    testPushCalls,
    4,
    'Expired test-send idempotency record must allow a fresh delivery',
  );

  // M1: HTTP dispatch self-exclusion via actorId must suppress cleanly with no inboxItemId
  const selfDisp = await app.request('http://notifications.local/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'notification.generic',
      idempotencyKey: 'self-excl-1',
      recipient: { type: 'principal', principalId: 'alice', actorId: 'alice' },
      payload: { title: 'Self action', body: 'Should be excluded' },
    }),
  });
  assertEquals(selfDisp.status, 200);
  const selfBody = await selfDisp.json() as {
    status: string;
    suppressedReason?: string;
    inboxItemId?: string;
  };
  assertEquals(selfBody.status, 'suppressed');
  assertEquals(selfBody.suppressedReason, 'actor_excluded');
  assertEquals(selfBody.inboxItemId, undefined);

  // M5: Adapter configParams match runtime NETSCRIPT_WEBPUSH_VAPID_* and AUTHORITY_URL
  const adapter = notificationsAdapterPlugin;
  assert(adapter.install?.configParams?.includes('NETSCRIPT_WEBPUSH_VAPID_PUBLIC_KEY'));
  assert(adapter.install?.configParams?.includes('NETSCRIPT_NOTIFICATIONS_AUTHORITY_URL'));
  assert(!adapter.install?.configParams?.includes('NETSCRIPT_NOTIFICATIONS_VAPID_PUBLIC_KEY'));

  // Low: DevTools snapshot counts endpoints using provider's configured credentialVersion
  const snap = await notificationsConsoleSnapshot({
    stores,
    providers: [customProvider],
    tenantKey: 'acme',
  });
  assert(snap.ok);
  assertEquals(snap.value.providers[0]?.activeEndpoints, 1);
});

Deno.test('#2898 & #2900: HTTP dispatch forwards quiet-hours/schedule/deferral options and supports multi-tenant internal callers while pinning regular sessions', async () => {
  const { resolveHostAuthFromEnv } = await import('../services/src/host-wiring.ts');
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const mockPush = createFakePushProvider('webpush', clock);

  await stores.targets.registerEndpointAndBinding({
    tenantKey: 'tenant-b',
    provider: 'webpush',
    addressDigest: 'mt-dig-b',
    credentialVersion: 'v1',
    address: { token: 'mt-tok-b' },
    owner: { type: 'principal', principalId: 'bob' },
    deviceId: 'dev-bob',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });

  // Multi-tenant allowlisted internal token + per-token JSON map
  const resolved = resolveHostAuthFromEnv({
    NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKEN: 'relay-allowlist',
    NETSCRIPT_NOTIFICATIONS_INTERNAL_TENANTS: 'tenant-a,tenant-b',
    NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKENS_JSON: JSON.stringify({
      'relay-star': '*',
      'relay-only-a': 'tenant-a',
    }),
  });

  const app = createNotificationsServiceApp({
    kv,
    stores,
    providers: [mockPush.provider],
    clock,
    authenticator: {
      authenticate: async (req) => {
        if (req.headers().get('authorization') === 'Bearer user-session-a') {
          return {
            ok: true as const,
            principal: {
              subject: 'alice',
              scopes: ['notifications:send'],
              roles: ['user'],
              scheme: 'bearer' as const,
              claims: { tenantKey: 'tenant-a' },
            },
          };
        }
        return await resolved.authenticator.authenticate(req);
      },
    },
    isInternalCaller: resolved.isInternalCaller,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  // #2898 + #2900: Allowlisted internal relay dispatches to tenant-b with delivery flags
  const okRes = await app.request('http://notifications.local/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: { authorization: 'Bearer relay-allowlist', 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'notification.generic',
      idempotencyKey: 'mt-2898-1',
      recipient: { type: 'principal', tenantKey: 'tenant-b', principalId: 'bob' },
      payload: { title: 'Urgent alert', body: 'Bypass quiet hours' },
      respectQuietHours: false,
      respectTenantSchedule: true,
      deferOutsideWindow: true,
    }),
  });
  assertEquals(okRes.status, 200);
  const okBody = await okRes.json() as { status: string; queuedPushCount: number };
  assertEquals(okBody.status, 'committed');
  assertEquals(okBody.queuedPushCount, 1);

  const due = await stores.outbox.claimDueIntents(clock.now(), 5, 30_000);
  assertEquals(due.length, 1);
  assertEquals(due[0].tenantKey, 'tenant-b');
  assertEquals(due[0].respectQuietHours, false);
  assertEquals(due[0].respectTenantSchedule, true);
  assertEquals(due[0].deferOutsideWindow, true);

  // Allowlisted internal relay is rejected for unlisted tenant-c
  const forbiddenRes = await app.request(
    'http://notifications.local/api/v1/notifications/dispatch',
    {
      method: 'POST',
      headers: { authorization: 'Bearer relay-allowlist', 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'notification.generic',
        idempotencyKey: 'mt-forbid-1',
        recipient: { type: 'principal', tenantKey: 'tenant-c', principalId: 'carol' },
        payload: { title: 'Blocked' },
      }),
    },
  );
  assertEquals(forbiddenRes.status, 403);

  // Wildcard token from NETSCRIPT_NOTIFICATIONS_INTERNAL_TOKENS_JSON can dispatch to tenant-c
  const starRes = await app.request('http://notifications.local/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: { authorization: 'Bearer relay-star', 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'notification.generic',
      idempotencyKey: 'mt-star-1',
      recipient: { type: 'principal', tenantKey: 'tenant-c', principalId: 'carol' },
      payload: { title: 'Wildcard ok' },
    }),
  });
  assertEquals(starRes.status, 200);

  // Single-tenant token from JSON map is rejected for tenant-b
  const pinnedRes = await app.request('http://notifications.local/api/v1/notifications/dispatch', {
    method: 'POST',
    headers: { authorization: 'Bearer relay-only-a', 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'notification.generic',
      idempotencyKey: 'mt-pin-1',
      recipient: { type: 'principal', tenantKey: 'tenant-b', principalId: 'bob' },
      payload: { title: 'Pinned forbidden' },
    }),
  });
  assertEquals(pinnedRes.status, 403);

  // Non-internal session stays strictly pinned (cannot even pass internal route or cross tenant)
  const userCrossRes = await app.request(
    'http://notifications.local/api/v1/notifications/dispatch',
    {
      method: 'POST',
      headers: { authorization: 'Bearer user-session-a', 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'notification.generic',
        idempotencyKey: 'mt-user-1',
        recipient: { type: 'principal', tenantKey: 'tenant-b', principalId: 'bob' },
        payload: { title: 'User forbidden' },
      }),
    },
  );
  assertEquals(userCrossRes.status, 403);
});

Deno.test('#2899 & #2906: Processor runtime forwards tenantSchedule and retentionHours, reads retentionDays config, and enforces production appOrigin guard', async () => {
  const {
    createNotificationsProcessorRuntime,
    createNotificationsProcessorRuntimeFromEnv,
  } = await import('../processor/src/main.ts');
  const {
    resolveNotificationsAppOrigin,
    resolveNotificationsRetentionHours,
  } = await import('../services/src/store.ts');

  // #2906: Production guard rejects missing or .local origin
  assertThrows(
    () => resolveNotificationsAppOrigin({ env: { NODE_ENV: 'production' } }),
    Error,
    'NETSCRIPT_NOTIFICATIONS_APP_ORIGIN',
  );
  assertThrows(
    () =>
      resolveNotificationsAppOrigin({
        env: {
          NETSCRIPT_ENV: 'production',
          NETSCRIPT_NOTIFICATIONS_APP_ORIGIN: 'https://app.local',
        },
      }),
    Error,
    '.local',
  );
  assertEquals(
    resolveNotificationsAppOrigin({
      env: {
        NODE_ENV: 'production',
        NETSCRIPT_NOTIFICATIONS_APP_ORIGIN: 'https://app.ledgerline.io/path',
      },
    }),
    'https://app.ledgerline.io',
  );
  assertEquals(resolveNotificationsAppOrigin({ env: {} }), 'https://app.local');

  // #2899: Retention resolution order (explicit > HOURS env > DAYS env > runtimeConfig.retentionDays)
  assertEquals(resolveNotificationsRetentionHours({ env: {}, retentionHours: 48 }), 48);
  assertEquals(
    resolveNotificationsRetentionHours({
      env: { NETSCRIPT_NOTIFICATIONS_RETENTION_HOURS: '72' },
    }),
    72,
  );
  assertEquals(
    resolveNotificationsRetentionHours({
      env: { NETSCRIPT_NOTIFICATIONS_RETENTION_DAYS: '14' },
    }),
    14 * 24,
  );
  assertEquals(
    resolveNotificationsRetentionHours({
      env: {},
      runtimeConfig: { retentionDays: 7 },
    }),
    7 * 24,
  );

  // #2899: Processor runtime forwards tenantSchedule (deferring outside staffed window) and retentionHours
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z'); // Monday 10:00 UTC
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const mockPush = createFakePushProvider('webpush', clock);

  await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'sched-dig-1',
    credentialVersion: 'v1',
    address: { token: 'sched-tok-1' },
    owner: { type: 'principal', principalId: 'user-sched' },
    deviceId: 'dev-sched',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });

  // Seed an old inbox item (10 hours old) and a fresh one (1 hour old)
  const scope = {
    tenantKey: DEFAULT_TENANT_KEY,
    principalId: 'user-sched',
    recipientKey: 'rec-sched',
  };
  await stores.inbox.append({
    id: 'old-item',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'notification.generic',
    category: 'general',
    severity: 'info',
    title: 'Old',
    payload: {},
    deliveredChannels: ['in_app'],
    createdAt: clock.now().subtract({ hours: 10 }),
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: clock.now().subtract({ hours: 10 }),
  });

  // Enqueue a push intent respecting tenant schedule (staffed 14:00-18:00 UTC only!)
  await stores.outbox.enqueueIntents([
    {
      deliveryId: 'dlv-sched-1',
      notificationId: 'ntf-sched-1',
      idempotencyKey: 'k-sched-1',
      tenantKey: DEFAULT_TENANT_KEY,
      bindingId: (await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
        type: 'principal',
        principalId: 'user-sched',
      }))[0].binding.id,
      bindingVersion: 1,
      endpointId: (await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
        type: 'principal',
        principalId: 'user-sched',
      }))[0].endpoint.id,
      endpointGeneration: 1,
      provider: 'webpush',
      credentialVersion: 'v1',
      payload: { mode: 'standard', title: 'Staffed only' },
      urgency: 'normal',
      expiresAt: clock.now().add({ hours: 24 }),
      respectQuietHours: false,
      respectTenantSchedule: true,
      deferOutsideWindow: true,
      allowAmbiguousRetry: false,
      transitSkewAllowanceSeconds: 0,
      status: 'pending',
      attemptVersion: 1,
      attemptCount: 0,
      maxAttempts: 3,
      nextAttemptAt: clock.now(),
      createdAt: clock.now(),
      updatedAt: clock.now(),
    },
  ]);

  let scheduleCalled = 0;
  const runtime = createNotificationsProcessorRuntime({
    kv,
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
    tenantSchedule: {
      getStaffedHoursSchedule: () => {
        scheduleCalled++;
        return Promise.resolve({
          timeZone: 'UTC',
          openIntervals: [{ dayOfWeek: 1 as const, startTime: '14:00', endTime: '18:00' }],
        });
      },
    },
    retentionHours: 6,
  });

  await runtime.processor.deliverDueBatch(10);
  assertEquals(scheduleCalled, 1, 'tenantSchedule must be consulted by processor runtime');
  assertEquals(mockPush.requests.length, 0, 'Push outside tenant schedule must be deferred');

  const pruned = await runtime.processor.pruneRetention(10);
  assertEquals(pruned.inboxDeleted, 1, 'retentionHours=6 must prune 10-hour-old item');

  // Production createNotificationsProcessorRuntimeFromEnv must fail fast without origin
  await assertRejects(
    () =>
      createNotificationsProcessorRuntimeFromEnv(
        { NODE_ENV: 'production' },
        { kv: new MemoryKvAdapter() },
      ),
    Error,
  );
});

Deno.test('#2901: NETSCRIPT_NOTIFICATIONS_HOST_MODULE injects custom contract, authenticator, verifier, tenantSchedule, and retentionHours into stock entrypoints', async () => {
  const { createNotificationsProcessorRuntimeFromEnv } = await import('../processor/src/main.ts');
  const { loadNotificationsHostHooks } = await import('../services/src/host-wiring.ts');
  const { startNotificationsService } = await import('../services/src/main.ts');

  const tempDir = await Deno.makeTempDir({ prefix: 'ns-notif-hooks-' });
  const configPath = `${tempDir}/notifications.json`;
  const hookPath = `${tempDir}/host-hooks.ts`;
  try {
    await Deno.writeTextFile(
      configPath,
      JSON.stringify({ appOrigin: 'https://host.example.test', retentionDays: 12 }),
    );
    await Deno.writeTextFile(
      hookPath,
      `
export default function createHostHooks(ctx) {
  return {
    appOrigin: 'https://custom-host.example.test',
    retentionHours: 36,
    authorityVerifier: {
      verifyBindingAuthority: () => Promise.resolve({ authorized: true }),
    },
    tenantSchedule: {
      getStaffedHoursSchedule: () => Promise.resolve(undefined),
    },
    authenticator: {
      authenticate: (req) => {
        if (req.headers().get('authorization') === 'Bearer host-hook-token') {
          return Promise.resolve({
            ok: true,
            principal: {
              subject: 'hook-svc',
              scopes: ['notifications:send'],
              roles: ['service'],
              scheme: 'bearer',
              claims: { audience: 'internal', tenantKey: 'hook-tenant' },
            },
          });
        }
        return Promise.resolve({ ok: false, reason: 'invalid_credential' });
      },
    },
    isInternalCaller: (p) => p.subject === 'hook-svc',
    gateway: {
      sendUnknown: (input) => Promise.resolve({
        status: 'committed',
        notificationId: 'ntf_from_host_hook_' + input.kind,
        queuedPushCount: 0,
      }),
      invokeAction: () => Promise.resolve({ ok: false, code: 'NOT_FOUND', message: 'n/a' }),
      eraseOwnerData: () => Promise.resolve({
        deletedInboxItems: 0,
        deletedTopicMemberships: 0,
        deletedBindings: 0,
        cancelledOutboxIntents: 0,
      }),
    },
  };
}
`,
    );

    const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
    const kv = new MemoryKvAdapter();
    const env = {
      NETSCRIPT_NOTIFICATIONS_HOST_MODULE: hookPath,
      NETSCRIPT_NOTIFICATIONS_CONFIG_PATH: configPath,
    };

    const hooks = await loadNotificationsHostHooks({
      role: 'service',
      env,
      kv,
      stores: createKvNotificationStores(kv),
      clock,
      appOrigin: 'https://app.local',
    });
    assertEquals(hooks.appOrigin, 'https://custom-host.example.test');
    assertEquals(hooks.retentionHours, 36);

    const proc = await createNotificationsProcessorRuntimeFromEnv(env, {
      kv,
      clock,
      allowEphemeralMemory: true,
    });
    assertEquals(proc.appOrigin, 'https://custom-host.example.test');
    assertEquals(proc.retentionHours, 36);
    proc.runtime.start(60_000);
    try {
      const healthRes = await proc.runtime.fetchHealth(new Request('http://proc.local/health'));
      assertEquals(healthRes.status, 200);
    } finally {
      await proc.runtime.stop();
    }

    const running = await startNotificationsService(
      { env, kv } as never,
      { kv, clock, serve: { port: 0 } },
    );
    try {
      const dispatchRes = await fetch(
        `http://127.0.0.1:${running.addr.port}/api/v1/notifications/dispatch`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer host-hook-token',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            kind: 'ledgerline.invoice_overdue',
            idempotencyKey: 'hook-dispatch-1',
            recipient: { type: 'principal', principalId: 'u-1' },
            payload: { amount: 100 },
          }),
        },
      );
      assertEquals(dispatchRes.status, 200);
      const body = await dispatchRes.json() as { notificationId: string };
      assertEquals(body.notificationId, 'ntf_from_host_hook_ledgerline.invoice_overdue');
    } finally {
      await running.stop();
    }
  } finally {
    await Deno.remove(tempDir, { recursive: true });
  }
});

Deno.test('#2901 refinements: createNotificationsServiceApp supports gateway factory (reusing service stores/providers), custom authorizer, and extra rawRoutes', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const mockPush = createFakePushProvider('webpush', clock);
  let capturedStoresSame = false;
  let capturedProviderCount = 0;

  const customContract = defineNotificationContract({
    version: 1,
    categories: { ops: { label: 'Ops', defaultChannels: ['in_app'] as const } },
    kinds: [
      defineNotificationKind({
        kind: 'ops.resolved' as const,
        category: 'ops' as const,
        severity: 'info',
        payload: z.object({ ticketId: z.string() }),
      }),
    ],
  });
  const customProjections = defineNotificationProjections(customContract, {
    'ops.resolved': {
      inApp: (p) => ({ title: `Resolved ${p.ticketId}` }),
    },
  });

  const app = createNotificationsServiceApp({
    kv,
    providers: [mockPush.provider],
    clock,
    authenticator: {
      authenticate: (req) => {
        if (req.headers().get('authorization') === 'Bearer ops-svc') {
          return Promise.resolve({
            ok: true as const,
            principal: {
              subject: 'ops-svc',
              scopes: ['notifications:send'],
              roles: ['service'],
              scheme: 'bearer' as const,
              claims: { audience: 'internal', tenantKey: 'ops-tenant' },
            },
          });
        }
        return Promise.resolve({ ok: false as const, reason: 'invalid_credential' });
      },
    },
    authorizer: {
      authorize: () => Promise.resolve({ allow: true }),
    },
    isInternalCaller: (p) => p.subject === 'ops-svc',
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
    gateway: (deps) => {
      capturedStoresSame = deps.kv === kv && Boolean(deps.stores && deps.rateBudget);
      capturedProviderCount = deps.providers.length;
      return createNotificationGateway({
        contract: customContract,
        projections: customProjections,
        stores: deps.stores,
        providers: deps.providers,
        clock: deps.clock,
        appOrigin: deps.appOrigin,
        rateBudget: deps.rateBudget,
      });
    },
    rawRoutes: [
      {
        method: 'post',
        path: '/internal/ops/ping',
        handler: (c) => c.json({ pong: true }),
      },
    ],
  });

  assert(
    capturedStoresSame,
    'gateway factory must receive the service-constructed stores & rateBudget',
  );
  assertEquals(capturedProviderCount, 1);

  const rawRes = await app.request('http://notifications.local/internal/ops/ping', {
    method: 'POST',
    headers: { authorization: 'Bearer ops-svc' },
  });
  assertEquals(rawRes.status, 200);
  assertEquals(await rawRes.json(), { pong: true });

  const dispatchRes = await app.request(
    'http://notifications.local/api/v1/notifications/dispatch',
    {
      method: 'POST',
      headers: { authorization: 'Bearer ops-svc', 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'ops.resolved',
        idempotencyKey: 'ops-fac-1',
        recipient: { type: 'principal', principalId: 'u-ops' },
        payload: { ticketId: 'T-99' },
      }),
    },
  );
  assertEquals(dispatchRes.status, 200);
  const body = await dispatchRes.json() as { status: string; inboxItemId?: string };
  assertEquals(body.status, 'committed');
  assert(body.inboxItemId !== undefined);
});
