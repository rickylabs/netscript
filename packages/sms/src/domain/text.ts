/**
 * SMS text, E.164, alphanumeric sender ID, 3GPP TS 23.038 GSM-7/UCS-2 segment packing,
 * WebOTP formatting, keyed HMAC-SHA-256 phone digests, and pre-handoff validation
 * (`@netscript/sms/text`, RFC 0021 §4.2, §4.4).
 *
 * @module
 */

import {
  DEFAULT_MAX_SMS_SEGMENTS,
  type SmsCategory,
  type SmsMessage,
  type SmsSegmentAnalysis,
  type SmsSuppressionCheck,
  type SmsTransportOutcome,
} from './types.ts';

const E164_RE = /^\+[1-9]\d{6,14}$/;
const ALPHANUMERIC_SENDER_RE = /^(?=.*[A-Za-z])[A-Za-z0-9]{1,11}$/;
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7E]{1,255}$/;
const ORIGIN_HOST_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/;

/**
 * 3GPP TS 23.038 §6.2.1 GSM 7-bit default alphabet basic character set (1 septet each).
 */
const GSM7_BASIC_CHARS: ReadonlySet<string> = new Set([
  '@',
  '£',
  '$',
  '¥',
  'è',
  'é',
  'ù',
  'ì',
  'ò',
  'Ç',
  '\n',
  'Ø',
  'ø',
  '\r',
  'Å',
  'å',
  'Δ',
  '_',
  'Φ',
  'Γ',
  'Λ',
  'Ω',
  'Π',
  'Ψ',
  'Σ',
  'Θ',
  'Ξ',
  'Æ',
  'æ',
  'ß',
  'É',
  ' ',
  '!',
  '"',
  '#',
  '¤',
  '%',
  '&',
  "'",
  '(',
  ')',
  '*',
  '+',
  ',',
  '-',
  '.',
  '/',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  ':',
  ';',
  '<',
  '=',
  '>',
  '?',
  '¡',
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
  'Ä',
  'Ö',
  'Ñ',
  'Ü',
  '§',
  '¿',
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'g',
  'h',
  'i',
  'j',
  'k',
  'l',
  'm',
  'n',
  'o',
  'p',
  'q',
  'r',
  's',
  't',
  'u',
  'v',
  'w',
  'x',
  'y',
  'z',
  'ä',
  'ö',
  'ñ',
  'ü',
  'à',
]);

/**
 * 3GPP TS 23.038 §6.2.1.1 GSM 7-bit extension table (2 septets each: ESC `0x1B` + char).
 */
const GSM7_EXT_CHARS: ReadonlySet<string> = new Set([
  '\f',
  '^',
  '{',
  '}',
  '\\',
  '[',
  '~',
  ']',
  '|',
  '€',
]);

/** Validate strict E.164 phone number (`+<country><subscriber>`, 7–15 digits total). */
export function validateE164PhoneNumber(raw: string): boolean {
  return E164_RE.test(raw.trim());
}

/** Normalize and validate an E.164 phone number; returns `undefined` when invalid. */
export function normalizeE164PhoneNumber(raw: string): string | undefined {
  const trimmed = raw.trim();
  return E164_RE.test(trimmed) ? trimmed : undefined;
}

/** Validate an alphanumeric SMS sender ID (`1..11` ASCII alphanumerics with at least one letter). */
export function validateAlphanumericSenderId(raw: string): boolean {
  return ALPHANUMERIC_SENDER_RE.test(raw.trim());
}

/** Validate an SMS sender (`from`), accepting either a strict E.164 number or alphanumeric sender ID. */
export function validateSmsSender(raw: string): boolean {
  const trimmed = raw.trim();
  return E164_RE.test(trimmed) || ALPHANUMERIC_SENDER_RE.test(trimmed);
}

/** Options controlling {@linkcode normalizeToGsm7}. */
export interface NormalizeToGsm7Options {
  /** How to map lowercase `ç` (not in GSM-7 basic table; default `'c'`). */
  readonly lowercaseCedillaPolicy?: 'c' | 'C_cedilla';
}

const GSM7_NORMALIZATION_MAP: Readonly<Record<string, string>> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': "'",
  '\u201B': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u201F': '"',
  '\u00AB': '"',
  '\u00BB': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2015': '-',
  '\u2212': '-',
  '\u00A0': ' ',
  '\u202F': ' ',
  '\u2007': ' ',
  '\u2009': ' ',
  '\u2026': '...',
  '\u0153': 'oe',
  '\u0152': 'OE',
  '\u2022': '-',
};

/**
 * Deterministically normalize common typographic punctuation (smart quotes, dashes, NBSP,
 * ellipsis, ligatures, lowercase `ç`) into clean GSM-7 characters before sending.
 */
