/**
 * Optional browser `PushManager` / Service Worker / Declarative Web Push subscription helper
 * implementing {@linkcode SdkPushSubscriptionController}.
 *
 * Strictly browser-safe (zero `Deno.*`, `@netscript/kv`, `@netscript/fresh-ui`, or `./server`
 * imports). Enforces RFC 0020 `A-B5`: `revokeBinding()` is strictly server-side only, while
 * `disconnectThisBrowser()` revokes server bindings first and then unsubscribes the browser.
 *
 * @module
 */

import type {
  NotificationsClient,
  SdkPushDeviceSummary,
  SdkPushPermissionState,
  SdkPushSubscriptionController,
} from './mod.ts';

/** Normalized W3C Web Push subscription address payload sent to the server. */
export interface BrowserWebPushAddress {
  readonly endpoint: string;
  readonly keys: {
    readonly p256dh: string;
    readonly auth: string;
  };
}

/** Minimal structural subset of the browser `PushSubscription` API. */
export interface BrowserPushSubscriptionLike {
  readonly endpoint: string;
  readonly toJSON?: () => {
    readonly endpoint?: string;
    readonly keys?: Readonly<Record<string, string | undefined>>;
  };
  readonly getKey?: (name: 'p256dh' | 'auth') => ArrayBuffer | null;
  readonly unsubscribe: () => Promise<boolean>;
}

/** Minimal structural subset of the browser `PushManager` API. */
export interface BrowserPushManagerLike {
  readonly getSubscription: () => Promise<BrowserPushSubscriptionLike | null>;
  readonly subscribe: (options: {
    readonly userVisibleOnly: true;
    readonly applicationServerKey: Uint8Array<ArrayBuffer>;
  }) => Promise<BrowserPushSubscriptionLike>;
}

/** Minimal structural subset of `ServiceWorkerRegistration` needed for push enrollment. */
export interface BrowserServiceWorkerRegistrationLike {
  readonly pushManager?: BrowserPushManagerLike;
}

/** Structural browser environment seam (defaults to `globalThis`; injectable for unit tests). */
export interface BrowserPushEnvironment {
  readonly isSecureContext?: boolean;
  readonly userAgent?: string;
  readonly standalonePwa?: boolean;
  readonly maxTouchPoints?: number;
  readonly platform?: string;
  readonly notificationPermission?: 'default' | 'granted' | 'denied';
  readonly requestNotificationPermission?: () => Promise<'default' | 'granted' | 'denied'>;
  /** Declarative Web Push `window.pushManager` (Safari 18.4+ / W3C Declarative Web Push). */
  readonly windowPushManager?: BrowserPushManagerLike;
  /** Async resolver returning the active `ServiceWorkerRegistration` (e.g. `navigator.serviceWorker.ready`). */
  readonly getServiceWorkerRegistration?: () => Promise<
    BrowserServiceWorkerRegistrationLike | null
  >;
  /** Whether the runtime exposes `navigator.serviceWorker` and `PushManager`. */
  readonly hasServiceWorkerPush?: boolean;
}

/** Result of {@linkcode detectBrowserPushSupport}. */
export interface BrowserPushSupportResult {
  readonly state: Exclude<SdkPushPermissionState, 'subscribed' | 'reactivate_required'> | 'granted';
  readonly platform: 'ios_pwa' | 'android_web' | 'web';
  readonly supportsDeclarativeWebPush: boolean;
}

/** Options constructing {@linkcode createBrowserPushController}. */
export interface CreateBrowserPushControllerOptions {
  /** Base64url-encoded 65-byte uncompressed P-256 VAPID application server public key. */
  readonly vapidPublicKey: string;
  /** Stable logical device identifier for this browser profile (generated if omitted). */
  readonly deviceId?: string;
  /** Human-readable device label shown in `PushDeviceList` (e.g. `'Chrome on macOS'`). */
  readonly deviceLabel?: string;
  /** Optional Notifications HTTP client wired to `/targets`, `/targets/revoke`, and `/targets/test`. */
  readonly client?: NotificationsClient;
  /** Optional custom server-side target registration callback (required if `client` is omitted). */
  readonly registerTarget?: (input: {
    readonly provider: 'webpush';
    readonly address: BrowserWebPushAddress;
    readonly deviceId: string;
    readonly deviceLabel: string;
    readonly platform: 'ios_pwa' | 'android_web' | 'web';
  }) => Promise<{ readonly bindingId?: string } | void>;
  /** Optional custom server-side device list callback. */
  readonly listDevices?: () => Promise<readonly SdkPushDeviceSummary[]>;
  /** Optional custom server-side binding revocation callback (MUST NOT unsubscribe the browser). */
  readonly revokeTarget?: (bindingId: string) => Promise<void>;
  /** Optional custom test-push callback. */
  readonly sendTestTarget?: (
    bindingId: string,
  ) => Promise<{ readonly ok: boolean; readonly message?: string }>;
  /** Optional browser environment override (defaults to `globalThis` browser APIs). */
  readonly env?: BrowserPushEnvironment;
  /** Optional initial permission state override. */
  readonly initialState?: SdkPushPermissionState;
  /** Optional initial device list. */
  readonly initialDevices?: readonly SdkPushDeviceSummary[];
}

