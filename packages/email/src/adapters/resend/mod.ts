/**
 * Resend HTTP API v1 email transport adapter (`@netscript/email/resend`, RFC 0021 §4.3).
 *
 * Implements Resend's normative 24-hour `Idempotency-Key` window, `409` error classification
 * (`invalid_idempotent_request` vs `concurrent_idempotent_requests`), `403` domain-unverified
 * mapping, `429` rate vs daily/monthly quota holds, `redirect: 'error'`, and 64 KiB response cap.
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
  uint8ArrayToBase64,
  validateProviderBaseUrl,
} from '../../domain/http.ts';
import {
  DEFAULT_EMAIL_TIMEOUT_MS,
  type EmailAddress,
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

const DEFAULT_RESEND_BASE_URL = 'https://api.resend.com';
const RESEND_IDEMPOTENCY_WINDOW: Temporal.Duration = Temporal.Duration.from({ hours: 24 });

const RESEND_CAPABILITIES: TransportCapabilities = {
  providerIdempotencyKey: true,
  idempotencyWindow: RESEND_IDEMPOTENCY_WINDOW,
  statusReadback: true,
  signedWebhooks: true,
};

/** Options constructing {@linkcode createResendEmailTransport}. */
export interface ResendEmailTransportOptions {
  readonly apiKey: SecretRef;
  readonly secrets: SecretResolver;
  /** Optional API base URL override (default `'https://api.resend.com'`). */
  readonly baseUrl?: string;
  /** Allow loopback `http://127.0.0.1` / `localhost` baseUrl for tests only (default `false`). */
  readonly allowLoopbackForTesting?: boolean;
  /** Optional stable non-secret credential/account label used in `routeIdentity`. */
  readonly accountLabel?: string;
  readonly verifiedFromDomains?: readonly string[];
  readonly allowUnverifiedFromDomain?: boolean;
  readonly maxAttachmentBytes?: number;
  readonly suppressionCheck?: EmailSuppressionCheck;
  readonly timeoutMs?: number;
  readonly clock?: TransportClockPort;
  readonly fetch?: typeof fetch;
}

function formatResendAddress(addr: EmailAddress): string {
  if (!addr.name || addr.name.trim().length === 0) return addr.email;
  const escaped = addr.name.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}" <${addr.email}>`;
}

function mapResendStatus(raw: unknown): EmailMessageStatusResult['status'] {
  switch (typeof raw === 'string' ? raw.toLowerCase() : '') {
    case 'queued':
    case 'scheduled':
      return 'queued';
    case 'sent':
      return 'provider_accepted';
    case 'delivered':
      return 'delivered';
    case 'delivery_delayed':
      return 'deferred';
    case 'bounced':
      return 'bounced_hard';
    case 'complained':
      return 'complained';
    case 'failed':
    case 'canceled':
    case 'cancelled':
      return 'failed';
    default:
      return 'unknown';
  }
}

