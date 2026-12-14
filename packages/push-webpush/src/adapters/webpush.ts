/**
 * Hardened RFC 8030 / RFC 8291 / RFC 8292 W3C Web Push provider adapter for
 * `@netscript/plugin-notifications-core`.
 *
 * Production `createWebPushProvider` NEVER permits HTTP or loopback URLs (`redirect: 'error'`,
 * strict relay allowlist, `64 KiB` bounded reads, zero secret/Location leakage).
 *
 * @module
 */

import {
  type DeliveryOutcome,
  parseRetryAfter,
  type PushProjection,
} from '@netscript/plugin-notifications-core/domain/delivery';
import {
  type NotificationClockPort,
  type PushDispatchEnvelope,
  type RegisteredPushProvider,
  registerPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import {
  resolveSafeAppUrl,
  sha256Hex,
  validatePushEndpointUrl,
} from '@netscript/plugin-notifications-core/ports/security';
import {
  createVapidHeaderCache,
  encryptWebPushPayload,
  type ImportedVapidCredentials,
  importVapidCredentials,
  MAX_WEB_PUSH_WIRE_BYTES,
  validateWebPushSubscriptionKeys,
  type VapidKeyPairMaterial,
} from '../crypto/mod.ts';
import {
  DEFAULT_WEBPUSH_RELAY_ALLOWLIST,
  DEFAULT_WEBPUSH_TIMEOUT_MS,
  MAX_WEBPUSH_RESPONSE_BYTES,
  type WebPushAddress,
  WebPushAddressSchema,
} from '../domain/mod.ts';

const TEXT_ENCODER = new TextEncoder();
const RFC8030_TOPIC_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/**
 * Normalize an arbitrary contract `collapseKey` (up to 64 chars of `[A-Za-z0-9._:-]`) into an
 * RFC 8030 §5.4 compliant Web Push `Topic` header value (`^[A-Za-z0-9_-]{1,32}$`).
 *
 * Compliant keys are preserved verbatim; keys containing `.` or `:` or exceeding 32 characters
 * are mapped deterministically to a 32-character URL-safe base64url SHA-256 digest so pending
 * push messages collapse reliably instead of being silently dropped.
 *
 * Note: RFC 8030 `Topic` replaces only a message still queued at the push service; it does not
 * recall or update a notification already displayed on the device.
 */
export async function normalizeWebPushTopic(collapseKey: string): Promise<string> {
  if (RFC8030_TOPIC_PATTERN.test(collapseKey)) {
    return collapseKey;
  }
  const digest = await crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(collapseKey));
  return bytesToBase64Url(new Uint8Array(digest)).slice(0, 32);
}

/**
 * Vetted connection-time IP-pinned transport required whenever custom Web Push relay origins
 * outside {@linkcode DEFAULT_WEBPUSH_RELAY_ALLOWLIST} are configured (RFC §4.4.2).
 */
export interface IpPinnedRelayTransport {
  /** Explicit attestation that the underlying dialer enforces connection-time public-IP pinning. */
  readonly ipPinned: true;
  /** Fetch-compatible transport performing DNS resolution + public-IP pinning at connect time. */
  readonly fetch: typeof globalThis.fetch;
}

