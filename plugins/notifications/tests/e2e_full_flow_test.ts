import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { h } from 'npm:preact@^10.29.8';
import { render } from 'npm:preact-render-to-string@^6.8.3';
import { DenoKvAdapter } from '@netscript/kv';
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import {
  createNotificationsClient,
  createPluginInboxDataSource,
} from '@netscript/plugin-notifications-core/sdk';
import {
  createNotificationGateway,
  createNotificationProcessor,
  defineNotificationActionHandlers,
  defineNotificationProjections,
} from '@netscript/plugin-notifications-core/server';
import { createDeterministicNotificationClock } from '@netscript/plugin-notifications-core/testing';
import {
  decryptWebPushPayload,
  encodeBase64Url,
  generateVapidKeyPair,
  verifyVapidAuthorizationHeader,
} from '../../../packages/push-webpush/src/crypto/mod.ts';
import { createTestWebPushProvider } from '../../../packages/push-webpush/src/testing/mod.ts';
import { createTestFcmProvider } from '../../../packages/push-fcm/src/testing/mod.ts';
import {
  createInMemoryInboxDataSource,
  type NotificationInboxDataSource,
} from '../../../packages/fresh-ui/interactive.ts';
import { inboxMachine } from '../../../packages/fresh-ui/src/runtime/notifications/use-inbox.ts';
import { NotificationInbox } from '../../../packages/fresh-ui/registry/components/ui/notification-inbox.tsx';
import {
  createCompositeAuthenticator,
  createInstallationSecret,
  createInternalCredentialAuthenticator,
  createStaticCredentialAuthenticator,
  deriveInternalCredential,
} from '@netscript/service/auth';
import { z } from 'zod';
import { notificationsConsoleSnapshot } from '../frontend/procedures.ts';
import { createNotificationsServiceApp } from '../services/src/main.ts';

function toPkcs8Pem(der: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < der.length; i++) binary += String.fromCharCode(der[i]);
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
}

async function generateRsaServiceAccount() {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return {
    credentials: {
      projectId: 'netscript-e2e-proj',
      clientEmail: 'e2e@netscript-e2e-proj.iam.gserviceaccount.com',
      privateKeyPem: toPkcs8Pem(pkcs8),
      privateKeyId: 'kid-e2e-1',
    },
    publicKey: pair.publicKey,
  };
}

type ReviewPayload = { readonly prNumber: number; readonly title: string };

const E2E_CONTRACT = defineNotificationContract({
  version: 1,
  categories: {
    reviews: { label: 'Code reviews', defaultChannels: ['in_app', 'push'] as const },
  },
  kinds: [
    defineNotificationKind({
      kind: 'review.requested' as const,
      category: 'reviews' as const,
      severity: 'warning',
      payload: z.object({ prNumber: z.number().int(), title: z.string() }),
      actions: {
        approve: { label: 'Approve', style: 'primary' },
      },
    }),
  ],
});

const E2E_PROJECTIONS = defineNotificationProjections(E2E_CONTRACT, {
  'review.requested': {
    inApp: (p: ReviewPayload) => ({
      title: `Review requested #${p.prNumber}`,
      body: p.title,
      href: `/pulls/${p.prNumber}`,
    }),
    push: (p: ReviewPayload) => ({
      mode: 'standard' as const,
      title: `Review #${p.prNumber}`,
      body: p.title,
      navigate: `/pulls/${p.prNumber}`,
    }),
  },
});

const E2E_ACTIONS = defineNotificationActionHandlers(E2E_CONTRACT, {
  'review.requested': {
    approve: ({ payload }: { readonly payload: ReviewPayload }) => ({
      summary: `Approved PR #${payload.prNumber}`,
    }),
  },
});

