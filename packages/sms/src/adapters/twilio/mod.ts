/**
 * Twilio Programmable Messaging REST SMS transport adapter (`@netscript/sms/twilio`,
 * RFC 0021 §4.4).
 *
 * Uses `POST https://api.twilio.com/2010-04-01/Accounts/{accountSid}/Messages.json` with HTTP Basic
 * auth via `SecretRef` (supporting both Account SID + Auth Token and API Key SID + API Key Secret),
 * `From` or `MessagingServiceSid`, optional `StatusCallback`, Twilio error code mapping (`21211`,
 * `21610`, `21408`, `21606`), `getMessageStatus` readback, and conservative `manual_or_webhook_only`
 * ambiguous retry policy (Twilio REST has no native `Idempotency-Key` header).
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
  uint8ArrayToBase64,
  validateProviderBaseUrl,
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

const DEFAULT_TWILIO_BASE_URL = 'https://api.twilio.com';
const TWILIO_ACCOUNT_SID_RE = /^AC[a-fA-F0-9]{32}$/;

/** Options constructing {@linkcode createTwilioSmsTransport}. */
export interface TwilioSmsTransportOptions {
  /** Twilio Account SID (`AC...`, non-secret account identifier). */
  readonly accountSid: string;
  /** Optional API Key SID (`SK...`); when omitted, HTTP Basic uses `accountSid` as username. */
  readonly authUsername?: string;
  /** Auth Token or API Key Secret referenced via `SecretRef`. */
  readonly authSecret: SecretRef;
  readonly secrets: SecretResolver;
  /** Optional default sender (E.164 phone number or alphanumeric sender ID). */
  readonly defaultFrom?: string;
  /** Optional Twilio Messaging Service SID (`MG...`) used instead of `From` when configured. */
  readonly messagingServiceSid?: string;
  /** Optional HTTPS delivery-status webhook URL sent as `StatusCallback`. */
  readonly statusCallbackUrl?: string;
  readonly defaultCategory?: SmsCategory;
  readonly maxSegments?: number;
  readonly allowUcs2?: boolean;
  readonly suppressionCheck?: SmsSuppressionCheck;
  /** Optional base URL override (HTTPS only unless `allowLoopbackForTesting: true`). */
  readonly baseUrl?: string;
  readonly allowLoopbackForTesting?: boolean;
  readonly timeoutMs?: number;
  readonly clock?: TransportClockPort;
  readonly fetch?: typeof fetch;
}

function mapTwilioStatus(raw: unknown): SmsMessageStatusResult['status'] {
  if (typeof raw !== 'string') return 'unknown';
  switch (raw.trim().toLowerCase()) {
    case 'queued':
    case 'scheduled':
      return 'queued';
    case 'accepted':
    case 'sending':
    case 'sent':
      return 'provider_accepted';
    case 'delivered':
      return 'delivered';
    case 'undelivered':
      return 'undelivered';
    case 'failed':
    case 'canceled':
      return 'failed';
    default:
      return 'unknown';
  }
}

function parseTwilioErrorCode(
  parsed: Readonly<Record<string, unknown>> | undefined,
): number | undefined {
  if (!parsed) return undefined;
  const code = parsed.code;
  if (typeof code === 'number' && Number.isSafeInteger(code)) return code;
  if (typeof code === 'string' && /^\d+$/.test(code.trim())) {
    return Number.parseInt(code.trim(), 10);
  }
  return undefined;
}

function parseNumSegments(
  parsed: Readonly<Record<string, unknown>> | undefined,
): number | undefined {
  if (!parsed) return undefined;
  const raw = parsed.num_segments;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number.parseInt(raw.trim(), 10);
    return n > 0 ? n : undefined;
  }
  return undefined;
}

