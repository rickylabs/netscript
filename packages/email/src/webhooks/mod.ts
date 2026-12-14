/**
 * Signed delivery-status webhook verifiers and suppression contracts for
 * `@netscript/email/webhooks` (RFC 0021 §4.3, `#2915`).
 *
 * Uses pure Deno WebCrypto `HMAC-SHA-256`, Standard Webhooks verification (`svix-*` for Resend,
 * `webhook-*` for Bird Platform API v1), constant-time signature verification, replay skew
 * enforcement, keyed HMAC-SHA-256 PII digests (`digestEmailAddress`), and multi-recipient
 * bounce attribution safeguards.
 *
 * @module
 */

import { tryParseJsonObject, uint8ArrayToBase64 } from '../domain/http.ts';
import type {
  EmailDeliveryEvent,
  EmailSuppressionHook,
  EmailSuppressionRecord,
  EmailSuppressionScope,
  EmailWebhookVerificationResult,
  EmailWebhookVerifier,
  SecretRef,
  SecretResolver,
} from '../domain/types.ts';
import { constantTimeEqual, digestEmailAddress } from '../domain/validation.ts';

export type {
  EmailDeliveryEvent,
  EmailSuppressionHook,
  EmailSuppressionRecord,
  EmailSuppressionScope,
  EmailWebhookVerificationResult,
  EmailWebhookVerifier,
};

/** Input accepted by {@linkcode verifyResendWebhook} and {@linkcode verifyBirdEmailWebhook}. */
export interface VerifyEmailWebhookInput {
  readonly rawBody: string;
  readonly headers: Headers;
  readonly secret: SecretRef;
  readonly digestPepper: SecretRef;
  readonly secrets: SecretResolver;
  readonly now: Temporal.Instant;
  /** Maximum allowed timestamp skew in seconds (default `300`). */
  readonly maxSkewSeconds?: number;
  readonly signal?: AbortSignal;
}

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

