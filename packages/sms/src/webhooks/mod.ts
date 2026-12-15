/**
 * Signed SMS delivery-status and inbound opt-out webhook verifiers for
 * `@netscript/sms/webhooks` (RFC 0021 §4.4).
 *
 * Uses pure Deno WebCrypto:
 * - **Bird Platform API v1:** Standard Webhooks (`webhook-id`, `webhook-timestamp`,
 *   `webhook-signature`, `whsec_...` HMAC-SHA-256) with constant-time compare and replay window.
 * - **Twilio:** `X-Twilio-Signature` HMAC-SHA-1 over exact canonical request URL + lexically
 *   sorted POST form parameters using the Account `AuthToken`, distinguishing outbound status
 *   callbacks (`To` = subscriber) from inbound STOP opt-outs (`From` = subscriber, `To` = tenant).
 *
 * @module
 */

import { tryParseJsonObject, uint8ArrayToBase64 } from '../domain/http.ts';
import { constantTimeEqual, digestPhoneNumber, normalizeE164PhoneNumber } from '../domain/text.ts';
import type {
  SecretRef,
  SecretResolver,
  SmsDeliveryEvent,
  SmsSuppressionHook,
  SmsWebhookVerificationResult,
  SmsWebhookVerifier,
} from '../domain/types.ts';

export type {
  SmsDeliveryEvent,
  SmsSuppressionHook,
  SmsWebhookVerificationResult,
  SmsWebhookVerifier,
};

/** Input accepted by {@linkcode verifyBirdSmsWebhook} and {@linkcode verifyTwilioWebhook}. */
export interface VerifySmsWebhookInput {
  readonly rawBody: string;
  readonly headers: Headers;
  readonly secret: SecretRef;
  readonly digestPepper: SecretRef;
  readonly secrets: SecretResolver;
  readonly now: Temporal.Instant;
  /** Maximum allowed timestamp skew in seconds for Standard Webhooks (default `300`). */
  readonly maxSkewSeconds?: number;
  /** Exact canonical request URL required by Twilio `X-Twilio-Signature` verification. */
  readonly requestUrl?: string;
  readonly signal?: AbortSignal;
}

const TWILIO_STOP_KEYWORDS = new Set([
  'STOP',
  'STOPALL',
  'UNSUBSCRIBE',
  'CANCEL',
  'END',
  'QUIT',
  'ARRET',
]);

function base64ToBytes(b64: string): Uint8Array | undefined {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return undefined;
  }
}

