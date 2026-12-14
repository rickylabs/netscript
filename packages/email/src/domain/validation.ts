/**
 * Email address, header, locale, domain, attachment, and keyed HMAC-SHA-256 PII digest
 * validators for `@netscript/email/validation` (RFC 0021 §4.2–§4.3).
 *
 * @module
 */

import {
  DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES,
  type EmailAddress,
  type EmailMessage,
  type EmailSuppressionCheck,
  type EmailTransportOutcome,
} from './types.ts';

/** Result of validating an email address or custom headers. */
export type EmailValidationResult<T = string> =
  | { readonly valid: true; readonly value: T }
  | {
    readonly valid: false;
    readonly reasonCode:
      | 'invalid_recipient'
      | 'header_injection'
      | 'from_domain_unverified'
      | 'attachment_too_large'
      | 'policy_rejected';
    readonly message: string;
  };

const FORBIDDEN_HEADER_CHARS_RE = /[\r\n\0]/;
const RFC5322_FTEXT_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,255}$/;
const BCP47_SIMPLE_RE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
// Strictly printable ASCII local-part (Phase 1; SMTPUTF8 deferred) + ASCII/punycode domain labels
const ASCII_LOCAL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/;
const ASCII_DOMAIN_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** Case-insensitive forbidden override headers that callers may not set via `message.headers`. */
const FORBIDDEN_CUSTOM_HEADERS = new Set<string>([
  'from',
  'sender',
  'to',
  'cc',
  'bcc',
  'subject',
  'date',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
  'return-path',
  'received',
  'dkim-signature',
  'reply-to',
]);

/** Canonicalize a validated ASCII/punycode email address (`trim().toLowerCase()`). */
export function normalizeEmailAddress(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Validate an email address against Phase 1 ASCII/punycode syntax and RFC 2606 `.invalid` rules. */
export function validateEmailAddress(raw: string): EmailValidationResult<string> {
  if (typeof raw !== 'string') {
    return { valid: false, reasonCode: 'invalid_recipient', message: 'Email must be a string.' };
  }
  if (FORBIDDEN_HEADER_CHARS_RE.test(raw)) {
    return {
      valid: false,
      reasonCode: 'header_injection',
      message: 'Email contains forbidden control characters.',
    };
  }
  const normalized = normalizeEmailAddress(raw);
  if (normalized.length === 0 || normalized.length > 254) {
    return { valid: false, reasonCode: 'invalid_recipient', message: 'Email length out of range.' };
  }
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return { valid: false, reasonCode: 'invalid_recipient', message: 'Email syntax invalid.' };
  }
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  if (
    !ASCII_LOCAL_RE.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..')
  ) {
    return { valid: false, reasonCode: 'invalid_recipient', message: 'Local-part syntax invalid.' };
  }
  if (domain.length === 0 || domain.length > 253 || domain.endsWith('.')) {
    return { valid: false, reasonCode: 'invalid_recipient', message: 'Domain syntax invalid.' };
  }
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => ASCII_DOMAIN_LABEL_RE.test(l))) {
    return { valid: false, reasonCode: 'invalid_recipient', message: 'Domain labels invalid.' };
  }
  // RFC 2606 reserved .invalid TLD is unconditionally refused pre-handoff
  if (labels[labels.length - 1] === 'invalid') {
    return {
      valid: false,
      reasonCode: 'invalid_recipient',
      message: 'RFC 2606 .invalid domain refused.',
    };
  }
  return { valid: true, value: normalized };
}

/**
 * Validate custom email headers against RFC 5322 `ftext` grammar, case-insensitive duplicates,
 * forbidden override headers, and CR/LF/NUL header injection.
 */
