/**
 * Bird Platform API v1 regional email transport adapter (`@netscript/email/bird`, RFC 0021 §4.3).
 *
 * Enforces regional `*.platform.bird.com` hosts (`eu1`, `us1`), rejects legacy `api.bird.com`,
 * maps `421` to `invalid_config/wrong_region`, `402` to `transient_error/wallet_exhausted`
 * (`holdScope: 'tenant_provider'`), `409` `E01004`/`RequestInProgress` vs `E01005`/`IdempotencyKeyReuse`,
 * and advertises Bird's verified 3-hour `Idempotency-Key` window (`PT3H`), status readback
 * (`GET /v1/email/messages/{id}`), and Standard Webhooks signing (`verifyBirdEmailWebhook`).
 *
 * @module
 */

import {
  classifyDefaultHttpStatus,
  composeTimeoutSignal,
  createSystemTransportClock,
  parseRetryAfter,
  readBoundedText,
  resolveSecretOrFail,
  tryParseJsonObject,
} from '../../domain/http.ts';
import {
  DEFAULT_EMAIL_TIMEOUT_MS,
  type EmailMessage,
  type EmailMessageStatusRef,
  type EmailMessageStatusResult,
  type EmailSendOptions,
  type EmailSuppressionCheck,
  type EmailTransportOutcome,
  MAX_EMAIL_RESPONSE_BYTES,
  type SecretRef,
  type SecretResolver,
  type TransportCapabilities,
  type TransportClockPort,
} from '../../domain/types.ts';
import { deriveRouteIdentity, validateEmailMessagePreHandoff } from '../../domain/validation.ts';
import type { EmailTransportPort } from '../../ports/mod.ts';
import {
  BIRD_IDEMPOTENCY_WINDOW,
  buildBirdEmailRequestBody,
  extractBirdErrorInfo,
  extractBirdMessageId,
  mapBirdStatus,
  resolveBirdBaseUrl,
} from './mapping.ts';

export { BIRD_EMAIL_REGION_HOSTS, BIRD_IDEMPOTENCY_WINDOW } from './mapping.ts';

/** Options constructing {@linkcode createBirdEmailTransport}. */
export interface BirdEmailTransportOptions {
  /** Bird Platform API v1 region key (`'eu1'` default, or `'us1'`). Mutually optional with `baseUrl`. */
  readonly region?: string;
  /** Optional explicit regional host override (`https://<region>.platform.bird.com`; rejects `api.bird.com`). */
  readonly baseUrl?: string;
  /** Allow loopback `http://127.0.0.1` / `localhost` baseUrl for tests only (default `false`). */
  readonly allowLoopbackForTesting?: boolean;
  readonly apiKey: SecretRef;
  readonly secrets: SecretResolver;
  /** Optional stable non-secret credential/account label used in `routeIdentity`. */
  readonly accountLabel?: string;
  /** Optional Bird message category (`'transactional'` default, or `'marketing'`). */
  readonly defaultCategory?: 'transactional' | 'marketing';
  /** Optional override for Bird's idempotency retention window (defaults to {@linkcode BIRD_IDEMPOTENCY_WINDOW} = 3h). */
  readonly idempotencyWindow?: Temporal.Duration;
  readonly verifiedFromDomains?: readonly string[];
  readonly allowUnverifiedFromDomain?: boolean;
  readonly maxAttachmentBytes?: number;
  readonly suppressionCheck?: EmailSuppressionCheck;
  readonly timeoutMs?: number;
  readonly clock?: TransportClockPort;
  readonly fetch?: typeof fetch;
}

/** Create a Bird Platform API v1 regional email {@linkcode EmailTransportPort} (RFC 0021 §4.3). */
export function createBirdEmailTransport(
  options: BirdEmailTransportOptions,
): EmailTransportPort {
  const provider = 'bird';
  const { baseUrl, regionTag } = resolveBirdBaseUrl(options);
  const clock = options.clock ?? createSystemTransportClock();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_EMAIL_TIMEOUT_MS);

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
      message: EmailMessage,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailTransportOutcome> => {
      const routeIdentity = await routeIdentityReady;
      const now = clock.now();
      const precheck = await validateEmailMessagePreHandoff(message, {
        provider,
        routeIdentity,
        now,
        verifiedFromDomains: options.verifiedFromDomains,
        allowUnverifiedFromDomain: options.allowUnverifiedFromDomain,
        maxAttachmentBytes: options.maxAttachmentBytes,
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
      const body = buildBirdEmailRequestBody(
        env,
        message,
        options.defaultCategory ?? 'transactional',
      );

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
        response = await fetchImpl(`${baseUrl}/v1/email/messages`, {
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
        const readRes = await readBoundedText(response, MAX_EMAIL_RESPONSE_BYTES);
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
        const id = extractBirdMessageId(parsed);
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
        return {
          status: 'provider_accepted',
          provider,
          routeIdentity,
          providerMessageId: id,
          idempotencyKey: env.idempotencyKey,
          acceptedAt: clock.now(),
          httpStatus: response.status,
        };
      }

      const errInfo = extractBirdErrorInfo(parsed);

      if (response.status === 409) {
        if (errInfo.code === 'E01005' || errInfo.name === 'IdempotencyKeyReuse') {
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
        if (errInfo.code === 'E01004' || errInfo.name === 'RequestInProgress') {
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

      if (
        response.status === 503 &&
        (errInfo.code === 'E01033' || errInfo.name === 'IdempotencyUnavailable')
      ) {
        // Bird docs: E01033 IdempotencyUnavailable means this attempt was NOT executed.
        return {
          status: 'transient_error',
          provider,
          routeIdentity,
          reasonCode: 'provider_unavailable',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: true,
          holdScope: 'message',
          ...(retryAfter ? { retryAfter } : {}),
          httpStatus: 503,
        };
      }

      if (
        response.status === 422 &&
        /unverified|domain|sender/i.test(`${errInfo.name} ${errInfo.message}`)
      ) {
        return {
          status: 'invalid_config',
          provider,
          routeIdentity,
          reasonCode: 'misconfigured_sender',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: false,
          httpStatus: 422,
        };
      }

      return classifyDefaultHttpStatus({
        status: response.status,
        provider,
        routeIdentity,
        idempotencyKey: env.idempotencyKey,
        retryAfter,
        retryPolicy: ambiguousRetryPolicy,
        idempotencyWindow,
      });
    },

    getMessageStatus: async (
      ref: EmailMessageStatusRef,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailMessageStatusResult> => {
      const routeIdentity = await routeIdentityReady;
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
          `${baseUrl}/v1/email/messages/${encodeURIComponent(ref.providerMessageId)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${secretRes.secret}` },
            redirect: 'error',
            signal: composed.signal,
          },
        );
        const { text } = await readBoundedText(res, MAX_EMAIL_RESPONSE_BYTES);
        if (res.status < 200 || res.status >= 300) {
          return {
            provider,
            providerMessageId: ref.providerMessageId,
            status: 'unknown',
            reasonCode: `http_${res.status}`,
          };
        }
        const json = tryParseJsonObject(text);
        const dataObj = json && typeof json.data === 'object' && json.data !== null
          ? json.data as Readonly<Record<string, unknown>>
          : json;
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: mapBirdStatus(dataObj?.status),
          updatedAt: clock.now(),
        };
      } catch {
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'status_lookup_failed',
        };
      } finally {
        composed.cleanup();
      }
    },
  };
}
