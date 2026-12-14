/**
 * Pure WebCrypto RS256 Google OAuth2 service-account JWT signer & single-flight token cache for
 * `@netscript/push-fcm`.
 *
 * @module
 */

import type { NotificationClockPort } from '@netscript/plugin-notifications-core/ports/providers';
import {
  DEFAULT_FCM_TIMEOUT_MS,
  DEFAULT_FCM_TOKEN_URL,
  FCM_OAUTH_SCOPE,
  type FcmServiceAccountCredentials,
  MAX_FCM_RESPONSE_BYTES,
} from '../domain/mod.ts';

const TEXT_ENCODER = new TextEncoder();
const EARLY_REFRESH_SECONDS = 300;
const JWT_LIFETIME_SECONDS = 3600;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Decode a PKCS#8 PEM RSA private key into DER bytes. */
export function decodePkcs8Pem(pem: string): Uint8Array<ArrayBuffer> {
  const cleaned = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (cleaned.length === 0) {
    throw new TypeError('Empty PKCS#8 private key PEM.');
  }
  const binary = atob(cleaned);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Import an RSA PKCS#8 private key PEM into a WebCrypto RS256 signing key. */
export async function importServiceAccountPrivateKey(privateKeyPem: string): Promise<CryptoKey> {
  const der = decodePkcs8Pem(privateKeyPem);
  return await crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/** Sign a Google OAuth2 JWT bearer assertion (`RS256`, `exp <= iat + 3600`). */
export async function signServiceAccountJwt(input: {
  /** Service account metadata. */
  readonly credentials: FcmServiceAccountCredentials;
  /** Imported RS256 WebCrypto private key. */
  readonly signingKey: CryptoKey;
  /** Token audience URL (`https://oauth2.googleapis.com/token`). */
  readonly audience: string;
  /** Current instant from injected clock. */
  readonly now: Temporal.Instant;
}): Promise<string> {
  const iat = Math.floor(input.now.epochMilliseconds / 1000);
  const exp = iat + JWT_LIFETIME_SECONDS;
  const headerObj: Record<string, string> = {
    alg: 'RS256',
    typ: 'JWT',
    ...(input.credentials.privateKeyId ? { kid: input.credentials.privateKeyId } : {}),
  };
  const payloadObj = {
    iss: input.credentials.clientEmail,
    scope: FCM_OAUTH_SCOPE,
    aud: input.audience,
    iat,
    exp,
  };
  const headerB64 = encodeBase64Url(TEXT_ENCODER.encode(JSON.stringify(headerObj)));
  const payloadB64 = encodeBase64Url(TEXT_ENCODER.encode(JSON.stringify(payloadObj)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const inputBytes = TEXT_ENCODER.encode(signingInput);
  const inputBuf = new Uint8Array(new ArrayBuffer(inputBytes.byteLength));
  inputBuf.set(inputBytes);
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', input.signingKey, inputBuf),
  );
  return `${signingInput}.${encodeBase64Url(signature)}`;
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

/** Single-flight OAuth2 access token provider for FCM HTTP v1. */
export interface FcmAccessTokenProvider {
  /** Return a valid cached OAuth2 bearer token, refreshing early or when `forceRefresh` is set. */
  readonly getAccessToken: (
    options?: { readonly forceRefresh?: boolean; readonly signal?: AbortSignal },
  ) => Promise<
    { readonly ok: true; readonly accessToken: string } | {
      readonly ok: false;
      readonly reason: string;
      readonly transient: boolean;
    }
  >;
  /** Verify service-account private key can be imported. */
  readonly verifyKey: () => Promise<void>;
}

/** Create a single-flight cached OAuth2 token provider keyed by `(projectId, clientEmail, privateKeyId)`. */
export function createFcmAccessTokenProvider(options: {
  readonly credentials: FcmServiceAccountCredentials;
  readonly clock: NotificationClockPort;
  readonly tokenUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}): FcmAccessTokenProvider {
  const tokenUrl = options.tokenUrl ?? DEFAULT_FCM_TOKEN_URL;
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FCM_TIMEOUT_MS;

  const cacheKey = `${options.credentials.projectId}|${options.credentials.clientEmail}|${
    options.credentials.privateKeyId ?? ''
  }`;
  let signingKeyPromise: Promise<CryptoKey> | null = null;
  const tokenCache = new Map<
    string,
    { readonly accessToken: string; readonly refreshAfterMs: number }
  >();
  let inFlight:
    | Promise<
      | { readonly ok: true; readonly accessToken: string }
      | { readonly ok: false; readonly reason: string; readonly transient: boolean }
    >
    | null = null;

  function getSigningKey(): Promise<CryptoKey> {
    if (!signingKeyPromise) {
      signingKeyPromise = importServiceAccountPrivateKey(options.credentials.privateKeyPem);
    }
    return signingKeyPromise;
  }

  async function exchangeToken(
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly accessToken: string }
    | { readonly ok: false; readonly reason: string; readonly transient: boolean }
  > {
    let signingKey: CryptoKey;
    try {
      signingKey = await getSigningKey();
    } catch {
      return { ok: false, reason: 'service_account_key_invalid', transient: false };
    }

    const now = options.clock.now();
    const assertion = await signServiceAccountJwt({
      credentials: options.credentials,
      signingKey,
      audience: tokenUrl,
      now,
    });

    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    let response: Response;
    try {
      response = await fetchFn(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        redirect: 'error',
        signal: combinedSignal,
      });
    } catch {
      return { ok: false, reason: 'oauth_transport_error', transient: true };
    }

    const text = await readBoundedText(response, MAX_FCM_RESPONSE_BYTES).catch(() => '');
    if (response.status >= 500 || response.status === 429) {
      return { ok: false, reason: `oauth_http_${response.status}`, transient: true };
    }
    if (!response.ok) {
      return { ok: false, reason: `oauth_rejected_${response.status}`, transient: false };
    }

    let parsed: { readonly access_token?: unknown; readonly expires_in?: unknown };
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'oauth_malformed_json', transient: true };
    }
    if (typeof parsed.access_token !== 'string' || parsed.access_token.length === 0) {
      return { ok: false, reason: 'oauth_missing_access_token', transient: true };
    }
    const expiresInSec = typeof parsed.expires_in === 'number' && parsed.expires_in > 0
      ? parsed.expires_in
      : 3600;
    const refreshLeadSec = Math.min(EARLY_REFRESH_SECONDS, Math.floor(expiresInSec / 2));
    tokenCache.set(cacheKey, {
      accessToken: parsed.access_token,
      refreshAfterMs: options.clock.now().epochMilliseconds +
        Math.max(1, expiresInSec - refreshLeadSec) * 1000,
    });
    return { ok: true, accessToken: parsed.access_token };
  }

  return {
    getAccessToken: async (opts) => {
      const force = opts?.forceRefresh === true;
      const nowMs = options.clock.now().epochMilliseconds;
      const cached = tokenCache.get(cacheKey);
      if (!force && cached && nowMs < cached.refreshAfterMs) {
        return { ok: true, accessToken: cached.accessToken };
      }
      if (force) {
        tokenCache.delete(cacheKey);
      }
      if (!inFlight) {
        // Detach individual caller AbortSignal from shared single-flight token fetch so one
        // aborted caller never fails concurrent senders sharing the exchange!
        inFlight = exchangeToken(undefined).finally(() => {
          inFlight = null;
        });
      }
      const callerSignal = opts?.signal;
      if (!callerSignal) return await inFlight;
      if (callerSignal.aborted) {
        return { ok: false, reason: 'oauth_caller_aborted', transient: true };
      }
      return await new Promise((resolve) => {
        const onAbort = () => {
          resolve({ ok: false, reason: 'oauth_caller_aborted', transient: true });
        };
        callerSignal.addEventListener('abort', onAbort, { once: true });
        inFlight!.then((res) => {
          callerSignal.removeEventListener('abort', onAbort);
          resolve(res);
        });
      });
    },

    verifyKey: async () => {
      await getSigningKey();
    },
  };
}