export function validateEmailHeaders(
  headers: Readonly<Record<string, string>>,
): EmailValidationResult<Readonly<Record<string, string>>> {
  const seenLower = new Set<string>();
  const clean: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    if (!RFC5322_FTEXT_RE.test(rawKey) || FORBIDDEN_HEADER_CHARS_RE.test(rawKey)) {
      return {
        valid: false,
        reasonCode: 'header_injection',
        message: 'Header name violates RFC 5322 ftext grammar.',
      };
    }
    const lower = rawKey.toLowerCase();
    if (FORBIDDEN_CUSTOM_HEADERS.has(lower)) {
      return {
        valid: false,
        reasonCode: 'header_injection',
        message: 'Forbidden override header.',
      };
    }
    if (seenLower.has(lower)) {
      return {
        valid: false,
        reasonCode: 'header_injection',
        message: 'Duplicate case-insensitive custom header.',
      };
    }
    seenLower.add(lower);
    if (typeof rawVal !== 'string' || FORBIDDEN_HEADER_CHARS_RE.test(rawVal)) {
      return {
        valid: false,
        reasonCode: 'header_injection',
        message: 'Header value contains forbidden CR/LF/NUL characters.',
      };
    }
    clean[rawKey] = rawVal;
  }
  return { valid: true, value: clean };
}

/** Produce a lowercase SHA-256 hex digest (for non-PII correlation/route hashes). */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

/** Produce a keyed HMAC-SHA-256 lowercase hex digest. */
export async function hmacSha256Hex(
  pepper: string | Uint8Array,
  input: string,
): Promise<string> {
  const keyBytes = typeof pepper === 'string' ? new TextEncoder().encode(pepper) : pepper;
  const keyBuffer = new Uint8Array(keyBytes).buffer;
  const key = await crypto.subtle.importKey(
    'raw',
    keyBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Produce a keyed HMAC-SHA-256 hex digest of a canonicalized email address (`normalizeEmailAddress`)
 * for suppression tables, webhook events, and redacted audit logs (RFC 0021 §4.2).
 */
export async function digestEmailAddress(
  email: string,
  pepper: string | Uint8Array,
): Promise<string> {
  const canonical = normalizeEmailAddress(email);
  return await hmacSha256Hex(pepper, `email:${canonical}`);
}

/** Constant-time byte comparison for HMAC signatures. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/** Derive a stable non-secret `routeIdentity` string (`provider:host:hash8`). */
export async function deriveRouteIdentity(
  provider: string,
  hostOrRegion: string,
  credentialId: string,
): Promise<string> {
  const hash = await sha256Hex(`${provider}|${hostOrRegion}|${credentialId}`);
  return `${provider}:${hostOrRegion}:${hash.slice(0, 12)}`;
}

/** Match an email domain against verified `from` domain rules (`example.com` or `*.example.com`). */
export function matchesVerifiedFromDomain(
  email: string,
  verifiedDomains: readonly string[],
): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const domain = email.slice(at + 1).toLowerCase();
  for (const rawRule of verifiedDomains) {
    const rule = rawRule.trim().toLowerCase().replace(/\.$/, '');
    if (rule.length === 0 || rule === '*' || rule === '*.*') continue;
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(2);
      if (suffix.length > 0 && !suffix.includes('*')) {
        if (domain.length > suffix.length + 1 && domain.endsWith(`.${suffix}`)) {
          return true;
        }
      }
    } else if (!rule.includes('*') && domain === rule) {
      return true;
    }
  }
  return false;
}

function validateMailbox(mailbox: EmailAddress): EmailValidationResult<EmailAddress> {
  if (mailbox.name !== undefined && FORBIDDEN_HEADER_CHARS_RE.test(mailbox.name)) {
    return {
      valid: false,
      reasonCode: 'header_injection',
      message: 'Display name contains forbidden CR/LF/NUL characters.',
    };
  }
  const emailCheck = validateEmailAddress(mailbox.email);
  if (!emailCheck.valid) return emailCheck;
  return {
    valid: true,
    value: {
      email: emailCheck.value,
      ...(mailbox.name !== undefined ? { name: mailbox.name } : {}),
    },
  };
}