async function computeHmacSha256Bytes(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(keyBytes).buffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

type StandardWebhookHeaderResult =
  | { readonly ok: true; readonly webhookId: string; readonly pepper: string }
  | {
    readonly ok: false;
    readonly reason: 'missing_signature' | 'invalid_signature' | 'timestamp_out_of_window';
  };

/**
 * Shared Standard Webhooks HMAC-SHA-256 verification for both Resend (`svix-*`) and
 * Bird Platform API v1 (`webhook-*`).
 */
async function verifyStandardWebhookSignature(
  input: VerifyEmailWebhookInput,
  headerNames: { readonly id: string; readonly timestamp: string; readonly signature: string },
): Promise<StandardWebhookHeaderResult> {
  const webhookId = input.headers.get(headerNames.id)?.trim();
  const timestamp = input.headers.get(headerNames.timestamp)?.trim();
  const signature = input.headers.get(headerNames.signature)?.trim();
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

  const secretKeyB64 = rawSecret.startsWith('whsec_')
    ? rawSecret.slice('whsec_'.length)
    : rawSecret;
  const keyBytes = base64ToBytes(secretKeyB64);
  if (!keyBytes || keyBytes.byteLength === 0) {
    return { ok: false, reason: 'invalid_signature' };
  }

  const signedContent = `${webhookId}.${timestamp}.${input.rawBody}`;
  const expectedBytes = await computeHmacSha256Bytes(keyBytes, signedContent);
  const expectedB64 = uint8ArrayToBase64(expectedBytes);
  const expectedUtf8 = new TextEncoder().encode(expectedB64);

  const signatures = signature.split(/\s+/).filter(Boolean);
  let matched = false;
  for (const entry of signatures) {
    const [version, sigVal] = entry.split(',');
    if (version !== 'v1' || !sigVal) continue;
    const candidateUtf8 = new TextEncoder().encode(sigVal);
    if (constantTimeEqual(expectedUtf8, candidateUtf8)) {
      matched = true;
      break;
    }
  }
  if (!matched) {
    return { ok: false, reason: 'invalid_signature' };
  }

  return { ok: true, webhookId, pepper };
}

function parseInstantOrFallback(raw: unknown, fallback: Temporal.Instant): Temporal.Instant {
  if (typeof raw !== 'string' || raw.trim().length === 0) return fallback;
  try {
    return Temporal.Instant.from(raw);
  } catch {
    return fallback;
  }
}

function mapResendWebhookType(
  rawType: string,
  data: Readonly<Record<string, unknown>>,
): EmailDeliveryEvent['type'] | undefined {
  switch (rawType) {
    case 'email.sent':
      return 'provider_accepted';
    case 'email.delivered':
      return 'delivered';
    case 'email.delivery_delayed':
      return 'deferred';
    case 'email.complained':
      return 'complained';
    case 'email.failed':
      return 'failed';
    case 'email.bounced': {
      // Distinguish Resend Permanent vs Transient bounce subtypes before feeding suppression
      const bounceObj = data.bounce;
      const bounceType = typeof bounceObj === 'object' && bounceObj !== null
        ? Reflect.get(bounceObj, 'type')
        : undefined;
      if (typeof bounceType === 'string' && bounceType.toLowerCase() === 'transient') {
        return 'bounced_soft';
      }
      return 'bounced_hard';
    }
    default:
      return undefined;
  }
}

/**
 * Verify a Resend (Svix) signed delivery-status webhook (`svix-id`, `svix-timestamp`,
 * `svix-signature`) and normalize events with keyed HMAC-SHA-256 recipient digests and
 * multi-recipient attribution safeguards (RFC 0021 §4.3).
 */
export async function verifyResendWebhook(
  input: VerifyEmailWebhookInput,
): Promise<EmailWebhookVerificationResult> {
  const sig = await verifyStandardWebhookSignature(input, {
    id: 'svix-id',
    timestamp: 'svix-timestamp',
    signature: 'svix-signature',
  });
  if (!sig.ok) return sig;

  const payload = tryParseJsonObject(input.rawBody);
  if (!payload) return { ok: false, reason: 'invalid_payload' };
  const rawType = typeof payload.type === 'string' ? payload.type : '';
  const dataVal = payload.data;
  if (typeof dataVal !== 'object' || dataVal === null || Array.isArray(dataVal)) {
    return { ok: false, reason: 'invalid_payload' };
  }
  const data = dataVal as Readonly<Record<string, unknown>>;
  const eventType = mapResendWebhookType(rawType, data);
  if (!eventType) {
    return { ok: true, provider: 'resend', events: [] };
  }

  const providerMessageId = typeof data.email_id === 'string' && data.email_id.trim().length > 0
    ? data.email_id.trim()
    : undefined;
  if (!providerMessageId) {
    return { ok: false, reason: 'invalid_payload' };
  }

  const occurredAt = parseInstantOrFallback(payload.created_at, input.now);
  const toArray = Array.isArray(data.to)
    ? data.to.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  // Check for explicit per-recipient bounce attribution before falling back to to[]
  const bounceObj = typeof data.bounce === 'object' && data.bounce !== null
    ? data.bounce
    : undefined;
  const explicitRecipient = bounceObj && typeof Reflect.get(bounceObj, 'recipient') === 'string'
    ? String(Reflect.get(bounceObj, 'recipient')).trim()
    : undefined;
  const bounceSubType = bounceObj && typeof Reflect.get(bounceObj, 'subType') === 'string'
    ? String(Reflect.get(bounceObj, 'subType'))
    : undefined;

  const isBounceOrComplaint = eventType === 'bounced_hard' || eventType === 'bounced_soft' ||
    eventType === 'complained';

  if (explicitRecipient) {
    const digest = await digestEmailAddress(explicitRecipient, sig.pepper);
    return {
      ok: true,
      provider: 'resend',
      events: [
        {
          eventId: `${sig.webhookId}:0`,
          provider: 'resend',
          providerMessageId,
          recipientDigest: digest,
          recipientAttribution: 'exact',
          type: eventType,
          occurredAt,
          ...(bounceSubType ? { reasonCode: bounceSubType } : {}),
        },
      ],
    };
  }

  if (toArray.length === 1) {
    const digest = await digestEmailAddress(toArray[0]!, sig.pepper);
    return {
      ok: true,
      provider: 'resend',
      events: [
        {
          eventId: `${sig.webhookId}:0`,
          provider: 'resend',
          providerMessageId,
          recipientDigest: digest,
          recipientAttribution: 'exact',
          type: eventType,
          occurredAt,
          ...(bounceSubType ? { reasonCode: bounceSubType } : {}),
        },
      ],
    };
  }

  if (isBounceOrComplaint && toArray.length > 1) {
    // SECURITY: Do NOT attribute an unspecified multi-recipient bounce/complaint to every To recipient!
    return {
      ok: true,
      provider: 'resend',
      events: [
        {
          eventId: `${sig.webhookId}:ambiguous`,
          provider: 'resend',
          providerMessageId,
          recipientAttribution: 'ambiguous_multi_recipient',
          type: eventType,
          occurredAt,
          ...(bounceSubType ? { reasonCode: bounceSubType } : {}),
        },
      ],
    };
  }

  const events: EmailDeliveryEvent[] = [];
  for (let i = 0; i < toArray.length; i++) {
    events.push({
      eventId: `${sig.webhookId}:${i}`,
      provider: 'resend',
      providerMessageId,
      recipientDigest: await digestEmailAddress(toArray[i]!, sig.pepper),
      recipientAttribution: 'exact',
      type: eventType,
      occurredAt,
    });
  }
  return { ok: true, provider: 'resend', events };
}

function mapBirdWebhookType(
  rawType: string,
  data: Readonly<Record<string, unknown>>,
): { readonly type: EmailDeliveryEvent['type']; readonly reasonCode?: string } | undefined {
  switch (rawType) {
    case 'email.accepted':
    case 'email.processed':
      return { type: 'provider_accepted' };
    case 'email.delivered':
      return { type: 'delivered' };
    case 'email.deferred': {
      const cls = data.bounce_class;
      const reason = typeof data.defer_reason === 'string' && data.defer_reason.length > 0
        ? data.defer_reason.slice(0, 64)
        : cls !== undefined
        ? `bounce_class_${String(cls)}`
        : undefined;
      return { type: 'deferred', ...(reason ? { reasonCode: reason } : {}) };
    }
    case 'email.bounced':
    case 'email.out_of_band_bounce': {
      // Bird docs (guides/email/events): ONLY bounce_type === 'hard' (bounce_class 10, 30)
      // suppresses the address; soft, block, admin, and undetermined MUST NOT suppress.
      const bounceType = typeof data.bounce_type === 'string' ? data.bounce_type.toLowerCase() : '';
      const bounceClass = data.bounce_class !== undefined
        ? `bounce_class_${String(data.bounce_class)}`
        : undefined;
      const bounceCode = typeof data.bounce_code === 'string' && data.bounce_code.length > 0
        ? `smtp_${data.bounce_code}`
        : undefined;
      const reasonCode = bounceClass ?? bounceCode;
      return {
        type: bounceType === 'hard' ? 'bounced_hard' : 'bounced_soft',
        ...(reasonCode ? { reasonCode } : {}),
      };
    }
    case 'email.complained': {
      const feedbackType = typeof data.feedback_type === 'string' && data.feedback_type.length > 0
        ? data.feedback_type
        : undefined;
      return { type: 'complained', ...(feedbackType ? { reasonCode: feedbackType } : {}) };
    }
    case 'email.rejected': {
      const rejectionReason = typeof data.rejection_reason === 'string' &&
          data.rejection_reason.length > 0
        ? data.rejection_reason
        : 'rejected';
      return { type: 'failed', reasonCode: rejectionReason };
    }
    default:
      return undefined;
  }
}

/**
 * Verify a Bird Platform API v1 signed delivery-status webhook following the Standard Webhooks
 * specification (`webhook-id`, `webhook-timestamp`, `webhook-signature` with `v1,<base64>`
 * HMAC-SHA-256 over `{webhook-id}.{webhook-timestamp}.{rawBody}` keyed by base64-decoded
 * `whsec_...` secret). Verified against `bird.com/docs/guides/webhooks` and
 * `bird.com/docs/guides/email/events` (2026-12-14, `#2915`).
 *
 * Synthetic test deliveries (`{ type, test: true }`) and unrecognized/non-delivery event types
 * (such as `email.opened`, `email.clicked`, `email.unsubscribed`) return `{ ok: true, events: [] }`.
 */
export async function verifyBirdEmailWebhook(
  input: VerifyEmailWebhookInput,
): Promise<EmailWebhookVerificationResult> {
  const sig = await verifyStandardWebhookSignature(input, {
    id: 'webhook-id',
    timestamp: 'webhook-timestamp',
    signature: 'webhook-signature',
  });
  if (!sig.ok) return sig;

  const payload = tryParseJsonObject(input.rawBody);
  if (!payload) return { ok: false, reason: 'invalid_payload' };

  // Synthetic Bird webhook probe: {"type":"email.delivered","test":true}
  if (payload.test === true) {
    return { ok: true, provider: 'bird', events: [] };
  }

  const rawType = typeof payload.type === 'string' ? payload.type : '';
  const dataVal = payload.data;
  if (typeof dataVal !== 'object' || dataVal === null || Array.isArray(dataVal)) {
    return { ok: false, reason: 'invalid_payload' };
  }
  const data = dataVal as Readonly<Record<string, unknown>>;

  const mapped = mapBirdWebhookType(rawType, data);
  if (!mapped) {
    return { ok: true, provider: 'bird', events: [] };
  }

  const providerMessageId = typeof data.email_id === 'string' && data.email_id.trim().length > 0
    ? data.email_id.trim()
    : typeof data.id === 'string' && data.id.trim().length > 0
    ? data.id.trim()
    : undefined;
  if (!providerMessageId) {
    return { ok: false, reason: 'invalid_payload' };
  }

  const occurredAt = parseInstantOrFallback(payload.timestamp, input.now);
  const recipient = typeof data.recipient === 'string' && data.recipient.trim().length > 0
    ? data.recipient.trim()
    : undefined;

  return {
    ok: true,
    provider: 'bird',
    events: [
      {
        eventId: sig.webhookId,
        provider: 'bird',
        providerMessageId,
        ...(recipient
          ? {
            recipientDigest: await digestEmailAddress(recipient, sig.pepper),
            recipientAttribution: 'exact' as const,
          }
          : { recipientAttribution: 'ambiguous_multi_recipient' as const }),
        type: mapped.type,
        occurredAt,
        ...(mapped.reasonCode ? { reasonCode: mapped.reasonCode } : {}),
      },
    ],
  };
}

/** Pre-bound Resend {@linkcode EmailWebhookVerifier} object. */
export const resendWebhookVerifier: EmailWebhookVerifier = {
  provider: 'resend',
  verify: verifyResendWebhook,
};

/** Pre-bound Bird Platform API v1 {@linkcode EmailWebhookVerifier} object. */
export const birdEmailWebhookVerifier: EmailWebhookVerifier = {
  provider: 'bird',
  verify: verifyBirdEmailWebhook,
};
