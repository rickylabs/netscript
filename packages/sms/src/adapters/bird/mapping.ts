/**
 * Wire mapping and regional host allowlist helpers for Bird Platform API v1 SMS
 * (`@netscript/sms/bird`, RFC 0021 §4.4).
 *
 * Uses verified live `eu1.platform.bird.com` wire facts:
 * - `POST /v1/sms/messages` with `{ to, from, text, category }` (**strictly `text`, never `body`**)
 * - `HTTP 402` `{ type: "billing_error", code: "E07001", name: "WalletInsufficientBalance" }` →
 *   `transient_error/wallet_exhausted` (`holdScope: 'tenant_provider'`, `preHandoff: true`)
 * - `HTTP 409` `E01004`/`RequestInProgress` vs `E01005`/`IdempotencyKeyReuse`
 * - `Idempotency-Key` verified 3-hour retention window (`PT3H`)
 *
 * @module
 */

import { validateProviderBaseUrl } from '../../domain/http.ts';
import type { ValidatedSmsEnvelope } from '../../domain/text.ts';
import type { SmsMessageStatusResult } from '../../domain/types.ts';

/** Regional Bird Platform API v1 SMS base URLs (rejects legacy `api.bird.com`). */
export const BIRD_SMS_REGION_HOSTS: Readonly<Record<string, string>> = {
  eu1: 'https://eu1.platform.bird.com',
  us1: 'https://us1.platform.bird.com',
};

/**
 * Verified Bird Platform API v1 `Idempotency-Key` retention window (`PT3H` = 3 hours).
 *
 * Note: Bird `HTTP 402` (`WalletInsufficientBalance`) responses may still pin a submitted
 * `Idempotency-Key` in some edge cases; callers retrying after funding a wallet should use a
 * fresh key or verify wallet balance first, while post-write `ambiguous` retries reuse the exact key.
 */
export const BIRD_IDEMPOTENCY_WINDOW: Temporal.Duration = Temporal.Duration.from({ hours: 3 });

const BIRD_REGIONAL_HOST_RE = /^[a-z0-9-]+\.platform\.bird\.com$/;

/** Validate and resolve the regional Bird Platform API v1 base URL (rejects legacy `api.bird.com`). */
export function resolveBirdSmsBaseUrl(options: {
  readonly region?: string;
  readonly baseUrl?: string;
  readonly allowLoopbackForTesting?: boolean;
}): { readonly baseUrl: string; readonly regionTag: string } {
  if (options.baseUrl !== undefined) {
    const check = validateProviderBaseUrl(options.baseUrl, {
      allowLoopback: options.allowLoopbackForTesting,
    });
    if (!check.valid) {
      throw new RangeError(`Invalid Bird baseUrl: ${check.reason}`);
    }
    const host = check.url.hostname.toLowerCase();
    if (host === 'api.bird.com') {
      throw new RangeError(
        'Legacy api.bird.com is forbidden for Bird Platform API v1; use https://eu1.platform.bird.com or https://us1.platform.bird.com.',
      );
    }
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
    if (!isLoopback && !BIRD_REGIONAL_HOST_RE.test(host)) {
      throw new RangeError(
        `Bird baseUrl host "${host}" must match *.platform.bird.com (e.g. eu1.platform.bird.com).`,
      );
    }
    const clean = check.url.toString().replace(/\/+$/, '');
    const regionTag = isLoopback ? 'loopback' : host.split('.')[0] ?? 'regional';
    return { baseUrl: clean, regionTag };
  }

  const region = (options.region ?? 'eu1').trim().toLowerCase();
  const mapped = BIRD_SMS_REGION_HOSTS[region];
  if (!mapped) {
    if (!/^[a-z0-9]{2,8}$/.test(region)) {
      throw new RangeError(`Invalid Bird region "${options.region}".`);
    }
    return { baseUrl: `https://${region}.platform.bird.com`, regionTag: region };
  }
  return { baseUrl: mapped, regionTag: region };
}

/** Build a Bird Platform API v1 `POST /v1/sms/messages` JSON request payload (strictly `text`, never `body`). */
export function buildBirdSmsRequestBody(
  env: ValidatedSmsEnvelope,
): Record<string, unknown> {
  return {
    to: env.to,
    from: env.from,
    text: env.text,
    category: env.category,
  };
}

/** Extract Bird's provider message ID (`id` or `data.id`) from a `202` response payload. */
export function extractBirdSmsMessageId(
  parsed: Readonly<Record<string, unknown>> | undefined,
): string | undefined {
  if (!parsed) return undefined;
  if (typeof parsed.id === 'string' && parsed.id.trim().length > 0) {
    return parsed.id.trim();
  }
  const data = parsed.data;
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    const id = (data as Readonly<Record<string, unknown>>).id;
    if (typeof id === 'string' && id.trim().length > 0) return id.trim();
  }
  return undefined;
}

/** Extract structured Bird error code / name (`E07001`, `WalletInsufficientBalance`, `E01004`, `E01005`, etc.). */
export function extractBirdSmsErrorInfo(
  parsed: Readonly<Record<string, unknown>> | undefined,
): { readonly code?: string; readonly name?: string; readonly type?: string } {
  if (!parsed) return {};
  const errObj = typeof parsed.error === 'object' && parsed.error !== null &&
      !Array.isArray(parsed.error)
    ? parsed.error as Readonly<Record<string, unknown>>
    : parsed;
  return {
    ...(typeof errObj.code === 'string' ? { code: errObj.code } : {}),
    ...(typeof errObj.name === 'string' ? { name: errObj.name } : {}),
    ...(typeof errObj.type === 'string' ? { type: errObj.type } : {}),
  };
}

/** Map a Bird Platform API v1 SMS status string to {@linkcode SmsMessageStatusResult.status}. */
export function mapBirdSmsStatus(rawStatus: unknown): SmsMessageStatusResult['status'] {
  if (typeof rawStatus !== 'string') return 'unknown';
  switch (rawStatus.trim().toLowerCase()) {
    case 'queued':
    case 'pending':
    case 'scheduled':
      return 'queued';
    case 'accepted':
    case 'sent':
    case 'sending':
    case 'submitted':
      return 'provider_accepted';
    case 'delivered':
      return 'delivered';
    case 'undelivered':
    case 'delivery_failed':
      return 'undelivered';
    case 'expired':
      return 'expired';
    case 'failed':
    case 'rejected':
    case 'cancelled':
      return 'failed';
    default:
      return 'unknown';
  }
}

/** Parse optional provider-reported billed segment count from a Bird SMS status payload. */
export function extractBirdSegmentCount(
  parsed: Readonly<Record<string, unknown>> | undefined,
): number | undefined {
  if (!parsed) return undefined;
  const data =
    typeof parsed.data === 'object' && parsed.data !== null && !Array.isArray(parsed.data)
      ? parsed.data as Readonly<Record<string, unknown>>
      : parsed;
  const raw = data.segment_count ?? data.segmentCount ?? data.parts ?? data.segments;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsedInt = Number.parseInt(raw.trim(), 10);
    return parsedInt > 0 ? parsedInt : undefined;
  }
  return undefined;
}