/** Validated and normalized pre-handoff email envelope. */
export interface ValidatedEmailEnvelope {
  readonly idempotencyKey: string;
  readonly from: EmailAddress;
  readonly to: readonly EmailAddress[];
  readonly cc: readonly EmailAddress[];
  readonly bcc: readonly EmailAddress[];
  readonly replyTo?: EmailAddress;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly locale?: string;
}

/**
 * Run all mandatory RFC 0021 §4.3 pre-handoff validations (idempotencyKey, headers, mailboxes,
 * `verifiedFromDomains`, attachment size cap, `expiresAt`, `locale`, and optional suppression).
 */
export async function validateEmailMessagePreHandoff(
  message: EmailMessage,
  options: {
    readonly provider: string;
    readonly routeIdentity: string;
    readonly now: Temporal.Instant;
    readonly verifiedFromDomains?: readonly string[];
    readonly allowUnverifiedFromDomain?: boolean;
    readonly maxAttachmentBytes?: number;
    readonly suppressionCheck?: EmailSuppressionCheck;
    readonly signal?: AbortSignal;
  },
): Promise<
  | { readonly ok: true; readonly envelope: ValidatedEmailEnvelope }
  | { readonly ok: false; readonly outcome: EmailTransportOutcome }
> {
  const fail = (
    reasonCode:
      | 'invalid_recipient'
      | 'suppressed_recipient'
      | 'expired_before_handoff'
      | 'attachment_too_large'
      | 'header_injection'
      | 'from_domain_unverified'
      | 'policy_rejected',
    extra?: { readonly actualBytes?: number; readonly maxBytes?: number },
  ): { readonly ok: false; readonly outcome: EmailTransportOutcome } => ({
    ok: false,
    outcome: {
      status: 'failed',
      provider: options.provider,
      routeIdentity: options.routeIdentity,
      reasonCode,
      preHandoff: true,
      rejectedBy: 'local',
      retryable: false,
      ...(extra ?? {}),
    },
  });

  if (
    typeof message.idempotencyKey !== 'string' ||
    !IDEMPOTENCY_KEY_RE.test(message.idempotencyKey)
  ) {
    return fail('policy_rejected');
  }

  if (
    message.expiresAt !== undefined &&
    Temporal.Instant.compare(options.now, message.expiresAt) >= 0
  ) {
    return fail('expired_before_handoff');
  }

  if (typeof message.subject !== 'string' || FORBIDDEN_HEADER_CHARS_RE.test(message.subject)) {
    return fail('header_injection');
  }

  if (message.locale !== undefined) {
    if (
      typeof message.locale !== 'string' ||
      FORBIDDEN_HEADER_CHARS_RE.test(message.locale) ||
      !BCP47_SIMPLE_RE.test(message.locale)
    ) {
      return fail('header_injection');
    }
  }

  const fromRes = validateMailbox(message.from);
  if (!fromRes.valid) {
    return fail(
      fromRes.reasonCode === 'header_injection' ? 'header_injection' : 'invalid_recipient',
    );
  }

  if (!options.allowUnverifiedFromDomain) {
    const allowed = options.verifiedFromDomains ?? [];
    if (allowed.length === 0 || !matchesVerifiedFromDomain(fromRes.value.email, allowed)) {
      return fail('from_domain_unverified');
    }
  }

  if (!Array.isArray(message.to) || message.to.length === 0) {
    return fail('invalid_recipient');
  }

  const toList: EmailAddress[] = [];
  for (const addr of message.to) {
    const res = validateMailbox(addr);
    if (!res.valid) {
      return fail(res.reasonCode === 'header_injection' ? 'header_injection' : 'invalid_recipient');
    }
    toList.push(res.value);
  }

  const ccList: EmailAddress[] = [];
  for (const addr of message.cc ?? []) {
    const res = validateMailbox(addr);
    if (!res.valid) {
      return fail(res.reasonCode === 'header_injection' ? 'header_injection' : 'invalid_recipient');
    }
    ccList.push(res.value);
  }

  const bccList: EmailAddress[] = [];
  for (const addr of message.bcc ?? []) {
    const res = validateMailbox(addr);
    if (!res.valid) {
      return fail(res.reasonCode === 'header_injection' ? 'header_injection' : 'invalid_recipient');
    }
    bccList.push(res.value);
  }

  let replyTo: EmailAddress | undefined;
  if (message.replyTo !== undefined) {
    const res = validateMailbox(message.replyTo);
    if (!res.valid) {
      return fail(res.reasonCode === 'header_injection' ? 'header_injection' : 'invalid_recipient');
    }
    replyTo = res.value;
  }

  let cleanHeaders: Readonly<Record<string, string>> = {};
  if (message.headers !== undefined) {
    const hdrRes = validateEmailHeaders(message.headers);
    if (!hdrRes.valid) return fail('header_injection');
    cleanHeaders = hdrRes.value;
  }

  if (message.tags !== undefined) {
    for (const [k, v] of Object.entries(message.tags)) {
      if (FORBIDDEN_HEADER_CHARS_RE.test(k) || FORBIDDEN_HEADER_CHARS_RE.test(v)) {
        return fail('header_injection');
      }
    }
  }

  const maxAttachmentBytes = options.maxAttachmentBytes ?? DEFAULT_MAX_EMAIL_ATTACHMENT_BYTES;
  let totalAttachmentBytes = 0;
  for (const att of message.attachments ?? []) {
    if (
      FORBIDDEN_HEADER_CHARS_RE.test(att.filename) ||
      FORBIDDEN_HEADER_CHARS_RE.test(att.contentType) ||
      (att.contentId !== undefined && FORBIDDEN_HEADER_CHARS_RE.test(att.contentId))
    ) {
      return fail('header_injection');
    }
    totalAttachmentBytes += att.content.byteLength;
  }
  if (totalAttachmentBytes > maxAttachmentBytes) {
    return fail('attachment_too_large', {
      actualBytes: totalAttachmentBytes,
      maxBytes: maxAttachmentBytes,
    });
  }

  // Optional pre-handoff suppression check (ALWAYS skipped for sensitivity === 'auth_secret')
  if (options.suppressionCheck && message.sensitivity !== 'auth_secret') {
    const scope = message.suppressionScope ?? 'transactional';
    const allRecipients = [...toList, ...ccList, ...bccList];
    for (const r of allRecipients) {
      const suppressed = await options.suppressionCheck({
        ...(message.tenantKey !== undefined ? { tenantKey: message.tenantKey } : {}),
        email: r.email,
        scope,
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (suppressed) {
        return fail('suppressed_recipient');
      }
    }
  }

  // Apply automatic sensitivity: 'auth_secret' and Content-Language headers without mutating caller input
  const mergedHeaders: Record<string, string> = { ...cleanHeaders };
  const hasHeaderLower = (target: string) =>
    Object.keys(mergedHeaders).some((k) => k.toLowerCase() === target);
  if (message.locale !== undefined && !hasHeaderLower('content-language')) {
    mergedHeaders['Content-Language'] = message.locale;
  }
  if (message.sensitivity === 'auth_secret') {
    if (!hasHeaderLower('auto-submitted')) {
      mergedHeaders['Auto-Submitted'] = 'auto-generated';
    }
    if (!hasHeaderLower('x-auto-response-suppress')) {
      mergedHeaders['X-Auto-Response-Suppress'] = 'All';
    }
  }

  return {
    ok: true,
    envelope: {
      idempotencyKey: message.idempotencyKey,
      from: fromRes.value,
      to: toList,
      cc: ccList,
      bcc: bccList,
      ...(replyTo !== undefined ? { replyTo } : {}),
      subject: message.subject,
      text: message.text,
      ...(message.html !== undefined ? { html: message.html } : {}),
      headers: mergedHeaders,
      ...(message.locale !== undefined ? { locale: message.locale } : {}),
    },
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
