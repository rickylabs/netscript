/**
 * Auth-agnostic email address ownership verification (`@netscript/email/verification`, `#2916`).
 *
 * Allows any host (including `@netscript/auth-kv-oauth` or custom auth hosts without Better Auth)
 * to prove a principal controls an email address over any {@linkcode EmailTransportPort} with
 * `sensitivity: 'auth_secret'`, keyed HMAC-SHA-256 code hashing, per-principal single-pending
 * superseding, attempt caps, rate limiting, and host-supplied durable storage.
 *
 * @module
 */

import { createSystemTransportClock } from '../domain/http.ts';
import type {
  EmailAddress,
  EmailTransportOutcome,
  SecretRef,
  SecretResolver,
  TransportClockPort,
} from '../domain/types.ts';
import {
  constantTimeEqual,
  normalizeEmailAddress,
  validateEmailAddress,
} from '../domain/validation.ts';
import type { EmailTransportPort } from '../ports/mod.ts';

/** Persisted pending address-verification challenge stored by the host. */
export interface PendingEmailAddressVerification {
  readonly tenantKey: string;
  readonly principalId: string;
  /** Normalized canonical email address being verified. */
  readonly address: string;
  /** Keyed HMAC-SHA-256 hex digest of the one-time verification code (plaintext is never stored). */
  readonly codeDigest: string;
  readonly issuedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly attemptsRemaining: number;
}

/**
 * Host-supplied durable storage port for email address ownership verification (`#2916`).
 *
 * Implementations back this with PostgreSQL, Deno KV, or another durable store; the helper keeps
 * zero state in memory.
 */
export interface EmailAddressVerificationStorePort {
  /** Atomically store or replace the single pending challenge for `(tenantKey, principalId)`. */
  readonly putPending: (record: PendingEmailAddressVerification) => Promise<void>;
  /** Load the currently pending challenge for `(tenantKey, principalId)`, if any. */
  readonly getPending: (
    tenantKey: string,
    principalId: string,
  ) => Promise<PendingEmailAddressVerification | undefined>;
  /** Update the remaining attempts on an active challenge (or delete when locked). */
  readonly updatePendingAttempts: (
    tenantKey: string,
    principalId: string,
    attemptsRemaining: number,
  ) => Promise<void>;
  /** Delete any pending challenge for `(tenantKey, principalId)`. */
  readonly deletePending: (tenantKey: string, principalId: string) => Promise<void>;
  /**
   * Atomically record an issue attempt timestamp and return the total number of issues recorded
   * for `(tenantKey, principalId)` within `[now - windowMs, now]`.
   */
  readonly recordAndCountIssue: (params: {
    readonly tenantKey: string;
    readonly principalId: string;
    readonly now: Temporal.Instant;
    readonly windowMs: number;
  }) => Promise<number>;
}

/** Message content rendered by the host for a one-time address verification email. */
export interface RenderedVerificationEmail {
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly locale?: string;
}

/** Options constructing {@linkcode createEmailAddressVerifier}. */
export interface EmailAddressVerifierOptions {
  readonly transport: EmailTransportPort;
  readonly store: EmailAddressVerificationStorePort;
  /** Host-owned HMAC pepper (`>= 32` random bytes) used to key stored OTP digests. */
  readonly digestPepper: SecretRef;
  readonly secrets: SecretResolver;
  /** Verified sender address used when delivering verification codes. */
  readonly from: EmailAddress;
  /** Optional Reply-To address on verification emails. */
  readonly replyTo?: EmailAddress;
  /** Render the localized verification message containing `code` and `expiresAt`. */
  readonly renderMessage?: (params: {
    readonly code: string;
    readonly address: string;
    readonly expiresAt: Temporal.Instant;
    readonly locale?: string;
  }) => RenderedVerificationEmail;
  /** Code digit length (default `6`, range `6..10`). */
  readonly codeDigits?: number;
  /** Code lifetime in seconds (default `600` = 10 minutes, aligned with RFC 0022). */
  readonly ttlSeconds?: number;
  /** Maximum wrong confirmation attempts per issued code (default `5`, aligned with RFC 0022). */
  readonly maxAttempts?: number;
  /** Maximum issues per `(tenantKey, principalId)` within `issueWindowSeconds` (default `5`). */
  readonly maxIssuesPerWindow?: number;
  /** Sliding issue rate-limit window in seconds (default `900` = 15 minutes). */
  readonly issueWindowSeconds?: number;
  readonly clock?: TransportClockPort;
}