export function normalizeToGsm7(
  text: string,
  options: NormalizeToGsm7Options = {},
): string {
  const cedillaReplacement = options.lowercaseCedillaPolicy === 'C_cedilla' ? 'Ç' : 'c';
  let out = '';
  for (const ch of text) {
    if (ch === 'ç') {
      out += cedillaReplacement;
      continue;
    }
    const mapped = GSM7_NORMALIZATION_MAP[ch];
    out += mapped !== undefined ? mapped : ch;
  }
  return out;
}

/**
 * Compute exact 3GPP TS 23.038 GSM-7 vs UCS-2 encoding and segment counts (RFC 0021 §4.4).
 *
 * - **GSM-7:** `<= 160` total septets → `1` segment. When `> 160`, packs multipart segments of
 *   `<= 153` septets WITHOUT splitting a 2-septet extension character (`^ { } \ [ ~ ] | €`) across
 *   a segment boundary.
 * - **UCS-2:** `<= 70` total UTF-16 code units → `1` segment. When `> 70`, packs multipart segments
 *   of `<= 67` units WITHOUT splitting a 2-unit UTF-16 surrogate pair across a segment boundary.
 */
export function analyzeSmsSegments(text: string): SmsSegmentAnalysis {
  if (text.length === 0) {
    return { encoding: 'gsm7', units: 0, segments: 0 };
  }

  const nonGsm7: string[] = [];
  const gsmCharSeptets: number[] = [];
  let totalSeptets = 0;

  for (const ch of text) {
    if (GSM7_BASIC_CHARS.has(ch)) {
      gsmCharSeptets.push(1);
      totalSeptets += 1;
    } else if (GSM7_EXT_CHARS.has(ch)) {
      gsmCharSeptets.push(2);
      totalSeptets += 2;
    } else {
      if (!nonGsm7.includes(ch)) nonGsm7.push(ch);
    }
  }

  if (nonGsm7.length === 0) {
    if (totalSeptets <= 160) {
      return { encoding: 'gsm7', units: totalSeptets, segments: 1 };
    }
    let segments = 1;
    let current = 0;
    for (const septets of gsmCharSeptets) {
      if (current + septets > 153) {
        segments += 1;
        current = septets;
      } else {
        current += septets;
      }
    }
    return { encoding: 'gsm7', units: totalSeptets, segments };
  }

  // UCS-2 packing over UTF-16 code units without splitting surrogate pairs
  const totalUnits = text.length;
  if (totalUnits <= 70) {
    return { encoding: 'ucs2', units: totalUnits, segments: 1, nonGsm7Chars: nonGsm7 };
  }
  let segments = 1;
  let current = 0;
  for (const ch of text) {
    const unitWidth = ch.length; // 1 for BMP, 2 for astral surrogate pair
    if (current + unitWidth > 67) {
      segments += 1;
      current = unitWidth;
    } else {
      current += unitWidth;
    }
  }
  return { encoding: 'ucs2', units: totalUnits, segments, nonGsm7Chars: nonGsm7 };
}

/** Input constructing a domain-bound WebOTP / Apple AutoFill SMS body. */
export interface FormatWebOtpSmsInput {
  readonly messagePrefix: string;
  /** Lowercase RFC 3986 host (e.g. `'app.acme.example'`). */
  readonly originHost: string;
  /** OTP code (`4..8` ASCII digits by default, or `4..12` alphanumerics when `allowAlphanumericCode: true`). */
  readonly code: string;
  readonly allowAlphanumericCode?: boolean;
}

/**
 * Format an origin-bound WebOTP / iOS AutoFill SMS body whose final line is strictly
 * `@<originHost> #<code>` with zero trailing whitespace or punctuation (RFC 0021 §4.4).
 */
