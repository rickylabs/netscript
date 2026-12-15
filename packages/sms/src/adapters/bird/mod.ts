/**
 * Bird Platform API v1 regional SMS transport adapter (`@netscript/sms/bird`, RFC 0021 §4.4).
 *
 * Enforces regional `*.platform.bird.com` hosts (`eu1`, `us1`), rejects legacy `api.bird.com`,
 * sends `{ to, from, text, category }` (**strictly `text`, never `body`**) to
 * `POST /v1/sms/messages`, maps `402` (`E07001`/`WalletInsufficientBalance`) to
 * `transient_error/wallet_exhausted` (`holdScope: 'tenant_provider'`), `421` to
 * `invalid_config/wrong_region`, `409` `E01004`/`E01005`, advertises Bird's 3-hour
 * `Idempotency-Key` window (`PT3H`), status readback (`GET /v1/sms/messages/{id}`), and
 * Standard Webhooks signing (`verifyBirdSmsWebhook`).
 *
 * @module
 */

import {
  classifyDefaultSmsHttpStatus,
  composeTimeoutSignal,
  createSystemTransportClock,
  parseRetryAfter,
  readBoundedText,
  resolveSecretOrFail,
  tryParseJsonObject,
} from '../../domain/http.ts';
import { deriveRouteIdentity, validateSmsMessagePreHandoff } from '../../domain/text.ts';
import {
  DEFAULT_SMS_TIMEOUT_MS,
  MAX_SMS_RESPONSE_BYTES,
  type SecretRef,
  type SecretResolver,
  type SmsCategory,
  type SmsMessage,
  type SmsMessageStatusRef,
  type SmsMessageStatusResult,
  type SmsSendOptions,
  type SmsSuppressionCheck,
  type SmsTransportOutcome,
  type TransportCapabilities,
  type TransportClockPort,
} from '../../domain/types.ts';
import type { SmsTransportPort } from '../../ports/mod.ts';
import {
  BIRD_IDEMPOTENCY_WINDOW,
  BIRD_SMS_REGION_HOSTS,
  buildBirdSmsRequestBody,
  extractBirdSegmentCount,
  extractBirdSmsErrorInfo,
  extractBirdSmsMessageId,
  mapBirdSmsStatus,
  resolveBirdSmsBaseUrl,
} from './mapping.ts';

export { BIRD_IDEMPOTENCY_WINDOW, BIRD_SMS_REGION_HOSTS };

/** Options constructing {@linkcode createBirdSmsTransport}. */
export interface BirdSmsTransportOptions {
  /** Bird Platform API v1 region key (`'eu1'` default, or `'us1'`). */
  readonly region?: string;
  /** Optional explicit regional host override (`https://<region>.platform.bird.com`; rejects `api.bird.com`). */
  readonly baseUrl?: string;
  /** Allow loopback `http://127.0.0.1` / `localhost` baseUrl for tests only (default `false`). */
  readonly allowLoopbackForTesting?: boolean;
  readonly apiKey: SecretRef;
  readonly secrets: SecretResolver;
  /** Optional stable non-secret credential/account label used in `routeIdentity`. */
  readonly accountLabel?: string;
  /** Optional default sender (E.164 phone number or alphanumeric sender ID) when `message.from` is omitted. */
  readonly defaultFrom?: string;
  /** Optional default Bird SMS category (`'transactional'` default, `'otp'`, or `'marketing'`). */
  readonly defaultCategory?: SmsCategory;
  /** Optional default max segments allowed per message (default `4`). */
  readonly maxSegments?: number;
  /** Whether UCS-2 messages are permitted by default (default `true`; set `false` for OTP transports). */
  readonly allowUcs2?: boolean;
  /** Optional override for Bird's idempotency retention window (defaults to {@linkcode BIRD_IDEMPOTENCY_WINDOW} = 3h). */
  readonly idempotencyWindow?: Temporal.Duration;
  readonly suppressionCheck?: SmsSuppressionCheck;
  readonly timeoutMs?: number;
  readonly clock?: TransportClockPort;
  readonly fetch?: typeof fetch;
}