/** Typed result returned by {@linkcode EmailAddressVerifier.issue}. */
export type IssueEmailVerificationResult =
  | {
    readonly status: 'sent';
    readonly address: string;
    readonly expiresAt: Temporal.Instant;
    readonly providerMessageId: string;
  }
  | {
    readonly status: 'invalid_address';
    readonly reason: string;
  }
  | {
    readonly status: 'rate_limited';
    readonly retryAfterSeconds: number;
  }
  | {
    readonly status: 'send_failed';
    readonly outcome: Exclude<EmailTransportOutcome, { readonly status: 'provider_accepted' }>;
  };

/** Typed result returned by {@linkcode EmailAddressVerifier.confirm}. */
export type ConfirmEmailVerificationResult =
  | {
    readonly status: 'verified';
    readonly address: string;
    readonly verifiedAt: Temporal.Instant;
    /** Fresh opaque ownership version to persist and return from `RecipientChannelAddressResolverPort`. */
    readonly ownershipVersion: string;
  }
  | { readonly status: 'wrong_code'; readonly attemptsRemaining: number }
  | { readonly status: 'expired' }
  | { readonly status: 'locked' };

/** Provider-neutral, auth-agnostic email address ownership verifier (`#2916`). */
export interface EmailAddressVerifier {
  /** Issue a fresh one-time verification code and deliver it with `sensitivity: 'auth_secret'`. */
  readonly issue: (params: {
    readonly tenantKey: string;
    readonly principalId: string;
    readonly address: string;
    readonly locale?: string;
    readonly signal?: AbortSignal;
  }) => Promise<IssueEmailVerificationResult>;
  /** Confirm a user-entered code for `(tenantKey, principalId)`. */
  readonly confirm: (params: {
    readonly tenantKey: string;
    readonly principalId: string;
    readonly code: string;
    readonly signal?: AbortSignal;
  }) => Promise<ConfirmEmailVerificationResult>;
  /** Cancel and clear any pending verification for `(tenantKey, principalId)`. */
  readonly cancel: (params: {
    readonly tenantKey: string;
    readonly principalId: string;
  }) => Promise<void>;
}

/** Generate an unbiased numeric verification code of length `digits` using `crypto.getRandomValues`. */
function generateNumericCode(digits: number): string {
  const out: string[] = [];
  const buf = new Uint8Array(16);
  while (out.length < digits) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      // Rejection sampling: 250 is a multiple of 10, preventing modulo bias
      if (byte < 250) {
        out.push(String(byte % 10));
        if (out.length === digits) break;
      }
    }
  }
  return out.join('');
}

async function computeCodeDigest(
  tenantKey: string,
  principalId: string,
  address: string,
  code: string,
  pepper: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`email-verify:v1:${tenantKey}:${principalId}:${address}:${code}`),
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function defaultRenderVerificationEmail(params: {
  readonly code: string;
  readonly address: string;
  readonly expiresAt: Temporal.Instant;
}): RenderedVerificationEmail {
  return {
    subject: 'Verify your email address',
    text:
      `Your verification code is ${params.code}. It expires at ${params.expiresAt.toString()}. If you did not request this, you can ignore this email.`,
  };
}

/**
 * Create a standalone, auth-agnostic email address ownership verifier (`#2916`).
 *
 * Persist the returned `{ address, verifiedAt, ownershipVersion }` in your application store and
 * return `{ address, verified: true, ownershipVersion }` from `RecipientChannelAddressResolverPort`
 * in `@netscript/plugin-notifications-core`.
 */
