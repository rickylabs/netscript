/** Artifact category bound into a signed human approval. */
export type CommandApprovalArtifactKind = 'planHash' | 'stagedDiffHash' | 'commandArgsHash';

/** Exact execution envelope cryptographically signed by an out-of-band operator or host. */
export interface CommandApprovalBinding {
  /** Mandatory non-empty principal identifier that authorized the operation. */
  readonly principal: string;
  /** Credential-free fingerprint of the resolved physical database target. */
  readonly physicalTarget: string;
  /** Server-bound deployment environment name. */
  readonly environment: string;
  /** Canonical normalized command path (for example `'db migrate'` or `'db pull'`). */
  readonly command: string;
  /** Lowercase SHA-256 hex digest of length-prefixed canonical command arguments. */
  readonly argsDigest: string;
  /** Kind of server-derived artifact bound to this approval. */
  readonly artifactKind: CommandApprovalArtifactKind;
  /** Lowercase SHA-256 hex digest of the previewed artifact. */
  readonly artifactHash: string;
  /** ISO-8601 expiry timestamp after which the approval is rejected. */
  readonly expiresAt: string;
  /** Unique single-use nonce preventing replay within the validity window. */
  readonly nonce: string;
}

/** Signed HMAC-SHA256 approval payload submitted alongside a `confirm`-tier request. */
export interface SignedCommandApproval {
  /** Approval envelope schema version. */
  readonly version: 1;
  /** Bound execution parameters signed by the operator/host. */
  readonly binding: CommandApprovalBinding;
  /** Lowercase 64-character hex HMAC-SHA256 signature over the canonical binding. */
  readonly signature: string;
}

/** Machine-readable failure reason returned when approval verification fails. */
export type ApprovalFailureCode =
  | 'approval_secret_unconfigured'
  | 'approval_invalid_format'
  | 'approval_principal_denied'
  | 'approval_expired'
  | 'approval_binding_mismatch'
  | 'approval_signature_invalid'
  | 'approval_replayed';

/** Outcome of verifying a signed approval against expected execution state. */
export type ApprovalVerificationResult =
  | { readonly ok: true; readonly binding: CommandApprovalBinding }
  | { readonly ok: false; readonly code: ApprovalFailureCode; readonly message: string };

/** Replay-protection store tracking consumed single-use approval nonces. */
export interface CommandApprovalNonceStore {
  /** Return true when `nonce` has already been consumed and has not expired. */
  has(nonce: string, nowMs?: number): boolean;
  /**
   * Atomically record `nonce` until `expiresAtMs`.
   * Returns `false` if `nonce` was already consumed and unexpired, `true` otherwise.
   */
  consume(nonce: string, expiresAtMs: number, nowMs?: number): boolean;
}

/** Bounded in-memory single-use nonce store shared across all MCP tools in one server instance. */
export class MemoryApprovalNonceStore implements CommandApprovalNonceStore {
  readonly #consumed = new Map<string, number>();
  readonly #maxEntries: number;

  /** Create a bounded nonce store with an optional entry ceiling (default 10,000). */
  constructor(maxEntries = 10_000) {
    this.#maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  #evictExpired(nowMs: number): void {
    for (const [key, expiresAtMs] of this.#consumed) {
      if (expiresAtMs <= nowMs) {
        this.#consumed.delete(key);
      }
    }
  }

  has(nonce: string, nowMs: number = Date.now()): boolean {
    const expiresAtMs = this.#consumed.get(nonce);
    if (expiresAtMs === undefined) return false;
    if (expiresAtMs <= nowMs) {
      this.#consumed.delete(nonce);
      return false;
    }
    return true;
  }

  consume(nonce: string, expiresAtMs: number, nowMs: number = Date.now()): boolean {
    this.#evictExpired(nowMs);
    const existing = this.#consumed.get(nonce);
    if (existing !== undefined && existing > nowMs) {
      return false;
    }
    if (this.#consumed.size >= this.#maxEntries) {
      const oldest = this.#consumed.keys().next().value;
      if (oldest !== undefined) {
        this.#consumed.delete(oldest);
      }
    }
    this.#consumed.set(nonce, expiresAtMs);
    return true;
  }
}