/** Configuration for {@linkcode createWebPushProvider}. */
export interface CreateWebPushProviderOptions {
  /** Base64url-encoded 65-byte uncompressed P-256 VAPID public key. */
  readonly publicKey: string;
  /** Base64url-encoded 32-byte raw P-256 VAPID private scalar `d`. */
  readonly privateKey: string;
  /** RFC 8292 VAPID contact subject (`mailto:` or `https://`). */
  readonly subject: string;
  /** Logical VAPID credential version for rotation and circuit-breaker scoping (default `'v1'`). */
  readonly keyVersion?: string;
  /**
   * Optional overlap rotation keyring mapping historical/secondary `keyVersion` tags to their
   * VAPID key pairs so existing endpoints pinned to `'v1'` continue signing with `'v1'` while
   * newly enrolled endpoints mint under the primary `keyVersion` (e.g. `'v2'`).
   */
  readonly signingKeyRing?:
    | ReadonlyMap<string, VapidKeyPairMaterial>
    | Readonly<Record<string, VapidKeyPairMaterial>>;
  /**
   * Optional set/list of revoked VAPID `keyVersion` identifiers that immediately fail closed with
   * `invalid_config` (`reasonCode: 'vapid_key_revoked'`, `attribution: 'credential'`) without
   * making any network request.
   */
  readonly revokedKeyVersions?: ReadonlySet<string> | readonly string[];
  /** Allowlisted application origin used to validate Declarative `navigate` URLs. */
  readonly appOrigin: string;
  /** Optional extra HTTPS relay hostnames appended to {@linkcode DEFAULT_WEBPUSH_RELAY_ALLOWLIST}. */
  readonly additionalRelayAllowlist?: readonly string[];
  /** Optional override replacing the default relay allowlist (HTTPS public hosts only). */
  readonly relayAllowlist?: readonly string[];
  /**
   * Required connection-time IP-pinned transport whenever `additionalRelayAllowlist` or
   * `relayAllowlist` includes hostnames outside {@linkcode DEFAULT_WEBPUSH_RELAY_ALLOWLIST}.
   */
  readonly customOriginTransport?: IpPinnedRelayTransport;
  /** Injectable clock port (zero ambient `Date`). */
  readonly clock: NotificationClockPort;
  /** Optional custom `fetch` implementation. */
  readonly fetch?: typeof globalThis.fetch;
  /** Per-request network timeout in milliseconds (default `10_000`). */
  readonly timeoutMs?: number;
  /** Optional VAPID token lifetime in seconds (default `43_200`, max `86_400`). */
  readonly vapidLifetimeSeconds?: number;
}

/** Internal transport options allowing the `./testing` loopback provider without exposing it in prod. */
export interface InternalWebPushTransportOptions extends CreateWebPushProviderOptions {
  /** @internal Test-only loopback bypass set exclusively by `./testing`. */
  readonly __allowTestLoopback?: boolean;
}

function serializeWebPushPayload(
  projection: PushProjection,
  appOrigin: string,
): { readonly ok: true; readonly bytes: Uint8Array } | {
  readonly ok: false;
  readonly reason: string;
} {
  if (projection.mode === 'declarative') {
    const safeNav = resolveSafeAppUrl(projection.navigate, appOrigin);
    if (!safeNav.valid) {
      return { ok: false, reason: `Unsafe declarative navigate URL: ${safeNav.reason}` };
    }
    const notification: Record<string, unknown> = {
      title: projection.title,
      navigate: safeNav.href,
      ...(projection.body !== undefined ? { body: projection.body } : {}),
      ...(projection.lang !== undefined ? { lang: projection.lang } : {}),
      ...(projection.tag !== undefined ? { tag: projection.tag } : {}),
      ...(projection.data !== undefined ? { data: projection.data } : {}),
    };
    const wire: Record<string, unknown> = {
      web_push: 8030,
      notification,
      ...(projection.mutable === true ? { mutable: true } : {}),
      ...(projection.appBadge !== undefined ? { app_badge: projection.appBadge } : {}),
    };
    return { ok: true, bytes: TEXT_ENCODER.encode(JSON.stringify(wire)) };
  }

  if (projection.silent === true) {
    return { ok: false, reason: 'Silent data-only pushes are disallowed on W3C Web Push.' };
  }

  let resolvedNavigate: string | undefined;
  if (projection.navigate !== undefined) {
    const safeNav = resolveSafeAppUrl(projection.navigate, appOrigin);
    if (!safeNav.valid) {
      return { ok: false, reason: `Unsafe push navigate URL: ${safeNav.reason}` };
    }
    resolvedNavigate = safeNav.href;
  }

  const wire: Record<string, unknown> = {
    ...(projection.title !== undefined ? { title: projection.title } : {}),
    ...(projection.body !== undefined ? { body: projection.body } : {}),
    ...(resolvedNavigate !== undefined ? { navigate: resolvedNavigate } : {}),
    ...(projection.lang !== undefined ? { lang: projection.lang } : {}),
    ...(projection.tag !== undefined ? { tag: projection.tag } : {}),
    ...(projection.badge !== undefined ? { badge: projection.badge } : {}),
    ...(projection.data !== undefined ? { data: projection.data } : {}),
  };
  return { ok: true, bytes: TEXT_ENCODER.encode(JSON.stringify(wire)) };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel();
        break;
      }
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function validateEndpointForTransport(
  endpoint: string,
  allowlist: readonly string[],
  allowTestLoopback: boolean,
): { readonly valid: true; readonly origin: string; readonly normalizedUrl: string } | {
  readonly valid: false;
  readonly reason: string;
} {
  const checked = validatePushEndpointUrl(endpoint, {
    allowedHosts: allowlist,
    allowLoopbackForTesting: allowTestLoopback,
  });
  return checked.valid
    ? { valid: true, origin: checked.origin, normalizedUrl: checked.url.href }
    : { valid: false, reason: checked.reason };
}