export function formatWebOtpSms(input: FormatWebOtpSmsInput): string {
  const host = input.originHost.trim();
  if (!ORIGIN_HOST_RE.test(host)) {
    throw new RangeError(
      `Invalid WebOTP originHost "${input.originHost}": expected a lowercase hostname.`,
    );
  }
  const code = input.code.trim();
  const codeRe = input.allowAlphanumericCode ? /^[A-Za-z0-9]{4,12}$/ : /^\d{4,8}$/;
  if (!codeRe.test(code)) {
    throw new RangeError(
      input.allowAlphanumericCode
        ? 'Invalid WebOTP code: expected 4..12 ASCII alphanumeric characters.'
        : 'Invalid WebOTP code: expected 4..8 ASCII digits.',
    );
  }
  const prefix = input.messagePrefix.trim();
  const finalLine = `@${host} #${code}`;
  return prefix.length > 0 ? `${prefix}\n\n${finalLine}` : finalLine;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time byte comparison for signature and digest verification. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/**
 * Compute the canonical keyed HMAC-SHA-256 hex digest of a normalized E.164 phone number
 * (RFC 0021 §4.2). Requires a non-empty host-owned pepper (minimum 16 bytes recommended, 32+ in prod).
 */
export async function digestPhoneNumber(
  e164Phone: string,
  pepper: Uint8Array | string,
): Promise<string> {
  const normalized = normalizeE164PhoneNumber(e164Phone);
  if (!normalized) {
    throw new RangeError('digestPhoneNumber requires a valid E.164 phone number.');
  }
  const keyBytes = typeof pepper === 'string' ? new TextEncoder().encode(pepper) : pepper;
  if (keyBytes.byteLength === 0) {
    throw new RangeError('digestPhoneNumber requires a non-empty HMAC pepper.');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(keyBytes).buffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(normalized));
  return bytesToHex(new Uint8Array(sig));
}

/** Derive a non-secret `routeIdentity` combining provider, host/region, and a truncated hash of account label. */
export async function deriveRouteIdentity(
  provider: string,
  regionOrHost: string,
  accountLabel: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${provider}|${regionOrHost}|${accountLabel}`),
  );
  const shortHash = bytesToHex(new Uint8Array(digest)).slice(0, 12);
  return `${provider}:${regionOrHost}:${shortHash}`;
}

/** Validated, normalized SMS envelope ready for provider wire encoding. */
export interface ValidatedSmsEnvelope {
  readonly idempotencyKey: string;
  readonly from: string;
  readonly to: string;
  readonly text: string;
  readonly category: SmsCategory;
  readonly analysis: SmsSegmentAnalysis;
}

/** Pre-handoff validation options applied uniformly across all SMS adapters. */
export interface SmsPreHandoffOptions {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly now: Temporal.Instant;
  readonly defaultFrom?: string;
  readonly defaultCategory?: SmsCategory;
  readonly defaultMaxSegments?: number;
  readonly defaultAllowUcs2?: boolean;
  readonly suppressionCheck?: SmsSuppressionCheck;
  readonly signal?: AbortSignal;
}

/** Validate an {@linkcode SmsMessage} completely BEFORE network handoff (RFC 0021 §4.2, §4.4). */
export async function validateSmsMessagePreHandoff(
  message: SmsMessage,
  options: SmsPreHandoffOptions,
): Promise<
  | { readonly ok: true; readonly envelope: ValidatedSmsEnvelope }
  | { readonly ok: false; readonly outcome: SmsTransportOutcome }
> {
  const { provider, routeIdentity, now } = options;

  if (!IDEMPOTENCY_KEY_RE.test(message.idempotencyKey)) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'policy_rejected',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }

  if (message.expiresAt && Temporal.Instant.compare(now, message.expiresAt) >= 0) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'expired_before_handoff',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }

  const to = normalizeE164PhoneNumber(message.to);
  if (!to) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'invalid_recipient',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }

  const rawFrom = (message.from ?? options.defaultFrom ?? '').trim();
  if (rawFrom.length === 0) {
    return {
      ok: false,
      outcome: {
        status: 'invalid_config',
        provider,
        routeIdentity,
        reasonCode: 'misconfigured_sender',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }
  if (!validateSmsSender(rawFrom)) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'invalid_sender_id',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }

  if (message.text.trim().length === 0) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'policy_rejected',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
      },
    };
  }

  const analysis = analyzeSmsSegments(message.text);
  const allowUcs2 = message.allowUcs2 ?? options.defaultAllowUcs2 ?? true;
  if (analysis.encoding === 'ucs2' && !allowUcs2) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'encoding_rejected',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
        segmentCount: analysis.segments,
      },
    };
  }

  const maxSegments = Math.max(
    1,
    message.maxSegments ?? options.defaultMaxSegments ?? DEFAULT_MAX_SMS_SEGMENTS,
  );
  if (analysis.segments > maxSegments) {
    return {
      ok: false,
      outcome: {
        status: 'failed',
        provider,
        routeIdentity,
        reasonCode: 'segment_limit_exceeded',
        preHandoff: true,
        rejectedBy: 'local',
        retryable: false,
        segmentCount: analysis.segments,
        maxSegments,
      },
    };
  }

  if (options.suppressionCheck) {
    const scope = message.suppressionScope ?? 'transactional';
    const suppressed = await options.suppressionCheck({
      tenantKey: message.tenantKey,
      phoneE164: to,
      scope,
      signal: options.signal,
    });
    if (suppressed) {
      return {
        ok: false,
        outcome: {
          status: 'failed',
          provider,
          routeIdentity,
          reasonCode: 'suppressed_recipient',
          preHandoff: true,
          rejectedBy: 'local',
          retryable: false,
        },
      };
    }
  }

  return {
    ok: true,
    envelope: {
      idempotencyKey: message.idempotencyKey,
      from: rawFrom,
      to,
      text: message.text,
      category: message.category ?? options.defaultCategory ?? 'transactional',
      analysis,
    },
  };
}
