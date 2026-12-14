/**
 * Internal Bird Platform API v1 host resolution, payload building, and status/error mapping.
 *
 * @module
 */

import { uint8ArrayToBase64, validateProviderBaseUrl } from '../../domain/http.ts';
import type { EmailMessage, EmailMessageStatusResult } from '../../domain/types.ts';
import type { ValidatedEmailEnvelope } from '../../domain/validation.ts';

/** Regional Bird Platform API v1 host map (`eu1`, `us1`). */
export const BIRD_EMAIL_REGION_HOSTS: Readonly<Record<string, string>> = Object.freeze({
  eu1: 'https://eu1.platform.bird.com',
  us1: 'https://us1.platform.bird.com',
});

/** Verified Bird Platform API v1 `Idempotency-Key` retention window (~3 hours). */
export const BIRD_IDEMPOTENCY_WINDOW: Temporal.Duration = Temporal.Duration.from({ hours: 3 });

/** Resolve and validate a regional Bird Platform API v1 base URL (rejects legacy `api.bird.com`). */
export function resolveBirdBaseUrl(options: {
  readonly region?: string;
  readonly baseUrl?: string;
  readonly allowLoopbackForTesting?: boolean;
}): { readonly baseUrl: string; readonly regionTag: string } {
  if (options.baseUrl !== undefined) {
    const trimmed = options.baseUrl.replace(/\/$/, '');
    const check = validateProviderBaseUrl(trimmed, {
      allowLoopback: options.allowLoopbackForTesting,
    });
    if (!check.valid) {
      throw new RangeError(`Invalid Bird baseUrl: ${check.reason}`);
    }
    const host = check.url.hostname.toLowerCase();
    if (host === 'api.bird.com') {
      throw new RangeError(
        'Legacy host "api.bird.com" is forbidden; use a regional Platform API v1 host (e.g. eu1.platform.bird.com).',
      );
    }
    if (!options.allowLoopbackForTesting && !host.endsWith('.platform.bird.com')) {
      throw new RangeError(
        `Bird baseUrl host "${host}" must match "*.platform.bird.com".`,
      );
    }
    return { baseUrl: trimmed, regionTag: options.region ?? host.split('.')[0] ?? 'custom' };
  }
  const region = (options.region ?? 'eu1').trim().toLowerCase();
  const mapped = BIRD_EMAIL_REGION_HOSTS[region];
  if (!mapped) {
    throw new RangeError(
      `Unknown Bird region "${region}". Supply a verified region ("eu1", "us1") or an explicit "*.platform.bird.com" baseUrl.`,
    );
  }
  return { baseUrl: mapped, regionTag: region };
}

/** Extract Bird's message identifier (`id` or `data.id`) from a `202` send response. */
export function extractBirdMessageId(
  json: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
  if (!json) return undefined;
  if (typeof json.id === 'string' && json.id.trim().length > 0) return json.id.trim();
  const data = json.data;
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    const id = Reflect.get(data, 'id');
    if (typeof id === 'string' && id.trim().length > 0) return id.trim();
  }
  return undefined;
}

/** Normalize Bird `GET /v1/email/messages/{id}` aggregate status into {@linkcode EmailMessageStatusResult}. */
export function mapBirdStatus(raw: unknown): EmailMessageStatusResult['status'] {
  switch (typeof raw === 'string' ? raw.toLowerCase() : '') {
    case 'scheduled':
    case 'queued':
    case 'pending':
      return 'queued';
    case 'accepted':
    case 'processed':
    case 'sent':
      return 'provider_accepted';
    case 'delivered':
      return 'delivered';
    case 'deferred':
    case 'retrying':
    case 'delayed':
      return 'deferred';
    case 'bounced':
    case 'hard_bounce':
      return 'bounced_hard';
    case 'soft_bounce':
      return 'bounced_soft';
    case 'complained':
    case 'spam_complaint':
      return 'complained';
    case 'failed':
    case 'rejected':
    case 'partial_failure':
    case 'canceled':
      return 'failed';
    default:
      return 'unknown';
  }
}

/** Extract structured Bird error envelope fields (`error.code`, `error.name`, `error.message`). */
export function extractBirdErrorInfo(
  json: Readonly<Record<string, unknown>> | undefined,
): { readonly code: string; readonly name: string; readonly message: string } {
  const errObj =
    json && typeof json.error === 'object' && json.error !== null && !Array.isArray(json.error)
      ? json.error as Readonly<Record<string, unknown>>
      : json;
  return {
    code: typeof errObj?.code === 'string' ? errObj.code : '',
    name: typeof errObj?.name === 'string' ? errObj.name : '',
    message: typeof errObj?.message === 'string' ? errObj.message : '',
  };
}

/** Build the verified `POST /v1/email/messages` JSON request body. */
export function buildBirdEmailRequestBody(
  env: ValidatedEmailEnvelope,
  message: EmailMessage,
  defaultCategory: 'transactional' | 'marketing',
): Record<string, unknown> {
  return {
    category: defaultCategory,
    from: env.from,
    to: env.to,
    ...(env.cc.length > 0 ? { cc: env.cc } : {}),
    ...(env.bcc.length > 0 ? { bcc: env.bcc } : {}),
    ...(env.replyTo ? { reply_to: [env.replyTo] } : {}),
    subject: env.subject,
    text: env.text,
    ...(env.html !== undefined ? { html: env.html } : {}),
    ...(Object.keys(env.headers).length > 0 ? { headers: env.headers } : {}),
    ...(message.attachments && message.attachments.length > 0
      ? {
        attachments: message.attachments.map((att) => ({
          filename: att.filename,
          content_type: att.contentType,
          content: uint8ArrayToBase64(att.content),
          ...(att.contentId ? { content_id: att.contentId } : {}),
        })),
      }
      : {}),
    ...(message.sensitivity === 'auth_secret' ? { track_opens: false, track_clicks: false } : {}),
  };
}
