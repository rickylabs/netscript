/**
 * Hardened Firebase Cloud Messaging (FCM) HTTP v1 provider adapter implementing:
 * - Discriminated `FcmTargetAddress` (`token` | `fid`)
 * - Cross-platform expiry parity (`android.ttl`, `webpush.headers.TTL`, `apns.headers['apns-expiration']`)
 * - Silent data-only push support (`apns-priority: '5'` + `content-available: 1`)
 * - Reserved data key & 4 KiB payload cap validation pre-network
 * - `error.details[].errorCode`-first error classification + single forced OAuth `401` refresh
 *
 * @module
 */

import {
  computeClampedPushTtl,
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
import { resolveSafeAppUrl, sha256Hex } from '@netscript/plugin-notifications-core/ports/security';
import { createFcmAccessTokenProvider } from '../auth/oauth2.ts';
import {
  DEFAULT_FCM_API_BASE_URL,
  DEFAULT_FCM_TIMEOUT_MS,
  DEFAULT_FCM_TOKEN_URL,
  type FcmServiceAccountCredentials,
  type FcmTargetAddress,
  FcmTargetAddressSchema,
  isReservedFcmDataKey,
  MAX_FCM_PAYLOAD_BYTES,
  MAX_FCM_RESPONSE_BYTES,
  MIN_FCM_QUOTA_BACKOFF_SECONDS,
} from '../domain/mod.ts';

const TEXT_ENCODER = new TextEncoder();

/** Configuration for {@linkcode createFcmProvider}. */
export interface CreateFcmProviderOptions {
  /** Google Cloud / Firebase service account credentials. */
  readonly credentials: FcmServiceAccountCredentials;
  /** Allowlisted application origin for validating optional `navigate` URLs. */
  readonly appOrigin: string;
  /** Logical credential version tag (default `credentials.privateKeyId ?? 'v1'`). */
  readonly credentialVersion?: string;
  /** Injectable clock port (zero ambient `Date`). */
  readonly clock: NotificationClockPort;
  /** Optional custom `fetch` implementation. */
  readonly fetch?: typeof globalThis.fetch;
  /** Per-request network timeout in milliseconds (default `10_000`). */
  readonly timeoutMs?: number;
}

/** @internal Transport options allowing loopback test URLs exclusively from `./testing`. */
export interface InternalFcmTransportOptions extends CreateFcmProviderOptions {
  /** @internal Test-only FCM API base URL override. */
  readonly __testApiBaseUrl?: string;
  /** @internal Test-only OAuth2 token URL override. */
  readonly __testTokenUrl?: string;
}

interface ParsedFcmError {
  readonly fcmErrorCode?: string;
  readonly grpcStatus?: string;
}

function parseFcmErrorPayload(rawBody: string): ParsedFcmError {
  if (!rawBody) return {};
  try {
    const parsed = JSON.parse(rawBody) as {
      readonly error?: {
        readonly status?: unknown;
        readonly details?: readonly { readonly '@type'?: unknown; readonly errorCode?: unknown }[];
      };
    };
    const err = parsed.error;
    if (!err) return {};
    let fcmErrorCode: string | undefined;
    if (Array.isArray(err.details)) {
      for (const detail of err.details) {
        if (typeof detail?.errorCode === 'string' && detail.errorCode.length > 0) {
          fcmErrorCode = detail.errorCode;
          break;
        }
      }
    }
    return {
      ...(fcmErrorCode ? { fcmErrorCode } : {}),
      ...(typeof err.status === 'string' ? { grpcStatus: err.status } : {}),
    };
  } catch {
    return {};
  }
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

const SAFE_COLLAPSE_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

function buildFcmMessagePayload(input: {
  readonly address: FcmTargetAddress;
  readonly projection: PushProjection;
  readonly ttlSeconds: number;
  readonly effectiveDeadline: Temporal.Instant;
  readonly urgency: 'very-low' | 'low' | 'normal' | 'high';
  readonly collapseKey?: string;
  readonly appOrigin: string;
  readonly now: Temporal.Instant;
}):
  | { readonly ok: true; readonly jsonBytes: Uint8Array }
  | {
    readonly ok: false;
    readonly kind: 'payload_too_large';
    readonly actualBytes: number;
  }
  | { readonly ok: false; readonly kind: 'invalid_payload'; readonly reasonCode: string } {
  const dataEntries: Record<string, string> = {};
  if (input.projection.data) {
    for (const [k, v] of Object.entries(input.projection.data)) {
      if (isReservedFcmDataKey(k)) {
        return { ok: false, kind: 'invalid_payload', reasonCode: 'reserved_fcm_data_key' };
      }
      dataEntries[k] = v;
    }
  }

  if (input.collapseKey !== undefined && !SAFE_COLLAPSE_KEY_PATTERN.test(input.collapseKey)) {
    return { ok: false, kind: 'invalid_payload', reasonCode: 'invalid_collapse_key' };
  }

  const navigateRaw = input.projection.navigate;
  let resolvedNavigate: string | undefined;
  if (navigateRaw !== undefined) {
    const safeNav = resolveSafeAppUrl(navigateRaw, input.appOrigin);
    if (!safeNav.valid) {
      return { ok: false, kind: 'invalid_payload', reasonCode: 'unsafe_navigate_url' };
    }
    resolvedNavigate = safeNav.href;
  }

  const isSilent = input.projection.mode === 'standard' && input.projection.silent === true;
  // Cap APNs expiration to match Android/WebPush 28-day ceiling parity (ttlSeconds already clamped)
  const cappedDeadlineMs = Math.min(
    input.effectiveDeadline.epochMilliseconds,
    input.now.epochMilliseconds + input.ttlSeconds * 1000,
  );
  const apnsExpiration = String(Math.floor(cappedDeadlineMs / 1000));
  const androidPriority = input.urgency === 'high' ? 'HIGH' : 'NORMAL';

  const message: Record<string, unknown> = {
    ...(input.address.kind === 'token'
      ? { token: input.address.token }
      : { fid: input.address.fid }),
  };

  if (Object.keys(dataEntries).length > 0) {
    message.data = dataEntries;
  }

  if (isSilent) {
    // Silent data-only push: omit visible notification blocks, configure APNs background wake
    message.android = {
      ttl: `${input.ttlSeconds}s`,
      priority: androidPriority,
      ...(input.collapseKey ? { collapse_key: input.collapseKey } : {}),
    };
    message.webpush = {
      headers: {
        TTL: String(input.ttlSeconds),
        Urgency: input.urgency,
        ...(input.collapseKey ? { Topic: input.collapseKey } : {}),
      },
    };
    message.apns = {
      headers: {
        'apns-expiration': apnsExpiration,
        'apns-priority': '5',
        'apns-push-type': 'background',
        ...(input.collapseKey ? { 'apns-collapse-id': input.collapseKey } : {}),
      },
      payload: {
        aps: {
          'content-available': 1,
        },
      },
    };
  } else {
    const title = input.projection.title;
    const body = input.projection.body;
    if (title !== undefined || body !== undefined) {
      message.notification = {
        ...(title !== undefined ? { title } : {}),
        ...(body !== undefined ? { body } : {}),
      };
    }

    const androidNotification: Record<string, unknown> = {
      ...(input.projection.channelId ? { channel_id: input.projection.channelId } : {}),
      ...(input.projection.tag ? { tag: input.projection.tag } : {}),
    };
    message.android = {
      ttl: `${input.ttlSeconds}s`,
      priority: androidPriority,
      ...(input.collapseKey ? { collapse_key: input.collapseKey } : {}),
      ...(Object.keys(androidNotification).length > 0 ? { notification: androidNotification } : {}),
    };

    message.webpush = {
      headers: {
        TTL: String(input.ttlSeconds),
        Urgency: input.urgency,
        ...(input.collapseKey ? { Topic: input.collapseKey } : {}),
      },
      ...(resolvedNavigate ? { fcm_options: { link: resolvedNavigate } } : {}),
    };

    const badge = input.projection.mode === 'declarative'
      ? input.projection.appBadge
      : input.projection.badge;
    message.apns = {
      headers: {
        'apns-expiration': apnsExpiration,
        'apns-priority': input.urgency === 'high' ? '10' : '5',
        ...(input.collapseKey ? { 'apns-collapse-id': input.collapseKey } : {}),
      },
      ...(badge !== undefined ? { payload: { aps: { badge } } } : {}),
    };
  }

  const jsonBytes = TEXT_ENCODER.encode(JSON.stringify({ message }));
  if (jsonBytes.byteLength > MAX_FCM_PAYLOAD_BYTES) {
    return { ok: false, kind: 'payload_too_large', actualBytes: jsonBytes.byteLength };
  }
  return { ok: true, jsonBytes };
}

/** @internal Shared factory used by both production `createFcmProvider` and `./testing`. */
export function buildFcmProvider(options: InternalFcmTransportOptions): RegisteredPushProvider {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FCM_TIMEOUT_MS;
  const apiBaseUrl = (options.__testApiBaseUrl ?? DEFAULT_FCM_API_BASE_URL).replace(/\/$/, '');
  const tokenUrl = options.__testTokenUrl ?? DEFAULT_FCM_TOKEN_URL;
  const relayOrigin = new URL(apiBaseUrl).origin;
  const sendEndpoint = `${apiBaseUrl}/v1/projects/${
    encodeURIComponent(options.credentials.projectId)
  }/messages:send`;
  const credentialVersion = options.credentialVersion ?? options.credentials.privateKeyId ?? 'v1';

  const tokenProvider = createFcmAccessTokenProvider({
    credentials: options.credentials,
    clock: options.clock,
    tokenUrl,
    fetch: fetchFn,
    timeoutMs,
  });

  async function executeSendAttempt(
    accessToken: string,
    bodyBytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly response: Response; readonly rawBody: string }
    | { readonly ok: false; readonly outcome: DeliveryOutcome }
  > {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response: Response;
    try {
      const buf = new Uint8Array(new ArrayBuffer(bodyBytes.byteLength));
      buf.set(bodyBytes);
      response = await fetchFn(sendEndpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: buf,
        redirect: 'error',
        signal: combinedSignal,
      });
    } catch {
      if (signal?.aborted) {
        return {
          ok: false,
          outcome: {
            status: 'ambiguous_outcome',
            provider: 'fcm',
            reasonCode: 'aborted',
            relayOrigin,
          },
        };
      }
      if (timeoutSignal.aborted) {
        return {
          ok: false,
          outcome: {
            status: 'ambiguous_outcome',
            provider: 'fcm',
            reasonCode: 'response_timeout',
            relayOrigin,
          },
        };
      }
      return {
        ok: false,
        outcome: {
          status: 'ambiguous_outcome',
          provider: 'fcm',
          reasonCode: 'connection_reset_after_write',
          relayOrigin,
        },
      };
    }

    const rawBody = await readBoundedText(response, MAX_FCM_RESPONSE_BYTES).catch(() => '');
    return { ok: true, response, rawBody };
  }

  function classifyFcmResponse(
    httpStatus: number,
    rawBody: string,
    retryAfterHeader: string | null,
    endpointGeneration: number,
  ): DeliveryOutcome {
    if (httpStatus >= 200 && httpStatus < 300) {
      let providerMessageId: string | undefined;
      try {
        const parsed = JSON.parse(rawBody) as { readonly name?: unknown };
        if (typeof parsed.name === 'string') providerMessageId = parsed.name;
      } catch {
        // Non-fatal: accepted even without message name
      }
      return {
        status: 'accepted',
        provider: 'fcm',
        httpStatus,
        ...(providerMessageId ? { providerMessageId } : {}),
        relayOrigin,
        acceptedAt: options.clock.now(),
      };
    }

    const { fcmErrorCode } = parseFcmErrorPayload(rawBody);
    const retryAfter = parseRetryAfter(retryAfterHeader, options.clock.now());

    // Error-code-first precedence (RFC §4.3.3) BEFORE HTTP status
    if (fcmErrorCode === 'UNREGISTERED') {
      return {
        status: 'unregistered',
        provider: 'fcm',
        httpStatus,
        reasonCode: 'UNREGISTERED',
        relayOrigin,
        endpointGeneration,
      };
    }

    if (fcmErrorCode === 'SENDER_ID_MISMATCH') {
      return {
        status: 'invalid_target',
        provider: 'fcm',
        httpStatus,
        reasonCode: 'SENDER_ID_MISMATCH',
        attribution: 'target',
        relayOrigin,
      };
    }

    if (fcmErrorCode === 'THIRD_PARTY_AUTH_ERROR') {
      return {
        status: 'invalid_config',
        provider: 'fcm',
        httpStatus,
        reasonCode: 'THIRD_PARTY_AUTH_ERROR',
        attribution: 'credential',
        relayOrigin,
      };
    }

    if (fcmErrorCode === 'INVALID_ARGUMENT') {
      const lower = rawBody.toLowerCase();
      const isBadToken = lower.includes('registration token') ||
        lower.includes('not a valid fcm') ||
        lower.includes('invalid registration');
      return {
        status: 'invalid_target',
        provider: 'fcm',
        httpStatus,
        reasonCode: 'INVALID_ARGUMENT',
        attribution: isBadToken ? 'target' : 'payload',
        relayOrigin,
      };
    }

    if (fcmErrorCode === 'QUOTA_EXCEEDED') {
      const effectiveRetry = retryAfter &&
          retryAfter.total({ unit: 'seconds' }) >= MIN_FCM_QUOTA_BACKOFF_SECONDS
        ? retryAfter
        : Temporal.Duration.from({ seconds: MIN_FCM_QUOTA_BACKOFF_SECONDS });
      return {
        status: 'rate_limited',
        provider: 'fcm',
        httpStatus: 429,
        retryAfter: effectiveRetry,
        relayOrigin,
      };
    }

    if (fcmErrorCode === 'UNAVAILABLE' || fcmErrorCode === 'INTERNAL') {
      return {
        status: 'transient_error',
        provider: 'fcm',
        httpStatus,
        reasonCode: fcmErrorCode,
        ...(retryAfter ? { retryAfter } : {}),
        relayOrigin,
      };
    }

    // Fallback HTTP status classification when typed FCM errorCode is absent
    if (httpStatus === 401 || httpStatus === 403) {
      return {
        status: 'invalid_config',
        provider: 'fcm',
        httpStatus,
        reasonCode: `http_${httpStatus}`,
        attribution: 'credential',
        relayOrigin,
      };
    }

    if (httpStatus === 429) {
      const effectiveRetry = retryAfter &&
          retryAfter.total({ unit: 'seconds' }) >= MIN_FCM_QUOTA_BACKOFF_SECONDS
        ? retryAfter
        : Temporal.Duration.from({ seconds: MIN_FCM_QUOTA_BACKOFF_SECONDS });
      return {
        status: 'rate_limited',
        provider: 'fcm',
        httpStatus: 429,
        retryAfter: effectiveRetry,
        relayOrigin,
      };
    }

    if (httpStatus === 503) {
      return {
        status: 'transient_error',
        provider: 'fcm',
        httpStatus,
        reasonCode: 'http_503',
        ...(retryAfter ? { retryAfter } : {}),
        relayOrigin,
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
        provider: 'fcm',
        httpStatus,
        reasonCode,
        relayOrigin,
      };
    }

    if (httpStatus === 404) {
      return {
        status: 'probation',
        provider: 'fcm',
        httpStatus,
        reasonCode: 'bare_404',
        relayOrigin,
        endpointGeneration,
      };
    }

    return {
      status: 'transient_error',
      provider: 'fcm',
      httpStatus,
      reasonCode: `http_${httpStatus}`,
      relayOrigin,
    };
  }

  return registerPushProvider<FcmTargetAddress>({
    provider: 'fcm',
    credentialVersion,
    addressSchema: FcmTargetAddressSchema,

    validateAddress: async (address) => {
      const raw = address.kind === 'token' ? `token:${address.token}` : `fid:${address.fid}`;
      const addressDigest = await sha256Hex(`fcm:${options.credentials.projectId}:${raw}`);
      return {
        valid: true,
        addressDigest,
        credentialVersion,
      };
    },

    send: async (
      request: PushDispatchEnvelope<FcmTargetAddress>,
      signal?: AbortSignal,
    ): Promise<DeliveryOutcome> => {
      // Pre-validate payload structure & size before touching OAuth
      const precheck = buildFcmMessagePayload({
        address: request.address,
        projection: request.payload,
        ttlSeconds: request.ttlSeconds,
        effectiveDeadline: request.effectiveDeadline,
        urgency: request.urgency,
        collapseKey: request.collapseKey,
        appOrigin: options.appOrigin,
        now: options.clock.now(),
      });
      if (!precheck.ok) {
        if (precheck.kind === 'payload_too_large') {
          return {
            status: 'payload_too_large',
            provider: 'fcm',
            actualBytes: precheck.actualBytes,
            maxBytes: MAX_FCM_PAYLOAD_BYTES,
          };
        }
        return {
          status: 'invalid_target',
          provider: 'fcm',
          reasonCode: precheck.reasonCode,
          attribution: 'payload',
          relayOrigin,
        };
      }

      const tokenRes = await tokenProvider.getAccessToken({ signal });
      if (!tokenRes.ok) {
        return tokenRes.transient
          ? {
            status: 'transient_error',
            provider: 'fcm',
            reasonCode: tokenRes.reason,
            relayOrigin,
          }
          : {
            status: 'invalid_config',
            provider: 'fcm',
            reasonCode: tokenRes.reason,
            attribution: 'credential',
            relayOrigin,
          };
      }

      // Recompute clamped TTL AFTER OAuth token fetch (RFC §4.2.4)
      const postAuthNow = options.clock.now();
      const postAuthTtl = computeClampedPushTtl({
        now: postAuthNow,
        expiresAt: request.effectiveDeadline,
      });
      if (!postAuthTtl.ok) {
        return { status: 'suppressed', reason: 'ttl_expired' };
      }
      const built = buildFcmMessagePayload({
        address: request.address,
        projection: request.payload,
        ttlSeconds: Math.min(request.ttlSeconds, postAuthTtl.ttlSeconds),
        effectiveDeadline: request.effectiveDeadline,
        urgency: request.urgency,
        collapseKey: request.collapseKey,
        appOrigin: options.appOrigin,
        now: postAuthNow,
      });
      if (!built.ok) {
        return {
          status: 'invalid_target',
          provider: 'fcm',
          reasonCode: 'payload_rebuild_failed',
          attribution: 'payload',
          relayOrigin,
        };
      }

      const first = await executeSendAttempt(tokenRes.accessToken, built.jsonBytes, signal);
      if (!first.ok) return first.outcome;

      // Single forced OAuth token refresh on HTTP 401 ONLY when errorCode !== THIRD_PARTY_AUTH_ERROR
      if (first.response.status === 401) {
        const { fcmErrorCode } = parseFcmErrorPayload(first.rawBody);
        if (fcmErrorCode !== 'THIRD_PARTY_AUTH_ERROR') {
          const refreshed = await tokenProvider.getAccessToken({ forceRefresh: true, signal });
          if (!refreshed.ok) {
            return refreshed.transient
              ? {
                status: 'transient_error',
                provider: 'fcm',
                reasonCode: refreshed.reason,
                relayOrigin,
              }
              : {
                status: 'invalid_config',
                provider: 'fcm',
                reasonCode: refreshed.reason,
                attribution: 'credential',
                relayOrigin,
              };
          }

          // Recompute clamped TTL after OAuth refresh against immutable effectiveDeadline
          const refreshNow = options.clock.now();
          const recomputed = computeClampedPushTtl({
            now: refreshNow,
            expiresAt: request.effectiveDeadline,
          });
          if (!recomputed.ok) {
            return { status: 'suppressed', reason: 'ttl_expired' };
          }
          const rebuilt = buildFcmMessagePayload({
            address: request.address,
            projection: request.payload,
            ttlSeconds: Math.min(request.ttlSeconds, recomputed.ttlSeconds),
            effectiveDeadline: request.effectiveDeadline,
            urgency: request.urgency,
            collapseKey: request.collapseKey,
            appOrigin: options.appOrigin,
            now: refreshNow,
          });
          if (!rebuilt.ok) {
            return {
              status: 'invalid_target',
              provider: 'fcm',
              reasonCode: 'payload_rebuild_failed',
              attribution: 'payload',
              relayOrigin,
            };
          }

          const second = await executeSendAttempt(refreshed.accessToken, rebuilt.jsonBytes, signal);
          if (!second.ok) return second.outcome;
          return classifyFcmResponse(
            second.response.status,
            second.rawBody,
            second.response.headers.get('retry-after'),
            request.endpointGeneration,
          );
        }
      }

      return classifyFcmResponse(
        first.response.status,
        first.rawBody,
        first.response.headers.get('retry-after'),
        request.endpointGeneration,
      );
    },

    health: async () => {
      try {
        await tokenProvider.verifyKey();
        return { ok: true, provider: 'fcm' };
      } catch (err) {
        return {
          ok: false,
          provider: 'fcm',
          details: err instanceof Error ? err.message : 'Service account key invalid.',
        };
      }
    },
  });
}

/** Create a production Firebase Cloud Messaging (FCM) HTTP v1 provider adapter. */
export function createFcmProvider(options: CreateFcmProviderOptions): RegisteredPushProvider {
  return buildFcmProvider({
    credentials: options.credentials,
    appOrigin: options.appOrigin,
    ...(options.credentialVersion !== undefined
      ? { credentialVersion: options.credentialVersion }
      : {}),
    clock: options.clock,
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
}