Deno.test('Stage 4 Step 13 Full-Stack E2E: API + Processor + DenoKv + RFC 8291 Web Push loopback + FCM HTTP v1 loopback + SDK + Fresh UI Inbox + Redacted DevTools', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const denoKv = await Deno.openKv(':memory:');
  const kv = new DenoKvAdapter(denoKv);
  const stores = createKvNotificationStores(kv);

  // 1. Generate real VAPID ES256 keys, UA P-256 ECDH subscription keys, and FCM RS256 service account
  const vapid = await generateVapidKeyPair();
  const uaPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey));
  const uaAuthBytes = crypto.getRandomValues(new Uint8Array(16));
  const { credentials: fcmCreds, publicKey: fcmPublicKey } = await generateRsaServiceAccount();

  // 2. Spin up real loopback mock Web Push relay (decrypts RFC 8291 ciphertext & verifies VAPID JWT!)
  //    AND real loopback mock FCM HTTP v1 server (verifies RS256 OAuth2 assertion!)
  const captured: {
    decryptedWebPush: Record<string, unknown> | null;
    webPushAuthVerified: boolean;
    fcmAssertionVerified: boolean;
    fcmMessage: Record<string, unknown> | null;
  } = {
    decryptedWebPush: null,
    webPushAuthVerified: false,
    fcmAssertionVerified: false,
    fcmMessage: null,
  };

  const mockRelay = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen: () => {} },
    async (req) => {
      const url = new URL(req.url);
      if (url.pathname === '/webpush/sub-1') {
        assertEquals(req.headers.get('content-encoding'), 'aes128gcm');
        const authHeader = req.headers.get('authorization') ?? '';
        const vapidOk = await verifyVapidAuthorizationHeader({
          authorizationHeader: authHeader,
          expectedAudience: url.origin,
          expectedPublicKeyBase64Url: vapid.publicKey,
          now: clock.now(),
        });
        assert(vapidOk.valid, `VAPID verification failed: ${JSON.stringify(vapidOk)}`);
        captured.webPushAuthVerified = true;

        const bodyBytes = new Uint8Array(await req.arrayBuffer());
        const plaintext = await decryptWebPushPayload({
          body: bodyBytes,
          uaPrivateKey: uaPair.privateKey,
          uaPublicBytes,
          authSecretBytes: uaAuthBytes,
        });
        captured.decryptedWebPush = JSON.parse(new TextDecoder().decode(plaintext)) as Record<
          string,
          unknown
        >;
        return new Response(null, { status: 201 });
      }
      if (url.pathname === '/fcm/token') {
        const form = new URLSearchParams(await req.text());
        const assertion = form.get('assertion') ?? '';
        const parts = assertion.split('.');
        assertEquals(parts.length, 3);
        const decodeB64Url = (s: string) => {
          const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
          const bin = atob(s.replaceAll('-', '+').replaceAll('_', '/') + pad);
          const out = new Uint8Array(new ArrayBuffer(bin.length));
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return out;
        };
        const sigOk = await crypto.subtle.verify(
          'RSASSA-PKCS1-v1_5',
          fcmPublicKey,
          decodeB64Url(parts[2]),
          new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
        );
        assert(sigOk, 'FCM RS256 OAuth2 JWT assertion signature verification failed');
        captured.fcmAssertionVerified = true;
        return Response.json({
          access_token: 'ya29.e2e-access-token',
          token_type: 'Bearer',
          expires_in: 3600,
        });
      }
      if (url.pathname.endsWith('/messages:send')) {
        assertEquals(req.headers.get('authorization'), 'Bearer ya29.e2e-access-token');
        captured.fcmMessage = (await req.json()) as Record<string, unknown>;
        return Response.json({ name: 'projects/netscript-e2e-proj/messages/msg-e2e-1' });
      }
      return new Response('not found', { status: 404 });
    },
  );

  try {
    const relayOrigin = `http://127.0.0.1:${mockRelay.addr.port}`;
    const webPushProvider = createTestWebPushProvider({
      subject: 'mailto:push-e2e@example.test',
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      appOrigin: 'https://app.example.test',
      clock,
    });
    const fcmProvider = createTestFcmProvider({
      credentials: fcmCreds,
      appOrigin: 'https://app.example.test',
      clock,
      tokenUrl: `${relayOrigin}/fcm/token`,
      apiBaseUrl: `${relayOrigin}/fcm/v1`,
    });
    const providers = [webPushProvider, fcmProvider] as const;

    const gateway = createNotificationGateway({
      contract: E2E_CONTRACT,
      projections: E2E_PROJECTIONS,
      actionHandlers: E2E_ACTIONS,
      stores,
      providers,
      clock,
      appOrigin: 'https://app.example.test',
    });

    const installSecret = await createInstallationSecret('0123456789abcdef0123456789abcdef');
    const internalToken = await deriveInternalCredential(installSecret, 'notifications');
    const authenticator = createCompositeAuthenticator([
      createInternalCredentialAuthenticator({
        secret: installSecret,
        service: 'notifications',
        scopes: ['notifications:send', 'notifications:topics:write'],
      }),
      createStaticCredentialAuthenticator({
        credentials: {
          'alice-token': {
            subject: 'alice',
            scopes: [],
            roles: ['user'],
            claims: {
              tenantKey: 'default',
              sessionId: 'sess-alice-1',
              sessionExpiresAt: '2026-06-16T10:00:00Z',
            },
          },
        },
      }),
    ]);

    const authorityVerifier = {
      verifyBindingAuthority: () => Promise.resolve({ authorized: true as const }),
    };

    const app = createNotificationsServiceApp({
      kv,
      stores,
      providers,
      clock,
      gateway,
      authenticator,
      authorityVerifier,
    });

    const processor = createNotificationProcessor({
      stores,
      providers,
      clock,
      authorityVerifier,
    });

    // 3. Register BOTH a real Web Push target and a real FCM target for Alice via the HTTP API
    const regWebPush = await app.request(
      'http://notifications.local/api/v1/notifications/targets',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer alice-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'webpush',
          deviceId: 'dev-browser-1',
          deviceLabel: 'Alice Laptop',
          platform: 'web',
          address: {
            endpoint: `${relayOrigin}/webpush/sub-1`,
            keys: {
              p256dh: encodeBase64Url(uaPublicBytes),
              auth: encodeBase64Url(uaAuthBytes),
            },
          },
        }),
      },
    );
    assertEquals(regWebPush.status, 200);

    const regFcm = await app.request('http://notifications.local/api/v1/notifications/targets', {
      method: 'POST',
      headers: {
        authorization: 'Bearer alice-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'fcm',
        deviceId: 'dev-android-1',
        deviceLabel: 'Alice Phone',
        platform: 'android_native',
        address: {
          kind: 'token',
          token: 'e2e-fcm-registration-token-0123456789abcdef',
        },
      }),
    });
    assertEquals(regFcm.status, 200);

    // 4. Dispatch a typed notification via internal API -> enqueues inbox item + 2 push intents!
    const dispatchRes = await app.request(
      'http://notifications.local/api/v1/notifications/dispatch',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${internalToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          kind: 'review.requested',
          recipient: { type: 'principal', principalId: 'alice', tenantKey: 'default' },
          payload: { prNumber: 2896, title: 'First-class notifications' },
          idempotencyKey: 'e2e-dispatch-2896',
        }),
      },
    );
    assertEquals(dispatchRes.status, 200);
    const dispatchBody = (await dispatchRes.json()) as {
      status: string;
      notificationId: string;
      queuedPushCount: number;
    };
    assertEquals(dispatchBody.status, 'committed');
    assertEquals(dispatchBody.queuedPushCount, 2);

    // 5. Run processor push delivery batch -> verifies BOTH real RFC 8291 loopback AND FCM HTTP v1!
    const deliveryStats = await processor.deliverDueBatch(10);
    assertEquals(deliveryStats.processed, 2);
    assert(
      captured.webPushAuthVerified,
      'Web Push VAPID ES256 header must verify on loopback relay',
    );
    assert(captured.decryptedWebPush !== null, 'Web Push RFC 8291 ciphertext must decrypt cleanly');
    assertEquals(captured.decryptedWebPush.title, 'Review #2896');
    assert(
      captured.fcmAssertionVerified,
      'FCM RS256 OAuth2 JWT assertion signature must verify on token endpoint',
    );
    assert(captured.fcmMessage !== null, 'FCM HTTP v1 mock must receive OAuth2-authenticated push');
    assertStringIncludes(JSON.stringify(captured.fcmMessage), 'Review #2896');

    // 6. Wire SDK directly into Fresh UI's headless `inboxMachine` + `<NotificationInbox />`!
    const client = createNotificationsClient({
      baseUrl: 'http://notifications.local/api/v1/notifications',
      getAuthHeaders: () => ({ authorization: 'Bearer alice-token' }),
      fetch: (input, init) =>
        Promise.resolve(app.request(input instanceof Request ? input : new Request(input, init))),
    });
    const sdkDataSource: NotificationInboxDataSource = createPluginInboxDataSource(
      client,
      E2E_CONTRACT,
    );
    const machine = inboxMachine({
      dataSource: sdkDataSource,
      now: () => clock.now().epochMilliseconds,
    });
    await machine.refresh();
    assertEquals(machine.snapshot.value.items.length, 1);
    const liveItem = machine.snapshot.value.items[0];
    assertEquals(liveItem.title, 'Review requested #2896');

    // Snooze via Fresh UI machine -> advance clock -> processor resurfaces -> Fresh UI sees it!
    const snoozeUntilIso = clock.now().add({ minutes: 10 }).toString();
    await machine.snooze(liveItem.id, snoozeUntilIso);
    clock.advance({ minutes: 15 });
    const resurfaced = await processor.resurfaceDueSnoozes(10);
    assertEquals(resurfaced.resurfaced, 1);
    await machine.refresh();
    assertEquals(machine.snapshot.value.items[0].snoozedUntil, null);

    // Invoke inline action through Fresh UI -> SDK -> oRPC API -> Gateway action handler!
    await machine.invokeAction(liveItem.id, 'approve');
    assertEquals(machine.snapshot.value.items[0].actions?.[0].state, 'completed');
    assertEquals(machine.snapshot.value.items[0].actions?.[0].resultSummary, 'Approved PR #2896');

    // Render connected Fresh UI <NotificationInbox /> from the live backend page!
    const connectedHtml = render(
      h(NotificationInbox, {
        dataSource: sdkDataSource,
        mode: 'connected',
        initialOpen: true,
        initialPage: { items: machine.snapshot.value.items, counts: machine.snapshot.value.counts },
      }),
    );
    assertStringIncludes(connectedHtml, 'Review requested #2896');
    assertStringIncludes(connectedHtml, 'Approved PR #2896');

    // Verify standalone Fresh UI <NotificationInbox mode="standalone" /> works with ZERO push chrome!
    const standaloneSource = createInMemoryInboxDataSource({
      items: machine.snapshot.value.items,
    });
    const standaloneHtml = render(
      h(NotificationInbox, {
        dataSource: standaloneSource,
        mode: 'standalone',
        initialOpen: true,
        initialPage: { items: machine.snapshot.value.items, counts: machine.snapshot.value.counts },
      }),
    );
    assertStringIncludes(standaloneHtml, 'Review requested #2896');
    assert(!/push|disconnect browser|remove device/i.test(standaloneHtml));

    // 7. Verify read-only DevTools snapshot sees both redacted push attempts with ZERO secret/token leaks!
    const devToolsSnap = await notificationsConsoleSnapshot({
      stores,
      providers,
      tenantKey: 'default',
    });
    assert(devToolsSnap.ok);
    const snapJson = JSON.stringify(devToolsSnap.value);
    assertEquals(devToolsSnap.value.deliveries.rows.length, 2);
    assert(!snapJson.includes('e2e-fcm-registration-token'), 'Raw FCM token must NEVER leak');
    assert(!snapJson.includes('/webpush/sub-1'), 'Raw Web Push endpoint path must NEVER leak');
    assert(!snapJson.includes(vapid.privateKey), 'VAPID private key must NEVER leak');
  } finally {
    await mockRelay.shutdown();
    denoKv.close();
  }
});