/** Create a Twilio Programmable Messaging REST {@linkcode SmsTransportPort} (RFC 0021 §4.4). */
export function createTwilioSmsTransport(options: TwilioSmsTransportOptions): SmsTransportPort {
  const provider = 'twilio';
  const accountSid = options.accountSid.trim();
  if (!TWILIO_ACCOUNT_SID_RE.test(accountSid)) {
    throw new RangeError('Twilio accountSid must match /^AC[a-fA-F0-9]{32}$/.');
  }
  const baseUrlCheck = validateProviderBaseUrl(options.baseUrl ?? DEFAULT_TWILIO_BASE_URL, {
    allowLoopback: options.allowLoopbackForTesting,
  });
  if (!baseUrlCheck.valid) {
    throw new RangeError(`Invalid Twilio baseUrl: ${baseUrlCheck.reason}`);
  }
  const baseUrl = baseUrlCheck.url.toString().replace(/\/+$/, '');

  if (options.statusCallbackUrl !== undefined) {
    const cbCheck = validateProviderBaseUrl(options.statusCallbackUrl, {
      allowLoopback: options.allowLoopbackForTesting,
    });
    if (!cbCheck.valid) {
      throw new RangeError(`Invalid Twilio statusCallbackUrl: ${cbCheck.reason}`);
    }
  }

  const clock = options.clock ?? createSystemTransportClock();
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_SMS_TIMEOUT_MS);
  const authUsername = (options.authUsername ?? accountSid).trim();
  const ambiguousRetryPolicy = 'manual_or_webhook_only' as const;

  const capabilities: TransportCapabilities = {
    providerIdempotencyKey: false,
    statusReadback: true,
    signedWebhooks: true,
  };

  let cachedRouteIdentity = `${provider}:api:default`;
  const routeIdentityReady = deriveRouteIdentity(
    provider,
    baseUrlCheck.url.hostname.toLowerCase(),
    accountSid,
  ).then((id) => {
    cachedRouteIdentity = id;
    return id;
  });

  const makeBasicAuth = (secret: string): string =>
    `Basic ${uint8ArrayToBase64(new TextEncoder().encode(`${authUsername}:${secret}`))}`;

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
      const effectiveDefaultFrom = options.defaultFrom ??
        (options.messagingServiceSid ? 'Messaging' : undefined);
      const precheck = await validateSmsMessagePreHandoff(message, {
        provider,
        routeIdentity,
        now,
        defaultFrom: effectiveDefaultFrom,
        defaultCategory: options.defaultCategory,
        defaultMaxSegments: options.maxSegments,
        defaultAllowUcs2: options.allowUcs2,
        suppressionCheck: options.suppressionCheck,
        signal: sendOptions?.signal,
      });
      if (!precheck.ok) return precheck.outcome;

      const secretRes = await resolveSecretOrFail(options.authSecret, options.secrets, {
        provider,
        routeIdentity,
        signal: sendOptions?.signal,
      });
      if (!secretRes.ok) return secretRes.outcome;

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

      const env = precheck.envelope;
      const form = new URLSearchParams();
      form.set('To', env.to);
      if (options.messagingServiceSid && !message.from) {
        form.set('MessagingServiceSid', options.messagingServiceSid);
      } else {
        form.set('From', env.from);
      }
      form.set('Body', env.text);
      if (options.statusCallbackUrl) {
        form.set('StatusCallback', options.statusCallbackUrl);
      }

      const composed = composeTimeoutSignal(sendOptions?.signal, timeoutMs);
      let response: Response;
      try {
        response = await fetchImpl(
          `${baseUrl}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: makeBasicAuth(secretRes.secret),
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: form.toString(),
            redirect: 'error',
            signal: composed.signal,
          },
        );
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
          httpStatus: response.status,
        };
      } finally {
        composed.cleanup();
      }

      const parsed = tryParseJsonObject(bodyText);
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'), clock.now());

      if (response.status >= 200 && response.status < 300) {
        const sid = typeof parsed?.sid === 'string' && parsed.sid.trim().length > 0
          ? parsed.sid.trim()
          : undefined;
        if (!sid) {
          return {
            status: 'ambiguous',
            provider,
            routeIdentity,
            idempotencyKey: env.idempotencyKey,
            reasonCode: 'unparseable_success_response',
            preHandoff: false,
            retryPolicy: ambiguousRetryPolicy,
            httpStatus: response.status,
          };
        }
        return {
          status: 'provider_accepted',
          provider,
          routeIdentity,
          providerMessageId: sid,
          idempotencyKey: env.idempotencyKey,
          acceptedAt: clock.now(),
          segmentCount: parseNumSegments(parsed) ?? env.analysis.segments,
          encoding: env.analysis.encoding,
          httpStatus: response.status,
        };
      }

      const twilioCode = parseTwilioErrorCode(parsed);
      if (twilioCode === 21211) {
        return {
          status: 'failed',
          provider,
          routeIdentity,
          reasonCode: 'invalid_recipient',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: false,
          httpStatus: response.status,
        };
      }
      if (twilioCode === 21610) {
        return {
          status: 'failed',
          provider,
          routeIdentity,
          reasonCode: 'suppressed_recipient',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: false,
          httpStatus: response.status,
        };
      }
      if (twilioCode === 21408 || twilioCode === 21606) {
        return {
          status: 'invalid_config',
          provider,
          routeIdentity,
          reasonCode: 'misconfigured_sender',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: false,
          httpStatus: response.status,
        };
      }

      return classifyDefaultSmsHttpStatus({
        status: response.status,
        provider,
        routeIdentity,
        idempotencyKey: env.idempotencyKey,
        retryPolicy: ambiguousRetryPolicy,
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
      const secretRes = await resolveSecretOrFail(options.authSecret, options.secrets, {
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
          `${baseUrl}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages/${
            encodeURIComponent(ref.providerMessageId)
          }.json`,
          {
            method: 'GET',
            headers: {
              Authorization: makeBasicAuth(secretRes.secret),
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
        const segmentCount = parseNumSegments(parsed);
        let updatedAt: Temporal.Instant | undefined;
        if (typeof parsed?.date_updated === 'string') {
          const ms = Date.parse(parsed.date_updated);
          if (Number.isFinite(ms)) updatedAt = Temporal.Instant.fromEpochMilliseconds(ms);
        }
        return {
          provider,
          providerMessageId: ref.providerMessageId,
          status: mapTwilioStatus(parsed?.status),
          ...(segmentCount !== undefined ? { segmentCount } : {}),
          ...(updatedAt ? { updatedAt } : {}),
          ...(typeof parsed?.error_code === 'number'
            ? { reasonCode: `twilio_${parsed.error_code}` }
            : {}),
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