/** Create a Resend HTTP API v1 {@linkcode EmailTransportPort} (RFC 0021 §4.3). */
export function createResendEmailTransport(
  options: ResendEmailTransportOptions,
): EmailTransportPort {
  const provider = 'resend';
  const rawBaseUrl = (options.baseUrl ?? DEFAULT_RESEND_BASE_URL).replace(/\/$/, '');
  const urlCheck = validateProviderBaseUrl(rawBaseUrl, {
    allowLoopback: options.allowLoopbackForTesting,
  });
  if (!urlCheck.valid) {
    throw new RangeError(`Invalid Resend baseUrl: ${urlCheck.reason}`);
  }
  const clock = options.clock ?? createSystemTransportClock();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_EMAIL_TIMEOUT_MS);

  let cachedRouteIdentity = `${provider}:${urlCheck.url.host}:default`;
  const routeIdentityReady = deriveRouteIdentity(
    provider,
    urlCheck.url.host,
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
    capabilities: RESEND_CAPABILITIES,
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
      const body: Record<string, unknown> = {
        from: formatResendAddress(env.from),
        to: env.to.map(formatResendAddress),
        ...(env.cc.length > 0 ? { cc: env.cc.map(formatResendAddress) } : {}),
        ...(env.bcc.length > 0 ? { bcc: env.bcc.map(formatResendAddress) } : {}),
        ...(env.replyTo ? { reply_to: formatResendAddress(env.replyTo) } : {}),
        subject: env.subject,
        text: env.text,
        ...(env.html !== undefined ? { html: env.html } : {}),
        ...(Object.keys(env.headers).length > 0 ? { headers: env.headers } : {}),
        ...(message.attachments && message.attachments.length > 0
          ? {
            attachments: message.attachments.map((att) => ({
              filename: att.filename,
              content: uint8ArrayToBase64(att.content),
              content_type: att.contentType,
              ...(att.contentId ? { content_id: att.contentId } : {}),
            })),
          }
          : {}),
        // Suppress optional tags on auth_secret sends to avoid metadata leakage
        ...(message.tags && message.sensitivity !== 'auth_secret'
          ? {
            tags: Object.entries(message.tags).map(([name, value]) => ({ name, value })),
          }
          : {}),
      };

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
        response = await fetchImpl(`${rawBaseUrl}/emails`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretRes.secret}`,
            'Content-Type': 'application/json',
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
          retryPolicy: 'same_idempotency_key_only',
          idempotencyWindow: RESEND_IDEMPOTENCY_WINDOW,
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
          retryPolicy: 'same_idempotency_key_only',
          idempotencyWindow: RESEND_IDEMPOTENCY_WINDOW,
          httpStatus: response.status,
        };
      } finally {
        composed.cleanup();
      }

      const parsed = tryParseJsonObject(bodyText);
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'), clock.now());

      if (response.status >= 200 && response.status < 300) {
        const id = typeof parsed?.id === 'string' && parsed.id.trim().length > 0
          ? parsed.id.trim()
          : undefined;
        if (!id) {
          return {
            status: 'ambiguous',
            provider,
            routeIdentity,
            idempotencyKey: env.idempotencyKey,
            reasonCode: 'unparseable_success_response',
            preHandoff: false,
            retryPolicy: 'same_idempotency_key_only',
            idempotencyWindow: RESEND_IDEMPOTENCY_WINDOW,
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

      const errName = typeof parsed?.name === 'string' ? parsed.name.toLowerCase() : '';

      // Resend normative 409 idempotency classification
      if (response.status === 409) {
        if (errName === 'invalid_idempotent_request') {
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
        if (errName === 'concurrent_idempotent_requests') {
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
          retryPolicy: 'same_idempotency_key_only',
          idempotencyWindow: RESEND_IDEMPOTENCY_WINDOW,
          httpStatus: 409,
        };
      }

      // Resend 403 domain-not-verified -> misconfigured_sender
      if (response.status === 403 && errName === 'validation_error') {
        return {
          status: 'invalid_config',
          provider,
          routeIdentity,
          reasonCode: 'misconfigured_sender',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: false,
          httpStatus: 403,
        };
      }

      // Resend 429 daily/monthly quota vs rate-limit distinction
      if (
        response.status === 429 &&
        (errName === 'daily_quota_exceeded' || errName === 'monthly_quota_exceeded')
      ) {
        return {
          status: 'transient_error',
          provider,
          routeIdentity,
          reasonCode: 'quota_exhausted',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: true,
          holdScope: 'tenant_provider',
          ...(retryAfter ? { retryAfter } : {}),
          httpStatus: 429,
        };
      }

      return classifyDefaultHttpStatus({
        status: response.status,
        provider,
        routeIdentity,
        idempotencyKey: env.idempotencyKey,
        retryAfter,
        retryPolicy: 'same_idempotency_key_only',
        idempotencyWindow: RESEND_IDEMPOTENCY_WINDOW,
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
          `${rawBaseUrl}/emails/${encodeURIComponent(ref.providerMessageId)}`,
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
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: mapResendStatus(json?.last_event),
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