const IN_APP_BROWSER_UA =
  /\b(FBAN|FBAV|Instagram|Line\/|MicroMessenger|Twitter|Snapchat|BytedanceWebview|TikTok|wv)\b/i;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Decode a base64url VAPID public key into a fresh `Uint8Array<ArrayBuffer>` ready for
 * `PushManager.subscribe({ applicationServerKey })`.
 */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const trimmed = base64Url.trim();
  if (!trimmed || !/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) {
    throw new TypeError('VAPID public key must be a valid base64url string.');
  }
  const padding = '='.repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

/** Extract `{ endpoint, keys: { p256dh, auth } }` from a browser `PushSubscription`. */
export function extractWebPushAddress(
  subscription: BrowserPushSubscriptionLike,
): BrowserWebPushAddress {
  const json = subscription.toJSON?.();
  const endpoint = json?.endpoint ?? subscription.endpoint;
  let p256dh = json?.keys?.p256dh;
  let auth = json?.keys?.auth;
  if ((!p256dh || !auth) && subscription.getKey) {
    const rawP256 = subscription.getKey('p256dh');
    const rawAuth = subscription.getKey('auth');
    if (rawP256 && !p256dh) p256dh = encodeBase64Url(new Uint8Array(rawP256));
    if (rawAuth && !auth) auth = encodeBase64Url(new Uint8Array(rawAuth));
  }
  if (!endpoint || !p256dh || !auth) {
    throw new TypeError('PushSubscription is missing endpoint, p256dh, or auth key material.');
  }
  return {
    endpoint,
    keys: { p256dh, auth },
  };
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPushManagerLike(value: unknown): value is BrowserPushManagerLike {
  return isObjectRecord(value) &&
    typeof value.getSubscription === 'function' &&
    typeof value.subscribe === 'function';
}

function isPermissionState(value: unknown): value is 'default' | 'granted' | 'denied' {
  return value === 'default' || value === 'granted' || value === 'denied';
}

function defaultBrowserEnvironment(): BrowserPushEnvironment {
  const isSecure = Reflect.get(globalThis, 'isSecureContext');
  const nav = Reflect.get(globalThis, 'navigator');
  const matchMedia = Reflect.get(globalThis, 'matchMedia');
  const notificationCtor = Reflect.get(globalThis, 'Notification');
  const pushManagerCtor = Reflect.get(globalThis, 'PushManager');
  const windowPush = Reflect.get(globalThis, 'pushManager');

  const navObj = isObjectRecord(nav) ? nav : undefined;
  const swObj = navObj && isObjectRecord(navObj.serviceWorker) ? navObj.serviceWorker : undefined;
  const mediaMatches = typeof matchMedia === 'function'
    ? Reflect.get(matchMedia('(display-mode: standalone)'), 'matches') === true
    : false;
  const standalonePwa = navObj?.standalone === true || mediaMatches;
  const notifObj = isObjectRecord(notificationCtor) || typeof notificationCtor === 'function'
    ? notificationCtor
    : undefined;
  const rawPermission = notifObj ? Reflect.get(notifObj, 'permission') : undefined;
  const rawRequestPerm = notifObj ? Reflect.get(notifObj, 'requestPermission') : undefined;
  const readyPromise = swObj ? swObj.ready : undefined;

  return {
    isSecureContext: typeof isSecure === 'boolean' ? isSecure : undefined,
    userAgent: typeof navObj?.userAgent === 'string' ? navObj.userAgent : undefined,
    standalonePwa,
    maxTouchPoints: typeof navObj?.maxTouchPoints === 'number' ? navObj.maxTouchPoints : undefined,
    platform: typeof navObj?.platform === 'string' ? navObj.platform : undefined,
    notificationPermission: isPermissionState(rawPermission) ? rawPermission : undefined,
    requestNotificationPermission: typeof rawRequestPerm === 'function'
      ? async () => {
        const res: unknown = await rawRequestPerm.call(notifObj);
        return isPermissionState(res) ? res : 'default';
      }
      : undefined,
    windowPushManager: isPushManagerLike(windowPush) ? windowPush : undefined,
    getServiceWorkerRegistration: readyPromise instanceof Promise
      ? async () => {
        const reg: unknown = await readyPromise;
        if (!isObjectRecord(reg)) return null;
        const pm = reg.pushManager;
        return { pushManager: isPushManagerLike(pm) ? pm : undefined };
      }
      : undefined,
    hasServiceWorkerPush: Boolean(swObj && pushManagerCtor),
  };
}

function isIosDevice(env: BrowserPushEnvironment): boolean {
  const ua = env.userAgent ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if ((env.platform === 'MacIntel' || /Macintosh/i.test(ua)) && (env.maxTouchPoints ?? 0) > 1) {
    return true;
  }
  return false;
}

/**
 * Inspect browser push capabilities, detecting in-app WebViews, iOS Home-Screen PWA install
 * requirements (`install_required`), Declarative Web Push (`window.pushManager`), and
 * `Notification.permission`.
 */
export function detectBrowserPushSupport(
  env: BrowserPushEnvironment = defaultBrowserEnvironment(),
): BrowserPushSupportResult {
  const ua = env.userAgent ?? '';
  const ios = isIosDevice(env);
  const android = /Android/i.test(ua);
  const platform: 'ios_pwa' | 'android_web' | 'web' = ios
    ? 'ios_pwa'
    : android
    ? 'android_web'
    : 'web';
  const supportsDeclarativeWebPush = typeof env.windowPushManager?.subscribe === 'function';

  if (IN_APP_BROWSER_UA.test(ua)) {
    return { state: 'in_app_browser', platform, supportsDeclarativeWebPush };
  }

  if (env.isSecureContext === false) {
    return { state: 'unsupported', platform, supportsDeclarativeWebPush };
  }

  const hasPush = supportsDeclarativeWebPush || env.hasServiceWorkerPush === true ||
    typeof env.getServiceWorkerRegistration === 'function';

  if (ios && !env.standalonePwa && !supportsDeclarativeWebPush) {
    return { state: 'install_required', platform, supportsDeclarativeWebPush };
  }

  if (!hasPush || !env.notificationPermission) {
    return { state: 'unsupported', platform, supportsDeclarativeWebPush };
  }

  if (env.notificationPermission === 'denied') {
    return { state: 'denied', platform, supportsDeclarativeWebPush };
  }

  if (env.notificationPermission === 'granted') {
    return { state: 'granted', platform, supportsDeclarativeWebPush };
  }

  return { state: 'prompt', platform, supportsDeclarativeWebPush };
}

/**
 * Create a browser `PushManager` controller implementing {@linkcode SdkPushSubscriptionController},
 * structurally compatible with `@netscript/fresh-ui` (`PushPermissionBanner`, `PushDeviceList`,
 * and `NotificationInbox`).
 */
export function createBrowserPushController(
  options: CreateBrowserPushControllerOptions,
): SdkPushSubscriptionController {
  const env = options.env ?? defaultBrowserEnvironment();
  const deviceId = options.deviceId ??
    `dev_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const initialSupport = detectBrowserPushSupport(env);
  const deviceLabel = options.deviceLabel ??
    (initialSupport.platform === 'ios_pwa'
      ? 'iOS Web App'
      : initialSupport.platform === 'android_web'
      ? 'Android Browser'
      : 'This browser');

  let state: SdkPushPermissionState = options.initialState ??
    (initialSupport.state === 'granted' ? 'prompt' : initialSupport.state);
  let devices: readonly SdkPushDeviceSummary[] = [...(options.initialDevices ?? [])];

  async function resolvePushManager(): Promise<BrowserPushManagerLike | null> {
    if (env.windowPushManager) return env.windowPushManager;
    if (!env.getServiceWorkerRegistration) return null;
    const reg = await env.getServiceWorkerRegistration();
    return reg?.pushManager ?? null;
  }

  const registerTarget = options.registerTarget ?? (async (input) => {
    if (!options.client) {
      throw new TypeError(
        'createBrowserPushController requires either `client` or `registerTarget`.',
      );
    }
    await options.client.request('POST', '/targets', input);
  });

  const listDevicesFn = options.listDevices ??
    (async (): Promise<readonly SdkPushDeviceSummary[]> => {
      if (!options.client) return devices;
      const res = await options.client.request<
        { readonly devices: readonly SdkPushDeviceSummary[] }
      >(
        'GET',
        '/targets',
      );
      return res.devices ?? [];
    });

  const revokeTargetFn = options.revokeTarget ?? (async (bindingId: string) => {
    if (!options.client) {
      throw new TypeError(
        'createBrowserPushController requires either `client` or `revokeTarget`.',
      );
    }
    await options.client.request('POST', '/targets/revoke', { id: bindingId });
  });

  const sendTestFn = options.sendTestTarget ?? (async (bindingId: string) => {
    if (!options.client) {
      return { ok: false, message: 'No notifications client configured for test send.' };
    }
    const res = await options.client.request<{
      readonly ok?: boolean;
      readonly message?: string;
    }>('POST', '/targets/test', { id: bindingId, idempotencyKey: crypto.randomUUID() });
    return {
      ok: res.ok !== false,
      ...(res.message ? { message: res.message } : {}),
    };
  });

  const refreshDevices = async (): Promise<readonly SdkPushDeviceSummary[]> => {
    devices = await listDevicesFn();
    const pm = await resolvePushManager();
    const sub = pm ? await pm.getSubscription() : null;
    const support = detectBrowserPushSupport(env);
    if (
      support.state === 'unsupported' || support.state === 'in_app_browser' ||
      support.state === 'install_required' || support.state === 'denied'
    ) {
      state = support.state;
    } else if (sub && devices.some((d) => d.isCurrentDevice)) {
      state = 'subscribed';
    } else if (support.state === 'granted' && !sub) {
      state = 'reactivate_required';
    } else {
      state = 'prompt';
    }
    return devices;
  };

  const subscribe = async (): Promise<SdkPushPermissionState> => {
    const support = detectBrowserPushSupport(env);
    if (
      support.state === 'unsupported' || support.state === 'in_app_browser' ||
      support.state === 'install_required' || support.state === 'denied'
    ) {
      state = support.state;
      return state;
    }

    if (support.state === 'prompt') {
      if (!env.requestNotificationPermission) {
        state = 'unsupported';
        return state;
      }
      const permission = await env.requestNotificationPermission();
      if (permission === 'denied') {
        state = 'denied';
        return state;
      }
      if (permission !== 'granted') {
        state = 'prompt';
        return state;
      }
    }

    const pm = await resolvePushManager();
    if (!pm) {
      state = 'unsupported';
      return state;
    }

    const existing = await pm.getSubscription();
    const subscription = existing ?? await pm.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(options.vapidPublicKey),
    });

    const address = extractWebPushAddress(subscription);
    await registerTarget({
      provider: 'webpush',
      address,
      deviceId,
      deviceLabel,
      platform: support.platform,
    });

    devices = await listDevicesFn();
    state = 'subscribed';
    return state;
  };

  const revokeBinding = async (bindingId: string): Promise<void> => {
    // RFC 0020 A-B5: Ordinary binding revocation is strictly server-side only (never calls
    // PushSubscription.unsubscribe() so co-hosted accounts on a shared browser are unaffected).
    await revokeTargetFn(bindingId);
    devices = devices.filter((d) => d.bindingId !== bindingId);
    if (!devices.some((d) => d.isCurrentDevice) && state === 'subscribed') {
      state = 'prompt';
    }
  };

  const disconnectThisBrowser = async (): Promise<void> => {
    const currentBindings = devices.filter((d) => d.isCurrentDevice);
    for (const binding of currentBindings) {
      await revokeTargetFn(binding.bindingId);
    }
    const pm = await resolvePushManager();
    const sub = pm ? await pm.getSubscription() : null;
    if (sub) {
      await sub.unsubscribe();
    }
    devices = devices.filter((d) => !d.isCurrentDevice);
    const support = detectBrowserPushSupport(env);
    state = support.state === 'denied' ? 'denied' : 'prompt';
  };

  return {
    get state(): SdkPushPermissionState {
      return state;
    },
    get devices(): readonly SdkPushDeviceSummary[] {
      return devices;
    },
    subscribe,
    revokeBinding,
    disconnectThisBrowser,
    sendTest: sendTestFn,
    refreshDevices,
  };
}