/** Input required to verify a signed approval against server-derived expectations. */
export interface VerifyCommandApprovalInput {
  /** Submitted signed approval payload. */
  readonly approval: SignedCommandApproval;
  /** Out-of-band HMAC signing secret configured on the server. */
  readonly secret: string | undefined;
  /** Server-derived expected execution envelope. */
  readonly expected: {
    readonly physicalTarget: string;
    readonly environment: string;
    readonly command: string;
    readonly argsDigest: string;
    readonly artifactKind: CommandApprovalArtifactKind;
    readonly artifactHash: string;
  };
  /** Optional principal allowlist; when non-empty, `binding.principal` must appear here. */
  readonly allowedPrincipals?: readonly string[];
  /** Optional single-use nonce store for replay rejection. */
  readonly nonceStore?: CommandApprovalNonceStore;
  /** Optional current epoch time in milliseconds for deterministic tests. */
  readonly nowMs?: number;
}

const PRINCIPAL_PATTERN = /^[a-zA-Z0-9._:@/-]{1,128}$/;
const NONCE_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;
const HEX64_PATTERN = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(hex: string): Uint8Array | undefined {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex)) return undefined;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function lengthPrefixed(value: string): string {
  const bytes = encoder.encode(value);
  return `${bytes.length}:${value}`;
}

/** Compute lowercase SHA-256 hex digest of a string or byte slice via Web Crypto. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const rawBytes = typeof input === 'string' ? encoder.encode(input) : input;
  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return toHex(new Uint8Array(digest));
}

/** Compute a collision-free SHA-256 hex digest over an ordered argument list. */
export async function computeCanonicalArgsDigest(args: readonly string[]): Promise<string> {
  const lines = [`v1`, String(args.length), ...args.map((arg) => lengthPrefixed(arg))];
  return await sha256Hex(lines.join('\n'));
}

/** Build the deterministic canonical signing payload for one approval binding. */
export function canonicalizeApprovalBinding(binding: CommandApprovalBinding): string {
  return [
    'netscript-mcp-command-approval-v1',
    lengthPrefixed(binding.principal),
    lengthPrefixed(binding.physicalTarget),
    lengthPrefixed(binding.environment),
    lengthPrefixed(binding.command),
    lengthPrefixed(binding.argsDigest),
    lengthPrefixed(binding.artifactKind),
    lengthPrefixed(binding.artifactHash),
    lengthPrefixed(binding.expiresAt),
    lengthPrefixed(binding.nonce),
  ].join('\n');
}

async function hmacSha256(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return new Uint8Array(sig);
}

/** Sign one command approval binding with HMAC-SHA256 using an out-of-band secret. */
export async function signCommandApproval(
  binding: CommandApprovalBinding,
  secret: string,
): Promise<SignedCommandApproval> {
  if (secret.trim().length === 0) {
    throw new Error('Approval signing secret must be a non-empty string.');
  }
  const sigBytes = await hmacSha256(secret, canonicalizeApprovalBinding(binding));
  return Object.freeze({
    version: 1,
    binding: Object.freeze({ ...binding }),
    signature: toHex(sigBytes),
  });
}