async function computeHmacBytes(
  algorithm: 'SHA-256' | 'SHA-1',
  keyBytes: Uint8Array,
  message: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(keyBytes).buffer,
    { name: 'HMAC', hash: algorithm },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

async function digestSenderIdentifier(raw: string, pepper: string): Promise<string> {
  const normalized = normalizeE164PhoneNumber(raw) ?? raw.trim().toUpperCase();
  const sig = await computeHmacBytes('SHA-256', new TextEncoder().encode(pepper), normalized);
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseInstantOrFallback(raw: unknown, fallback: Temporal.Instant): Temporal.Instant {
  if (typeof raw !== 'string' || raw.trim().length === 0) return fallback;
  try {
    return Temporal.Instant.from(raw);
  } catch {
    return fallback;
  }
}

function mapBirdSmsWebhookType(rawType: string): SmsDeliveryEvent['type'] | undefined {
  switch (rawType.trim().toLowerCase()) {
    case 'sms.queued':
    case 'sms.pending':
      return 'queued';
    case 'sms.accepted':
    case 'sms.sent':
      return 'provider_accepted';
    case 'sms.delivered':
      return 'delivered';
    case 'sms.undelivered':
    case 'sms.delivery_failed':
      return 'undelivered';
    case 'sms.failed':
    case 'sms.expired':
    case 'sms.rejected':
      return 'failed';
    case 'sms.opt_out':
    case 'sms.stop':
    case 'sms.unsubscribed':
      return 'opt_out';
    default:
      return undefined;
  }
}

/**
 * Verify a signed Bird Platform API v1 SMS webhook (Standard Webhooks `webhook-id`,
 * `webhook-timestamp`, `webhook-signature` HMAC-SHA-256) and normalize it into
 * {@linkcode SmsDeliveryEvent} records with keyed HMAC-SHA-256 phone digests.
 */
export async function verifyBirdSmsWebhook(
  input: VerifySmsWebhookInput,
): Promise<SmsWebhookVerificationResult> {
  const webhookId = input.headers.get('webhook-id')?.trim();
  const timestamp = input.headers.get('webhook-timestamp')?.trim();
  const signature = input.headers.get('webhook-signature')?.trim();
  if (!webhookId || !timestamp || !signature) {
    return { ok: false, reason: 'missing_signature' };
  }
  if (!/^\d+$/.test(timestamp)) {
    return { ok: false, reason: 'timestamp_out_of_window' };
  }
  const tsSeconds = Number.parseInt(timestamp, 10);
  const maxSkew = Math.max(1, input.maxSkewSeconds ?? 300);
  const nowSeconds = Math.floor(input.now.epochMilliseconds / 1_000);
  if (Math.abs(nowSeconds - tsSeconds) > maxSkew) {
    return { ok: false, reason: 'timestamp_out_of_window' };
  }

  let rawSecret: string;
  let pepper: string;
  try {
    rawSecret = await input.secrets.resolve(input.secret, input.signal);
    pepper = await input.secrets.resolve(input.digestPepper, input.signal);
  } catch {
    return { ok: false, reason: 'invalid_signature' };
  }

  const secretB64 = rawSecret.startsWith('whsec_') ? rawSecret.slice('whsec_'.length) : rawSecret;
  const keyBytes = base64ToBytes(secretB64);
  if (!keyBytes || keyBytes.byteLength === 0) {
    return { ok: false, reason: 'invalid_signature' };
  }

  const signedContent = `${webhookId}.${timestamp}.${input.rawBody}`;
  const expectedB64 = uint8ArrayToBase64(
    await computeHmacBytes('SHA-256', keyBytes, signedContent),
  );
  const expectedUtf8 = new TextEncoder().encode(expectedB64);

  let matched = false;
  for (const entry of signature.split(/\s+/).filter(Boolean)) {
    const [version, sigVal] = entry.split(',');
    if (version !== 'v1' || !sigVal) continue;
    if (constantTimeEqual(expectedUtf8, new TextEncoder().encode(sigVal))) {
      matched = true;
      break;
    }
  }
  if (!matched) {
    return { ok: false, reason: 'invalid_signature' };
  }

  const parsed = tryParseJsonObject(input.rawBody);
  if (!parsed) return { ok: false, reason: 'invalid_payload' };

  const rawType = typeof parsed.type === 'string'
    ? parsed.type
    : typeof parsed.event === 'string'
    ? parsed.event
    : undefined;
  const data =
    typeof parsed.data === 'object' && parsed.data !== null && !Array.isArray(parsed.data)
      ? parsed.data as Readonly<Record<string, unknown>>
      : parsed;
  if (!rawType) return { ok: false, reason: 'invalid_payload' };

  const eventType = mapBirdSmsWebhookType(rawType);
  if (!eventType) {
    return { ok: true, provider: 'bird', events: [] };
  }

  const messageId = typeof data.id === 'string'
    ? data.id.trim()
    : typeof data.message_id === 'string'
    ? data.message_id.trim()
    : undefined;
  if (!messageId) return { ok: false, reason: 'invalid_payload' };

  // For inbound opt-outs subscriber is `from`; for outbound status callbacks subscriber is `to`.
  const subscriberRaw = eventType === 'opt_out'
    ? (typeof data.from === 'string'
      ? data.from
      : typeof data.to === 'string'
      ? data.to
      : undefined)
    : (typeof data.to === 'string' ? data.to : undefined);
  const senderRaw = eventType === 'opt_out'
    ? (typeof data.to === 'string' ? data.to : undefined)
    : (typeof data.from === 'string' ? data.from : undefined);

  const normalizedSubscriber = subscriberRaw ? normalizeE164PhoneNumber(subscriberRaw) : undefined;
  if (!normalizedSubscriber) {
    return { ok: false, reason: 'invalid_payload' };
  }

  const recipientDigest = await digestPhoneNumber(normalizedSubscriber, pepper);
  const senderDigest = senderRaw && senderRaw.trim().length > 0
    ? await digestSenderIdentifier(senderRaw, pepper)
    : undefined;

  const rawSegments = data.segment_count ?? data.segmentCount ?? data.parts;
  const segmentCount = typeof rawSegments === 'number' && Number.isSafeInteger(rawSegments) &&
      rawSegments > 0
    ? rawSegments
    : undefined;
  const reasonCode = typeof data.reason === 'string'
    ? data.reason
    : typeof data.error_code === 'string'
    ? data.error_code
    : undefined;

  return {
    ok: true,
    provider: 'bird',
    events: [{
      eventId: `${webhookId}:${messageId}:${eventType}`,
      provider: 'bird',
      providerMessageId: messageId,
      recipientDigest,
      ...(senderDigest ? { senderDigest } : {}),
      type: eventType,
      ...(segmentCount !== undefined ? { segmentCount } : {}),
      occurredAt: parseInstantOrFallback(data.occurred_at ?? parsed.timestamp, input.now),
      ...(reasonCode ? { reasonCode } : {}),
    }],
  };
}

/** Ready-to-wire {@linkcode SmsWebhookVerifier} for Bird Platform API v1 SMS webhooks. */
export const birdSmsWebhookVerifier: SmsWebhookVerifier = {
  provider: 'bird',
  verify: verifyBirdSmsWebhook,
};

function mapTwilioWebhookStatus(raw: string): SmsDeliveryEvent['type'] | undefined {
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
      return undefined;
  }
}

/**
 * Verify a signed Twilio SMS webhook (`X-Twilio-Signature` HMAC-SHA-1 over canonical `requestUrl`
 * + lexically sorted POST form parameters using Account `AuthToken`) and normalize both outbound
 * delivery status callbacks and inbound STOP opt-outs (RFC 0021 §4.4).
 */
export async function verifyTwilioWebhook(
  input: VerifySmsWebhookInput,
): Promise<SmsWebhookVerificationResult> {
  const sigHeader = input.headers.get('x-twilio-signature')?.trim();
  if (!sigHeader) {
    return { ok: false, reason: 'missing_signature' };
  }
  const requestUrl = input.requestUrl?.trim();
  if (!requestUrl) {
    return { ok: false, reason: 'invalid_signature' };
  }

  let authToken: string;
  let pepper: string;
  try {
    authToken = await input.secrets.resolve(input.secret, input.signal);
    pepper = await input.secrets.resolve(input.digestPepper, input.signal);
  } catch {
    return { ok: false, reason: 'invalid_signature' };
  }

  const params = new URLSearchParams(input.rawBody);
  const sortedKeys = [...new Set([...params.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let canonical = requestUrl;
  for (const key of sortedKeys) {
    const values = params.getAll(key);
    for (const val of values) {
      canonical += `${key}${val}`;
    }
  }

  const expectedBytes = await computeHmacBytes(
    'SHA-1',
    new TextEncoder().encode(authToken),
    canonical,
  );
  const expectedB64 = uint8ArrayToBase64(expectedBytes);
  if (
    !constantTimeEqual(
      new TextEncoder().encode(expectedB64),
      new TextEncoder().encode(sigHeader),
    )
  ) {
    return { ok: false, reason: 'invalid_signature' };
  }

  const messageSid = (params.get('MessageSid') ?? params.get('SmsSid') ?? '').trim();
  if (messageSid.length === 0) {
    return { ok: false, reason: 'invalid_payload' };
  }

  const optOutType = (params.get('OptOutType') ?? '').trim().toUpperCase();
  const bodyWord = (params.get('Body') ?? '').trim().toUpperCase();
  const messageStatus = (params.get('MessageStatus') ?? params.get('SmsStatus') ?? '').trim();
  const isInboundOptOut = optOutType === 'STOP' ||
    (messageStatus.toLowerCase() === 'received' && TWILIO_STOP_KEYWORDS.has(bodyWord)) ||
    (messageStatus.length === 0 && TWILIO_STOP_KEYWORDS.has(bodyWord));

  if (isInboundOptOut) {
    const subscriberRaw = (params.get('From') ?? '').trim();
    const tenantRaw = (params.get('To') ?? '').trim();
    const normalizedSub = normalizeE164PhoneNumber(subscriberRaw);
    if (!normalizedSub) return { ok: false, reason: 'invalid_payload' };
    const recipientDigest = await digestPhoneNumber(normalizedSub, pepper);
    const senderDigest = tenantRaw.length > 0
      ? await digestSenderIdentifier(tenantRaw, pepper)
      : undefined;
    return {
      ok: true,
      provider: 'twilio',
      events: [{
        eventId: `inbound:${messageSid}:opt_out`,
        provider: 'twilio',
        providerMessageId: messageSid,
        recipientDigest,
        ...(senderDigest ? { senderDigest } : {}),
        type: 'opt_out',
        occurredAt: input.now,
        reasonCode: optOutType === 'STOP' ? 'twilio_opt_out_stop' : 'inbound_stop_keyword',
      }],
    };
  }

  if (messageStatus.length === 0) {
    return { ok: true, provider: 'twilio', events: [] };
  }

  const eventType = mapTwilioWebhookStatus(messageStatus);
  if (!eventType) {
    return { ok: true, provider: 'twilio', events: [] };
  }

  const subscriberRaw = (params.get('To') ?? '').trim();
  const tenantRaw = (params.get('From') ?? '').trim();
  const normalizedSub = normalizeE164PhoneNumber(subscriberRaw);
  if (!normalizedSub) return { ok: false, reason: 'invalid_payload' };

  const recipientDigest = await digestPhoneNumber(normalizedSub, pepper);
  const senderDigest = tenantRaw.length > 0
    ? await digestSenderIdentifier(tenantRaw, pepper)
    : undefined;
  const numSegRaw = (params.get('NumSegments') ?? '').trim();
  const segmentCount = /^\d+$/.test(numSegRaw) && Number.parseInt(numSegRaw, 10) > 0
    ? Number.parseInt(numSegRaw, 10)
    : undefined;
  const errorCode = (params.get('ErrorCode') ?? '').trim();

  return {
    ok: true,
    provider: 'twilio',
    events: [{
      eventId: `status:${messageSid}:${messageStatus.toLowerCase()}`,
      provider: 'twilio',
      providerMessageId: messageSid,
      recipientDigest,
      ...(senderDigest ? { senderDigest } : {}),
      type: eventType,
      ...(segmentCount !== undefined ? { segmentCount } : {}),
      occurredAt: input.now,
      ...(errorCode.length > 0 ? { reasonCode: `twilio_${errorCode}` } : {}),
    }],
  };
}

/** Ready-to-wire {@linkcode SmsWebhookVerifier} for Twilio SMS status & STOP webhooks. */
export const twilioWebhookVerifier: SmsWebhookVerifier = {
  provider: 'twilio',
  verify: verifyTwilioWebhook,
};
