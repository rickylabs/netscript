import { assertEquals, assertThrows } from '@std/assert';
import {
  type BrowserPushSubscriptionLike,
  createBrowserPushController,
  detectBrowserPushSupport,
  extractWebPushAddress,
  urlBase64ToUint8Array,
} from '../src/sdk/browser-push.ts';
import type { SdkPushDeviceSummary } from '../src/sdk/mod.ts';

Deno.test('G4: urlBase64ToUint8Array decodes base64url VAPID keys and rejects malformed input', () => {
  // 65-byte uncompressed P-256 point (0x04 + 64 bytes of 0xab)
  const raw = new Uint8Array(65);
  raw[0] = 0x04;
  raw.fill(0xab, 1);
  let bin = '';
  for (const b of raw) bin += String.fromCharCode(b);
  const b64url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const decoded = urlBase64ToUint8Array(b64url);
  assertEquals(decoded.byteLength, 65);
  assertEquals(decoded[0], 0x04);
  assertEquals(decoded[64], 0xab);

  assertThrows(() => urlBase64ToUint8Array(''), TypeError);
  assertThrows(() => urlBase64ToUint8Array('not valid!@#'), TypeError);
});

Deno.test('G4: extractWebPushAddress supports toJSON() and getKey() ArrayBuffer fallback', () => {
  const fromJson = extractWebPushAddress({
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-json',
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-json',
      keys: { p256dh: 'p256dh-val', auth: 'auth-val' },
    }),
    unsubscribe: () => Promise.resolve(true),
  });
  assertEquals(fromJson, {
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-json',
    keys: { p256dh: 'p256dh-val', auth: 'auth-val' },
  });

  const p256Buf = new Uint8Array([1, 2, 3, 4]).buffer;
  const authBuf = new Uint8Array([5, 6, 7, 8]).buffer;
  const fromGetKey = extractWebPushAddress({
    endpoint: 'https://web.push.apple.com/QBS123',
    getKey: (name) => (name === 'p256dh' ? p256Buf : authBuf),
    unsubscribe: () => Promise.resolve(true),
  });
  assertEquals(fromGetKey.endpoint, 'https://web.push.apple.com/QBS123');
  assertEquals(fromGetKey.keys.p256dh, 'AQIDBA');
  assertEquals(fromGetKey.keys.auth, 'BQYHCA');
});

Deno.test('G4: detectBrowserPushSupport distinguishes iOS A2HS, in-app WebView, Declarative Push, and denied', () => {
  assertEquals(
    detectBrowserPushSupport({
      isSecureContext: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Instagram 330.0',
      notificationPermission: 'default',
    }).state,
    'in_app_browser',
  );

  const iosSafariTab = detectBrowserPushSupport({
    isSecureContext: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    standalonePwa: false,
    hasServiceWorkerPush: false,
    notificationPermission: 'default',
  });
  assertEquals(iosSafariTab.state, 'install_required');
  assertEquals(iosSafariTab.platform, 'ios_pwa');

  const iosStandalone = detectBrowserPushSupport({
    isSecureContext: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    standalonePwa: true,
    hasServiceWorkerPush: true,
    notificationPermission: 'default',
  });
  assertEquals(iosStandalone.state, 'prompt');
  assertEquals(iosStandalone.platform, 'ios_pwa');

  const declarativeSafari = detectBrowserPushSupport({
    isSecureContext: true,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_4) AppleWebKit/605.1.15',
    notificationPermission: 'granted',
    windowPushManager: {
      getSubscription: () => Promise.resolve(null),
      subscribe: () => Promise.reject(new Error('unused')),
    },
  });
  assertEquals(declarativeSafari.state, 'granted');
  assertEquals(declarativeSafari.supportsDeclarativeWebPush, true);

  assertEquals(
    detectBrowserPushSupport({
      isSecureContext: false,
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      hasServiceWorkerPush: true,
      notificationPermission: 'default',
    }).state,
    'unsupported',
  );

  assertEquals(
    detectBrowserPushSupport({
      isSecureContext: true,
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      hasServiceWorkerPush: true,
      notificationPermission: 'denied',
    }).state,
    'denied',
  );
});

Deno.test('G4: createBrowserPushController enforces A-B5 (revokeBinding server-only vs disconnectThisBrowser)', async () => {
  let browserUnsubscribed = 0;
  let activeSub: BrowserPushSubscriptionLike | null = null;
  let registeredInputs: Array<Record<string, unknown>> = [];
  const revokedIds: string[] = [];
  let serverDevices: SdkPushDeviceSummary[] = [];

  const mockSub: BrowserPushSubscriptionLike = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/ctrl-sub',
    toJSON: () => ({
      endpoint: 'https://fcm.googleapis.com/fcm/send/ctrl-sub',
      keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
    }),
    unsubscribe: () => {
      browserUnsubscribed++;
      activeSub = null;
      return Promise.resolve(true);
    },
  };

  let permission: 'default' | 'granted' | 'denied' = 'default';
  const controller = createBrowserPushController({
    vapidPublicKey:
      'BAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-Pw',
    deviceId: 'dev_browser_1',
    deviceLabel: 'Chrome on Linux',
    env: {
      isSecureContext: true,
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      hasServiceWorkerPush: true,
      get notificationPermission() {
        return permission;
      },
      requestNotificationPermission: () => {
        permission = 'granted';
        return Promise.resolve('granted');
      },
      getServiceWorkerRegistration: () =>
        Promise.resolve({
          pushManager: {
            getSubscription: () => Promise.resolve(activeSub),
            subscribe: () => {
              activeSub = mockSub;
              return Promise.resolve(mockSub);
            },
          },
        }),
    },
    registerTarget: (input) => {
      registeredInputs.push(input as unknown as Record<string, unknown>);
      serverDevices = [
        {
          bindingId: 'bnd_1',
          deviceId: input.deviceId,
          deviceLabel: input.deviceLabel,
          platform: input.platform,
          isCurrentDevice: true,
        },
      ];
      return Promise.resolve({ bindingId: 'bnd_1' });
    },
    listDevices: () => Promise.resolve(serverDevices),
    revokeTarget: (bindingId) => {
      revokedIds.push(bindingId);
      serverDevices = serverDevices.filter((d) => d.bindingId !== bindingId);
      return Promise.resolve();
    },
    sendTestTarget: (bindingId) => Promise.resolve({ ok: true, message: `Sent to ${bindingId}` }),
  });

  assertEquals(controller.state, 'prompt');
  const nextState = await controller.subscribe();
  assertEquals(nextState, 'subscribed');
  assertEquals(controller.state, 'subscribed');
  assertEquals(registeredInputs.length, 1);
  assertEquals(controller.devices.length, 1);

  const testRes = await controller.sendTest('bnd_1');
  assertEquals(testRes.ok, true);

  // Ordinary revokeBinding is server-side ONLY — must NEVER call browser PushSubscription.unsubscribe()
  await controller.revokeBinding('bnd_1');
  assertEquals(revokedIds, ['bnd_1']);
  assertEquals(browserUnsubscribed, 0);
  assertEquals(activeSub !== null, true);

  // Re-subscribe and explicitly disconnect browser -> revokes server binding AND unsubscribes browser
  registeredInputs = [];
  await controller.subscribe();
  assertEquals(controller.devices.length, 1);
  await controller.disconnectThisBrowser();
  assertEquals(revokedIds, ['bnd_1', 'bnd_1']);
  assertEquals(browserUnsubscribed, 1);
  assertEquals(activeSub, null);
  assertEquals(controller.state, 'prompt');
});