function validateBindingFormat(approval: SignedCommandApproval): string | undefined {
  if (approval.version !== 1) return 'Unsupported approval version.';
  if (!HEX64_PATTERN.test(approval.signature)) {
    return 'Approval signature must be a 64-character lowercase hex digest.';
  }
  const { binding } = approval;
  if (!PRINCIPAL_PATTERN.test(binding.principal)) {
    return 'Approval principal must match ^[a-zA-Z0-9._:@/-]{1,128}$.';
  }
  if (binding.physicalTarget.trim().length === 0) {
    return 'Approval physicalTarget must be non-empty.';
  }
  if (binding.environment.trim().length === 0) {
    return 'Approval environment must be non-empty.';
  }
  if (binding.command.trim().length === 0) {
    return 'Approval command must be non-empty.';
  }
  if (!HEX64_PATTERN.test(binding.argsDigest)) {
    return 'Approval argsDigest must be a 64-character lowercase SHA-256 hex digest.';
  }
  if (
    binding.artifactKind !== 'planHash' &&
    binding.artifactKind !== 'stagedDiffHash' &&
    binding.artifactKind !== 'commandArgsHash'
  ) {
    return 'Approval artifactKind is unsupported.';
  }
  if (!HEX64_PATTERN.test(binding.artifactHash)) {
    return 'Approval artifactHash must be a 64-character lowercase SHA-256 hex digest.';
  }
  if (!NONCE_PATTERN.test(binding.nonce)) {
    return 'Approval nonce must match ^[a-zA-Z0-9_-]{8,128}$.';
  }
  const expiresAtMs = Date.parse(binding.expiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return 'Approval expiresAt must be a valid ISO-8601 timestamp.';
  }
  return undefined;
}

/** Verify a signed approval against secret, principal allowlist, expiry, binding, signature, and replay store. */
export async function verifyCommandApproval(
  input: VerifyCommandApprovalInput,
): Promise<ApprovalVerificationResult> {
  if (!input.secret || input.secret.trim().length === 0) {
    return {
      ok: false,
      code: 'approval_secret_unconfigured',
      message:
        'Approval signing secret is not configured; confirm-tier database operations fail closed.',
    };
  }

  const formatError = validateBindingFormat(input.approval);
  if (formatError) {
    return { ok: false, code: 'approval_invalid_format', message: formatError };
  }

  const { binding } = input.approval;
  if (
    input.allowedPrincipals &&
    input.allowedPrincipals.length > 0 &&
    !input.allowedPrincipals.includes(binding.principal)
  ) {
    return {
      ok: false,
      code: 'approval_principal_denied',
      message: `Principal "${binding.principal}" is not authorized to approve database operations.`,
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  const expiresAtMs = Date.parse(binding.expiresAt);
  if (expiresAtMs <= nowMs) {
    return {
      ok: false,
      code: 'approval_expired',
      message: `Approval expired at ${binding.expiresAt}.`,
    };
  }

  const comparisons: ReadonlyArray<readonly [string, string, string]> = [
    ['physicalTarget', binding.physicalTarget, input.expected.physicalTarget],
    ['environment', binding.environment, input.expected.environment],
    ['command', binding.command, input.expected.command],
    ['argsDigest', binding.argsDigest, input.expected.argsDigest],
    ['artifactKind', binding.artifactKind, input.expected.artifactKind],
    ['artifactHash', binding.artifactHash, input.expected.artifactHash],
  ];
  for (const [field, actual, expected] of comparisons) {
    if (actual !== expected) {
      return {
        ok: false,
        code: 'approval_binding_mismatch',
        message: `Approval ${field} does not match the server-derived execution envelope.`,
      };
    }
  }

  const providedSig = fromHex(input.approval.signature);
  if (!providedSig) {
    return {
      ok: false,
      code: 'approval_signature_invalid',
      message: 'Approval signature encoding is invalid.',
    };
  }
  const expectedSig = await hmacSha256(input.secret, canonicalizeApprovalBinding(binding));
  if (!constantTimeEqual(providedSig, expectedSig)) {
    return {
      ok: false,
      code: 'approval_signature_invalid',
      message: 'Approval HMAC-SHA256 signature verification failed.',
    };
  }

  if (input.nonceStore && !input.nonceStore.consume(binding.nonce, expiresAtMs, nowMs)) {
    return {
      ok: false,
      code: 'approval_replayed',
      message: 'Approval nonce has already been used; mint a fresh approval.',
    };
  }

  return { ok: true, binding };
}