export function createEmailAddressVerifier(
  options: EmailAddressVerifierOptions,
): EmailAddressVerifier {
  const clock = options.clock ?? createSystemTransportClock();
  const digits = Math.min(10, Math.max(6, Math.floor(options.codeDigits ?? 6)));
  const ttlSeconds = Math.max(60, Math.floor(options.ttlSeconds ?? 600));
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 5));
  const maxIssuesPerWindow = Math.max(1, Math.floor(options.maxIssuesPerWindow ?? 5));
  const issueWindowSeconds = Math.max(60, Math.floor(options.issueWindowSeconds ?? 900));
  const renderMessage = options.renderMessage ?? defaultRenderVerificationEmail;

  return {
    issue: async ({ tenantKey, principalId, address, locale, signal }) => {
      const check = validateEmailAddress(address);
      if (!check.valid) {
        return { status: 'invalid_address', reason: check.message };
      }
      const normalized = normalizeEmailAddress(address);
      const now = clock.now();
      const count = await options.store.recordAndCountIssue({
        tenantKey,
        principalId,
        now,
        windowMs: issueWindowSeconds * 1_000,
      });
      if (count > maxIssuesPerWindow) {
        return { status: 'rate_limited', retryAfterSeconds: issueWindowSeconds };
      }

      const pepper = await options.secrets.resolve(options.digestPepper, signal);
      const code = generateNumericCode(digits);
      const expiresAt = now.add({ seconds: ttlSeconds });
      const codeDigest = await computeCodeDigest(tenantKey, principalId, normalized, code, pepper);

      // Supersede any earlier pending verification for this principal BEFORE sending
      await options.store.putPending({
        tenantKey,
        principalId,
        address: normalized,
        codeDigest,
        issuedAt: now,
        expiresAt,
        attemptsRemaining: maxAttempts,
      });

      const rendered = renderMessage({
        code,
        address: normalized,
        expiresAt,
        ...(locale ? { locale } : {}),
      });
      const idempotencyKey = `email-verify:${crypto.randomUUID()}`;
      const outcome = await options.transport.send(
        {
          idempotencyKey,
          tenantKey,
          from: options.from,
          to: [{ email: normalized }],
          ...(options.replyTo ? { replyTo: options.replyTo } : {}),
          subject: rendered.subject,
          text: rendered.text,
          ...(rendered.html !== undefined ? { html: rendered.html } : {}),
          ...(rendered.locale ?? locale ? { locale: rendered.locale ?? locale } : {}),
          sensitivity: 'auth_secret',
          expiresAt,
        },
        { signal },
      );

      if (outcome.status !== 'provider_accepted') {
        // Clear pending record on definite pre-handoff failure so the user isn't stuck on an undelivered code.
        // On ambiguous, leave the pending code valid in case the message actually arrived (never auto-retry!).
        if (outcome.status !== 'ambiguous') {
          await options.store.deletePending(tenantKey, principalId);
        }
        return { status: 'send_failed', outcome };
      }

      return {
        status: 'sent',
        address: normalized,
        expiresAt,
        providerMessageId: outcome.providerMessageId,
      };
    },

    confirm: async ({ tenantKey, principalId, code, signal }) => {
      const pending = await options.store.getPending(tenantKey, principalId);
      if (!pending) {
        return { status: 'expired' };
      }
      const now = clock.now();
      if (Temporal.Instant.compare(now, pending.expiresAt) >= 0) {
        await options.store.deletePending(tenantKey, principalId);
        return { status: 'expired' };
      }
      if (pending.attemptsRemaining <= 0) {
        await options.store.deletePending(tenantKey, principalId);
        return { status: 'locked' };
      }

      const pepper = await options.secrets.resolve(options.digestPepper, signal);
      const trimmedCode = code.trim();
      const candidateDigest = await computeCodeDigest(
        tenantKey,
        principalId,
        pending.address,
        trimmedCode,
        pepper,
      );
      const enc = new TextEncoder();
      const matched = constantTimeEqual(
        enc.encode(pending.codeDigest),
        enc.encode(candidateDigest),
      );
      if (!matched) {
        const remaining = pending.attemptsRemaining - 1;
        if (remaining <= 0) {
          await options.store.deletePending(tenantKey, principalId);
          return { status: 'locked' };
        }
        await options.store.updatePendingAttempts(tenantKey, principalId, remaining);
        return { status: 'wrong_code', attemptsRemaining: remaining };
      }

      await options.store.deletePending(tenantKey, principalId);
      return {
        status: 'verified',
        address: pending.address,
        verifiedAt: now,
        ownershipVersion: `v1_${crypto.randomUUID()}`,
      };
    },

    cancel: async ({ tenantKey, principalId }) => {
      await options.store.deletePending(tenantKey, principalId);
    },
  };
}
