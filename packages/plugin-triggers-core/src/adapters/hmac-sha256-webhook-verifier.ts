import { createSecretKey, type KeyObject } from 'node:crypto';
import { verifyHmacSha256Signature } from '../domain/hmac-sha256.ts';
import type {
  WebhookVerificationRequest,
  WebhookVerificationResult,
  WebhookVerifierPort,
} from '../ports/mod.ts';

const SECRET_ENCODER = new TextEncoder();

/** Options for the HMAC SHA-256 webhook verifier. */
export type HmacSha256WebhookVerifierOptions = Readonly<{
  secret?: string;
  signatureHeader?: string;
  idempotencyHeader?: string;
}>;

/** Verifies webhook signatures using HMAC SHA-256. */
export class HmacSha256WebhookVerifier implements WebhookVerifierPort {
  readonly #secret?: string;
  readonly #defaultKey?: KeyObject;
  readonly #signatureHeader: string;
  readonly #idempotencyHeader: string;

  /** Create a verifier with optional secret and header names. */
  constructor(options: HmacSha256WebhookVerifierOptions = {}) {
    this.#secret = options.secret;
    this.#defaultKey = options.secret
      ? createSecretKey(SECRET_ENCODER.encode(options.secret))
      : undefined;
    this.#signatureHeader = (options.signatureHeader ?? 'x-netscript-signature').toLowerCase();
    this.#idempotencyHeader = (options.idempotencyHeader ?? 'x-idempotency-key').toLowerCase();
  }

  /** Verify the request signature and surface an idempotency key when present. */
  verify(request: WebhookVerificationRequest): Promise<WebhookVerificationResult> {
    const secret = request.secret ?? this.#secret;
    if (!secret) {
      return Promise.resolve(verificationFailure('missing-secret'));
    }

    const signature = request.headers.get(this.#signatureHeader);
    if (!signature) {
      return Promise.resolve(verificationFailure('missing-signature'));
    }

    const precomputedKey = request.secret === undefined || request.secret === this.#secret
      ? this.#defaultKey
      : undefined;
    if (!verifyHmacSha256Signature(request.body, secret, signature, precomputedKey)) {
      return Promise.resolve(verificationFailure('invalid-signature'));
    }

    return Promise.resolve(Object.freeze({
      ok: true,
      idempotencyKey: request.headers.get(this.#idempotencyHeader) ?? undefined,
    }));
  }
}

function verificationFailure(reason: string): WebhookVerificationResult {
  return Object.freeze({ ok: false, reason });
}