/** Create a Bird Platform API v1 regional SMS {@linkcode SmsTransportPort} (RFC 0021 §4.4). */
export function createBirdSmsTransport(options: BirdSmsTransportOptions): SmsTransportPort {
  const provider = 'bird';
  const { baseUrl, regionTag } = resolveBirdSmsBaseUrl(options);
  const clock = options.clock ?? createSystemTransportClock();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_SMS_TIMEOUT_MS);

  const idempotencyWindow = options.idempotencyWindow ?? BIRD_IDEMPOTENCY_WINDOW;
  const ambiguousRetryPolicy = 'same_idempotency_key_only' as const;

  const capabilities: TransportCapabilities = {
    providerIdempotencyKey: true,
    idempotencyWindow,
    statusReadback: true,
    signedWebhooks: true,
  };

  let cachedRouteIdentity = `${provider}:${regionTag}:default`;
  const routeIdentityReady = deriveRouteIdentity(
    provider,
    regionTag,
    options.accountLabel ??
      `${options.apiKey.kind}:${
        'name' in options.apiKey
          ? options.apiKey.name
          : 'path' in options.apiKey
          ? options.apiKey.path
          : options.apiKey.id
      }`,
  ).then((id) => {
    cachedRouteIdentity = id;
    return id;
  });

  return {
    provider,
    get routeIdentity(): string {
      return cachedRouteIdentity;
    },
    capabilities,
    send: async (
      message: SmsMessage,
      sendOptions?: SmsSendOptions,
    ): Promise<SmsTransportOutcome> => {
      const routeIdentity = await routeIdentityReady;
      const now = clock.now();
      const precheck = await validateSmsMessagePreHandoff(message, {
        provider,
        routeIdentity,
        now,
        defaultFrom: options.defaultFrom,
        defaultCategory: options.defaultCategory,
        defaultMaxSegments: options.maxSegments,
        defaultAllowUcs2: options.allowUcs2,
        suppressionCheck: options.suppressionCheck,
        signal: sendOptions?.signal,
      });
      if (!precheck.ok) return precheck.outcome;

      const secretRes = await resolveSecretOrFail(options.apiKey, options.secrets, {
        provider,
        routeIdentity,
        signal: sendOptions?.signal,
      });
      if (!secretRes.ok) return secretRes.outcome;

      const env = precheck.envelope;
      const body = buildBirdSmsRequestBody(env);

      if (sendOptions?.signal?.aborted) {
        return {
          status: 'transient_error',
          provider,
          routeIdentity,
          reasonCode: 'network_pre_handoff',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: true,
          holdScope: 'message',
        };
      }

      const composed = composeTimeoutSignal(sendOptions?.signal, timeoutMs);
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/v1/sms/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretRes.secret}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Idempotency-Key': env.idempotencyKey,
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: composed.signal,
        });
      } catch (err) {
        composed.cleanup();
        const isRedirectErr = err instanceof TypeError && /redirect/i.test(err.message);
        if (isRedirectErr) {
          return {
            status: 'invalid_config',
            provider,
            routeIdentity,
            reasonCode: 'invalid_endpoint',
            preHandoff: true,
            rejectedBy: 'local',
            retryable: false,
          };
        }
        return {
          status: 'ambiguous',
          provider,
          routeIdentity,
          idempotencyKey: env.idempotencyKey,
          reasonCode: composed.didTimeout()
            ? 'response_timeout'
            : sendOptions?.signal?.aborted
            ? 'aborted'
            : 'connection_reset_after_write',
          preHandoff: false,
          retryPolicy: ambiguousRetryPolicy,
          idempotencyWindow,
        };
      }

      let bodyText: string;
      try {
        const readRes = await readBoundedText(response, MAX_SMS_RESPONSE_BYTES);
        bodyText = readRes.text;
      } catch {
        composed.cleanup();
        return {
          status: 'ambiguous',
          provider,
          routeIdentity,
          idempotencyKey: env.idempotencyKey,
          reasonCode: composed.didTimeout() ? 'response_timeout' : 'connection_reset_after_write',
          preHandoff: false,
          retryPolicy: ambiguousRetryPolicy,
          idempotencyWindow,
          httpStatus: response.status,
        };
      } finally {
        composed.cleanup();
      }

      const parsed = tryParseJsonObject(bodyText);
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'), clock.now());

      if (response.status >= 200 && response.status < 300) {
        const id = extractBirdSmsMessageId(parsed);
        if (!id) {
          return {
            status: 'ambiguous',
            provider,
            routeIdentity,
            idempotencyKey: env.idempotencyKey,
            reasonCode: 'unparseable_success_response',
            preHandoff: false,
            retryPolicy: ambiguousRetryPolicy,
            idempotencyWindow,
            httpStatus: response.status,
          };
        }
        const replayed = response.headers.get('idempotency-replayed')?.toLowerCase() === 'true';
        return {
          status: 'provider_accepted',
          provider,
          routeIdentity,
          providerMessageId: id,
          idempotencyKey: env.idempotencyKey,
          acceptedAt: clock.now(),
          segmentCount: env.analysis.segments,
          encoding: env.analysis.encoding,
          httpStatus: response.status,
          ...(replayed ? { idempotencyReplayed: true } : {}),
        };
      }

      const errInfo = extractBirdSmsErrorInfo(parsed);

      if (
        response.status === 402 ||
        errInfo.code === 'E07001' ||
        errInfo.name === 'WalletInsufficientBalance'
      ) {
        return {
          status: 'transient_error',
          provider,
          routeIdentity,
          reasonCode: 'wallet_exhausted',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: true,
          holdScope: 'tenant_provider',
          ...(retryAfter ? { retryAfter } : {}),
          httpStatus: response.status,
        };
      }

      if (response.status === 409) {
        const code = errInfo.code?.toUpperCase();
        const name = errInfo.name?.toLowerCase();
        if (code === 'E01005' || name === 'idempotencykeyreuse') {
          return {
            status: 'failed',
            provider,
            routeIdentity,
            reasonCode: 'idempotency_payload_mismatch',
            preHandoff: true,
            rejectedBy: 'provider',
            retryable: false,
            httpStatus: 409,
          };
        }
        if (code === 'E01004' || name === 'requestinprogress') {
          return {
            status: 'transient_error',
            provider,
            routeIdentity,
            reasonCode: 'idempotency_in_flight',
            preHandoff: true,
            rejectedBy: 'provider',
            retryable: true,
            holdScope: 'message',
            ...(retryAfter ? { retryAfter } : {}),
            httpStatus: 409,
          };
        }
        return {
          status: 'ambiguous',
          provider,
          routeIdentity,
          idempotencyKey: env.idempotencyKey,
          reasonCode: 'conflict_unverified',
          preHandoff: false,
          retryPolicy: ambiguousRetryPolicy,
          idempotencyWindow,
          httpStatus: 409,
        };
      }

      return classifyDefaultSmsHttpStatus({
        status: response.status,
        provider,
        routeIdentity,
        idempotencyKey: env.idempotencyKey,
        retryPolicy: ambiguousRetryPolicy,
        idempotencyWindow,
        retryAfter,
      });
    },

    getMessageStatus: async (
      ref: SmsMessageStatusRef,
      sendOptions?: SmsSendOptions,
    ): Promise<SmsMessageStatusResult> => {
      const routeIdentity = await routeIdentityReady;
      if (ref.provider !== undefined && ref.provider !== provider) {
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        };
      }
      if (ref.routeIdentity !== undefined && ref.routeIdentity !== routeIdentity) {
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        };
      }
      const secretRes = await resolveSecretOrFail(options.apiKey, options.secrets, {
        provider,
        routeIdentity,
        signal: sendOptions?.signal,
      });
      if (!secretRes.ok) {
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'missing_secret',
        };
      }

      const composed = composeTimeoutSignal(sendOptions?.signal, timeoutMs);
      try {
        const res = await fetchImpl(
          `${baseUrl}/v1/sms/messages/${encodeURIComponent(ref.providerMessageId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${secretRes.secret}`,
              Accept: 'application/json',
            },
            redirect: 'error',
            signal: composed.signal,
          },
        );
        const { text } = await readBoundedText(res, MAX_SMS_RESPONSE_BYTES);
        if (!res.ok) {
          return {
            provider,
            providerMessageId: ref.providerMessageId,
            status: 'unknown',
            reasonCode: `http_${res.status}`,
          };
        }
        const parsed = tryParseJsonObject(text);
        const data = typeof parsed?.data === 'object' && parsed.data !== null &&
            !Array.isArray(parsed.data)
          ? parsed.data as Readonly<Record<string, unknown>>
          : parsed;
        const segmentCount = extractBirdSegmentCount(parsed);
        let updatedAt: Temporal.Instant | undefined;
        const rawUpdated = data?.updated_at ?? data?.updatedAt ?? data?.created_at;
        if (typeof rawUpdated === 'string') {
          try {
            updatedAt = Temporal.Instant.from(rawUpdated);
          } catch {
            updatedAt = undefined;
          }
        }
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: mapBirdSmsStatus(data?.status),
          ...(segmentCount !== undefined ? { segmentCount } : {}),
          ...(updatedAt ? { updatedAt } : {}),
        };
      } catch {
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'status_fetch_failed',
        };
      } finally {
        composed.cleanup();
      }
    },
  };
}