/** @internal Shared factory used by both production `createWebPushProvider` and `./testing`. */
export function buildWebPushProvider(
  options: InternalWebPushTransportOptions,
): RegisteredPushProvider {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_WEBPUSH_TIMEOUT_MS;
  const allowTestLoopback = options.__allowTestLoopback === true;
  const keyVersion = options.keyVersion ?? 'v1';
  const allowlist = options.relayAllowlist ?? [
    ...DEFAULT_WEBPUSH_RELAY_ALLOWLIST,
    ...(options.additionalRelayAllowlist ?? []),
  ];
  const defaultRelaySet = new Set<string>(DEFAULT_WEBPUSH_RELAY_ALLOWLIST);
  const customOriginsConfigured = allowlist.some((pattern) => !defaultRelaySet.has(pattern));
  // S-H7: Custom relay hostnames outside the default vendor allowlist MUST supply a vetted
  // connection-time IP-pinned transport so DNS rebinding cannot reach private addresses!
  if (customOriginsConfigured && !allowTestLoopback) {
    if (!options.customOriginTransport || options.customOriginTransport.ipPinned !== true) {
      throw new TypeError(
        'Custom Web Push relay allowlist entries require an explicit ipPinned customOriginTransport.',
      );
    }
  }

  const ringEntries = new Map<string, VapidKeyPairMaterial>();
  if (options.signingKeyRing) {
    if (options.signingKeyRing instanceof Map) {
      for (const [ver, material] of options.signingKeyRing.entries()) {
        ringEntries.set(ver, material);
      }
    } else {
      for (const [ver, material] of Object.entries(options.signingKeyRing)) {
        ringEntries.set(ver, material);
      }
    }
  }
  ringEntries.set(keyVersion, {
    publicKey: options.publicKey,
    privateKey: options.privateKey,
  });
  const revokedSet = new Set<string>(options.revokedKeyVersions ?? []);

  const credentialsCache = new Map<string, Promise<ImportedVapidCredentials>>();
  const vapidCache = createVapidHeaderCache(options.vapidLifetimeSeconds);

  function getCredentialsForVersion(version: string): Promise<ImportedVapidCredentials> {
    const cached = credentialsCache.get(version);
    if (cached) return cached;
    const material = ringEntries.get(version);
    if (!material) {
      return Promise.reject(new RangeError(`Unknown VAPID key version: ${version}`));
    }
    const promise = importVapidCredentials({
      publicKey: material.publicKey,
      privateKey: material.privateKey,
      subject: options.subject,
      keyVersion: version,
    });
    credentialsCache.set(version, promise);
    return promise;
  }

  return registerPushProvider<WebPushAddress>({
    provider: 'webpush',
    credentialVersion: keyVersion,
    addressSchema: WebPushAddressSchema,

    validateAddress: async (address) => {
      if (revokedSet.has(keyVersion)) {
        return { valid: false, reason: `Active VAPID key version "${keyVersion}" is revoked.` };
      }
      const urlCheck = validateEndpointForTransport(
        address.endpoint,
        allowlist,
        allowTestLoopback,
      );
      if (!urlCheck.valid) {
        return { valid: false, reason: urlCheck.reason };
      }
      const keyCheck = await validateWebPushSubscriptionKeys(address.keys);
      if (!keyCheck.valid) {
        return { valid: false, reason: keyCheck.reason };
      }
      // Hash normalized URL only (not p256dh) so key rotation on the same endpoint triggers gen+1
      const addressDigest = await sha256Hex(`webpush:${urlCheck.normalizedUrl}`);
      return {
        valid: true,
        addressDigest,
        credentialVersion: keyVersion,
      };
    },

    send: async (
      request: PushDispatchEnvelope<WebPushAddress>,
      signal?: AbortSignal,
    ): Promise<DeliveryOutcome> => {
      const urlCheck = validateEndpointForTransport(
        request.address.endpoint,
        allowlist,
        allowTestLoopback,
      );
      if (!urlCheck.valid) {
        return {
          status: 'invalid_target',
          provider: 'webpush',
          reasonCode: 'endpoint_not_allowlisted',
          attribution: 'target',
        };
      }
      const relayOrigin = urlCheck.origin;

      const serialized = serializeWebPushPayload(request.payload, options.appOrigin);
      if (!serialized.ok) {
        return {
          status: 'invalid_config',
          provider: 'webpush',
          reasonCode: 'payload_projection_rejected',
          attribution: 'payload',
        };
      }

      let encrypted: { readonly body: Uint8Array; readonly byteLength: number };
      try {
        encrypted = await encryptWebPushPayload({
          plaintext: serialized.bytes,
          uaPublicBase64Url: request.address.keys.p256dh,
          authSecretBase64Url: request.address.keys.auth,
        });
      } catch (err) {
        if (err instanceof RangeError) {
          return {
            status: 'payload_too_large',
            provider: 'webpush',
            actualBytes: serialized.bytes.byteLength + 103,
            maxBytes: MAX_WEB_PUSH_WIRE_BYTES,
          };
        }
        return {
          status: 'invalid_target',
          provider: 'webpush',
          reasonCode: 'encryption_key_invalid',
          attribution: 'target',
        };
      }

      const requestedVersion = request.credentialVersion || keyVersion;
      if (revokedSet.has(requestedVersion)) {
        return {
          status: 'invalid_config',
          provider: 'webpush',
          reasonCode: 'vapid_key_revoked',
          attribution: 'credential',
          relayOrigin,
        };
      }
      if (!ringEntries.has(requestedVersion)) {
        return {
          status: 'invalid_config',
          provider: 'webpush',
          reasonCode: 'vapid_key_version_unknown',
          attribution: 'credential',
          relayOrigin,
        };
      }

      let credentials: ImportedVapidCredentials;
      try {
        credentials = await getCredentialsForVersion(requestedVersion);
      } catch {
        return {
          status: 'invalid_config',
          provider: 'webpush',
          reasonCode: 'vapid_credentials_invalid',
          attribution: 'credential',
          relayOrigin,
        };
      }

      const now = options.clock.now();
      const authHeader = await vapidCache.getHeader(relayOrigin, credentials, now);

      // S-H8: Recompute TTL against the skew-adjusted effectiveDeadline immediately before
      // transport (after encryption & VAPID signing) so expired intents are NEVER transmitted!
      const sendNow = options.clock.now();
      const remainingSeconds = Math.floor(
        (request.effectiveDeadline.epochMilliseconds - sendNow.epochMilliseconds) / 1000,
      );
      if (remainingSeconds <= 0) {
        return { status: 'suppressed', reason: 'ttl_expired' };
      }
      const effectiveTtlSeconds = Math.min(request.ttlSeconds, remainingSeconds);

      const headers = new Headers({
        'Authorization': authHeader,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'TTL': String(effectiveTtlSeconds),
        'Urgency': request.urgency,
      });

      if (request.collapseKey) {
        headers.set('Topic', await normalizeWebPushTopic(request.collapseKey));
      }

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

      const isDefaultVendorHost = validatePushEndpointUrl(request.address.endpoint, {
        allowedHosts: DEFAULT_WEBPUSH_RELAY_ALLOWLIST,
        allowLoopbackForTesting: false,
      }).valid;
      const activeFetch = !isDefaultVendorHost && options.customOriginTransport
        ? options.customOriginTransport.fetch
        : fetchFn;

      let response: Response;
      try {
        const bodyBuffer = new Uint8Array(new ArrayBuffer(encrypted.body.byteLength));
        bodyBuffer.set(encrypted.body);
        response = await activeFetch(request.address.endpoint, {
          method: 'POST',
          headers,
          body: bodyBuffer,
          redirect: 'error',
          signal: combinedSignal,
        });
      } catch (err) {
        // Redirects throw TypeError in Fetch with redirect: 'error' — never leak Location or URL!
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('redirect')) {
          return {
            status: 'invalid_target',
            provider: 'webpush',
            reasonCode: 'redirect_blocked',
            attribution: 'target',
          };
        }
        if (signal?.aborted) {
          return {
            status: 'ambiguous_outcome',
            provider: 'webpush',
            reasonCode: 'aborted',
          };
        }
        if (timeoutSignal.aborted) {
          return {
            status: 'ambiguous_outcome',
            provider: 'webpush',
            reasonCode: 'response_timeout',
            relayOrigin,
          };
        }
        // Pre-send DNS / connection-refused errors never transmitted bytes -> retryable transient
        if (
          msg.includes('connection refused') ||
          msg.includes('dns') ||
          msg.includes('failed to lookup') ||
          msg.includes('name or service not known')
        ) {
          return {
            status: 'transient_error',
            provider: 'webpush',
            reasonCode: 'connect_failed',
            relayOrigin,
          };
        }
        return {
          status: 'ambiguous_outcome',
          provider: 'webpush',
          reasonCode: 'connection_reset_after_write',
          relayOrigin,
        };
      }

      // Always drain & bound response body to prevent resource/socket leaks
      const rawBody = await readBoundedText(response, MAX_WEBPUSH_RESPONSE_BYTES).catch(() => '');
      const httpStatus = response.status;

      // Never allow 3xx responses even from custom fetch mocks
      if (httpStatus >= 300 && httpStatus < 400) {
        return {
          status: 'invalid_target',
          provider: 'webpush',
          httpStatus,
          reasonCode: 'redirect_blocked',
          attribution: 'target',
        };
      }

      if (httpStatus === 200 || httpStatus === 201 || httpStatus === 202) {
        return {
          status: 'accepted',
          provider: 'webpush',
          httpStatus,
          relayOrigin,
          acceptedAt: options.clock.now(),
        };
      }

      if (httpStatus === 410) {
        return {
          status: 'unregistered',
          provider: 'webpush',
          httpStatus,
          reasonCode: 'gone',
          relayOrigin,
          endpointGeneration: request.endpointGeneration,
        };
      }

      if (httpStatus === 404) {
        const isAppleBadPath = rawBody.toLowerCase().includes('badpath');
        return {
          status: 'probation',
          provider: 'webpush',
          httpStatus,
          reasonCode: isAppleBadPath ? 'apple_bad_path' : 'bare_404',
          relayOrigin,
          endpointGeneration: request.endpointGeneration,
        };
      }

      if (httpStatus === 401) {
        return {
          status: 'invalid_config',
          provider: 'webpush',
          httpStatus,
          reasonCode: 'vapid_auth_rejected',
          attribution: 'credential',
          relayOrigin,
        };
      }

      if (httpStatus === 403) {
        // H7: Relays commonly return 403 for a single mismatched subscription/applicationServerKey;
        // attribute to target unless the relay explicitly identifies a VAPID credential error.
        const lower403 = rawBody.toLowerCase();
        const isVapidCredErr = lower403.includes('vapid') || lower403.includes('jwt');
        return isVapidCredErr
          ? {
            status: 'invalid_config',
            provider: 'webpush',
            httpStatus,
            reasonCode: 'vapid_auth_rejected',
            attribution: 'credential',
            relayOrigin,
          }
          : {
            status: 'invalid_target',
            provider: 'webpush',
            httpStatus,
            reasonCode: 'subscription_forbidden',
            attribution: 'target',
            relayOrigin,
          };
      }

      if (httpStatus === 413) {
        return {
          status: 'payload_too_large',
          provider: 'webpush',
          httpStatus: 413,
          actualBytes: encrypted.byteLength,
          maxBytes: MAX_WEB_PUSH_WIRE_BYTES,
        };
      }

      if (httpStatus === 429) {
        const retryAfter = parseRetryAfter(
          response.headers.get('retry-after'),
          options.clock.now(),
        );
        return {
          status: 'rate_limited',
          provider: 'webpush',
          httpStatus: 429,
          relayOrigin,
          ...(retryAfter ? { retryAfter } : {}),
        };
      }

      if (httpStatus === 400) {
        const lower = rawBody.toLowerCase();
        if (lower.includes('vapid') || lower.includes('jwt') || lower.includes('authorization')) {
          return {
            status: 'invalid_config',
            provider: 'webpush',
            httpStatus,
            reasonCode: 'vapid_malformed',
            attribution: 'credential',
          };
        }
        return {
          status: 'invalid_target',
          provider: 'webpush',
          httpStatus,
          reasonCode: 'bad_request',
          attribution: 'target',
        };
      }

      if (httpStatus === 503) {
        const retryAfter = parseRetryAfter(
          response.headers.get('retry-after'),
          options.clock.now(),
        );
        return {
          status: 'transient_error',
          provider: 'webpush',
          httpStatus,
          reasonCode: 'http_503',
          relayOrigin,
          ...(retryAfter ? { retryAfter } : {}),
        };
      }

      if (httpStatus === 500 || httpStatus === 502 || httpStatus === 504) {
        const reasonCode = httpStatus === 500
          ? 'http_500'
          : httpStatus === 502
          ? 'http_502'
          : 'http_504';
        return {
          status: 'ambiguous_outcome',
          provider: 'webpush',
          httpStatus,
          reasonCode,
          relayOrigin,
        };
      }

      return {
        status: 'transient_error',
        provider: 'webpush',
        httpStatus,
        reasonCode: `http_${httpStatus}`,
      };
    },

    health: async () => {
      if (revokedSet.has(keyVersion)) {
        return {
          ok: false,
          provider: 'webpush',
          details: `Active VAPID key version "${keyVersion}" is revoked.`,
        };
      }
      try {
        for (const ver of ringEntries.keys()) {
          if (revokedSet.has(ver)) continue;
          await getCredentialsForVersion(ver);
        }
        return { ok: true, provider: 'webpush' };
      } catch (err) {
        return {
          ok: false,
          provider: 'webpush',
          details: err instanceof Error ? err.message : 'VAPID credential import failed.',
        };
      }
    },
  });
}

/** Create a production-hardened W3C Web Push provider adapter (`redirect: 'error'`, HTTPS allowlist). */
export function createWebPushProvider(
  options: CreateWebPushProviderOptions,
): RegisteredPushProvider {
  return buildWebPushProvider({ ...options, __allowTestLoopback: false });
}
