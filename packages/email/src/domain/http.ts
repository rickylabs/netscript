/**
 * Shared hardened HTTP transport utilities for `@netscript/email`:
 * bounded 64 KiB response reads, `Retry-After` parsing, HTTPS allowlist checks,
 * timeout composition, and default HTTP status classification (RFC 0021 §4.2).
 *
 * @module
 */

import {
  DEFAULT_EMAIL_TIMEOUT_MS,
  type EmailTransportOutcome,
  MAX_EMAIL_RESPONSE_BYTES,
  type SecretRef,
  type SecretResolver,
  type TransportClockPort,
} from './types.ts';

/** Production system clock backed by `Temporal.Now.instant()` and `performance.now()`. */
export function createSystemTransportClock(): TransportClockPort {
  return {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };
}

/** Parse HTTP `Retry-After` header (delta-seconds or IMF-fixdate) into a non-negative `Temporal.Duration`. */
export function parseRetryAfter(
  headerValue: string | null,
  now: Temporal.Instant,
): Temporal.Duration | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    if (Number.isSafeInteger(secs) && secs >= 0) {
      return Temporal.Duration.from({ seconds: Math.min(secs, 86_400 * 7) });
    }
    return undefined;
  }
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return undefined;
  const deltaSec = Math.max(0, Math.ceil((parsedMs - now.epochMilliseconds) / 1_000));
  return Temporal.Duration.from({ seconds: Math.min(deltaSec, 86_400 * 7) });
}

/**
 * Read a `Response` body up to `maxBytes` (default `64 KiB`) without buffering unbounded payloads.
 * Cancels the remaining stream cleanly when truncated.
 */
export async function readBoundedText(
  response: Response,
  maxBytes: number = MAX_EMAIL_RESPONSE_BYTES,
): Promise<{ readonly text: string; readonly truncated: boolean }> {
  if (!response.body) {
    return { text: '', truncated: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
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
  return { text: new TextDecoder().decode(merged), truncated };
}

/** Combine an optional caller `AbortSignal` with a bounded default timeout. */
export function composeTimeoutSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number = DEFAULT_EMAIL_TIMEOUT_MS,
): {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
  readonly didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, Math.max(1, timeoutMs));

  const onCallerAbort = () => {
    clearTimeout(timer);
    controller.abort(callerSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      onCallerAbort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

/** Resolve a `SecretRef` via `SecretResolver`, returning a typed `invalid_config` outcome on failure. */
export async function resolveSecretOrFail(
  ref: SecretRef,
  resolver: SecretResolver,
  meta: {
    readonly provider: string;
    readonly routeIdentity: string;
    readonly signal?: AbortSignal;
  },
): Promise<
  | { readonly ok: true; readonly secret: string }
  | { readonly ok: false; readonly outcome: EmailTransportOutcome }
> {
  try {
    const secret = await resolver.resolve(ref, meta.signal);
    if (typeof secret !== 'string' || secret.trim().length === 0) {
      return {
        ok: false,
        outcome: {
          status: 'invalid_config',
          provider: meta.provider,
          routeIdentity: meta.routeIdentity,
          reasonCode: 'missing_secret',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: false,
        },
      };
    }
    return { ok: true, secret: secret.trim() };
  } catch {
    return {
      ok: false,
      outcome: {
        status: 'invalid_config',
        provider: meta.provider,
        routeIdentity: meta.routeIdentity,
        reasonCode: 'missing_secret',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }
}

/** Safely parse a JSON object without leaking raw text on failure. */
export function tryParseJsonObject(text: string): Readonly<Record<string, unknown>> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Readonly<Record<string, unknown>>;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Validate an HTTPS API base URL (optionally allowing loopback only when explicitly requested). */
export function validateProviderBaseUrl(
  rawUrl: string,
  options: { readonly allowLoopback?: boolean } = {},
): { readonly valid: true; readonly url: URL } | {
  readonly valid: false;
  readonly reason: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'invalid_url' };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0 || parsed.hash.length > 0) {
    return { valid: false, reason: 'userinfo_or_fragment_forbidden' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    options.allowLoopback &&
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (host === '127.0.0.1' || host === 'localhost' || host === '[::1]')
  ) {
    return { valid: true, url: parsed };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'https_required' };
  }
  return { valid: true, url: parsed };
}

/**
 * Default HTTP error status classification shared across HTTP email adapters (RFC 0021 §4.2).
 */
export function classifyDefaultHttpStatus(params: {
  readonly status: number;
  readonly provider: string;
  readonly routeIdentity: string;
  readonly idempotencyKey: string;
  readonly retryAfter?: Temporal.Duration;
  readonly retryPolicy:
    | 'same_idempotency_key_only'
    | 'reconcile_status_first'
    | 'manual_or_webhook_only';
  readonly idempotencyWindow?: Temporal.Duration;
}): EmailTransportOutcome {
  const {
    status,
    provider,
    routeIdentity,
    idempotencyKey,
    retryAfter,
    retryPolicy,
    idempotencyWindow,
  } = params;
  if (status === 401 || status === 403) {
    return {
      status: 'invalid_config',
      provider,
      routeIdentity,
      reasonCode: 'auth_failed',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: false,
      httpStatus: status,
    };
  }
  if (status === 402) {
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
      httpStatus: status,
    };
  }
  if (status === 408) {
    return {
      status: 'ambiguous',
      provider,
      routeIdentity,
      idempotencyKey,
      reasonCode: 'http_408',
      preHandoff: false,
      retryPolicy,
      ...(idempotencyWindow ? { idempotencyWindow } : {}),
      httpStatus: status,
    };
  }
  if (status === 413) {
    return {
      status: 'failed',
      provider,
      routeIdentity,
      reasonCode: 'attachment_too_large',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: false,
      httpStatus: status,
    };
  }
  if (status === 421) {
    return {
      status: 'invalid_config',
      provider,
      routeIdentity,
      reasonCode: 'wrong_region',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: false,
      httpStatus: status,
    };
  }
  if (status === 429) {
    return {
      status: 'transient_error',
      provider,
      routeIdentity,
      reasonCode: 'rate_limited',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: true,
      holdScope: 'message',
      ...(retryAfter ? { retryAfter } : {}),
      httpStatus: status,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      status: 'failed',
      provider,
      routeIdentity,
      reasonCode: 'provider_rejected',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: false,
      httpStatus: status,
    };
  }
  return {
    status: 'ambiguous',
    provider,
    routeIdentity,
    idempotencyKey,
    reasonCode: 'http_5xx',
    preHandoff: false,
    retryPolicy,
    ...(idempotencyWindow ? { idempotencyWindow } : {}),
    httpStatus: status,
  };
}

/** Encode a `Uint8Array` to standard RFC 4648 base64 string (chunk-safe for large attachments). */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
