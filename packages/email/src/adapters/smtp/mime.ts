/**
 * RFC 5322 / RFC 2045 / RFC 2047 MIME builder with SMTP smuggling prevention for
 * `@netscript/email/smtp` (RFC 0021 §4.3).
 *
 * Guarantees:
 * - Bare `\r` / `\n` normalized to `\r\n` BEFORE quoted-printable encoding and dot-stuffing.
 * - `text/plain` and `text/html` encoded with `quoted-printable` (`<= 76` octets/line).
 * - Attachments encoded with `base64` (`76` chars/line, CRLF-wrapped).
 * - Non-ASCII Subject and display names encoded via RFC 2047 UTF-8 Base64 (`=?UTF-8?B?...?=`).
 * - Long structured headers folded cleanly (`<= 78` chars/line per RFC 5322 §2.2.3).
 * - `bcc` addresses are NEVER emitted into RFC 5322 `DATA` headers.
 * - Deterministic `Message-ID` derived from `idempotencyKey` when not caller-supplied.
 *
 * @module
 */

import { uint8ArrayToBase64 } from '../../domain/http.ts';
import type { EmailAddress, EmailAttachment } from '../../domain/types.ts';
import { sha256Hex, type ValidatedEmailEnvelope } from '../../domain/validation.ts';

const RFC5322_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const RFC5322_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Normalize `\r\n`, bare `\r`, and bare `\n` strictly into `\r\n` (prevents SMTP smuggling). */
export function canonicalizeCrlf(input: string): string {
  return input.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
}

/** Encode UTF-8 text into RFC 2045 quoted-printable with strict `<= 76` octet lines. */
export function encodeQuotedPrintable(input: string): string {
  const canonical = canonicalizeCrlf(input);
  const bytes = new TextEncoder().encode(canonical);
  const lines: string[] = [];
  let line = '';

  const flushSoftBreak = () => {
    lines.push(`${line}=`);
    line = '';
  };

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    // Preserve CRLF hard line breaks cleanly (encoding trailing space/tab before CRLF)
    if (b === 0x0d && bytes[i + 1] === 0x0a) {
      if (line.endsWith(' ')) {
        line = `${line.slice(0, -1)}=20`;
      } else if (line.endsWith('\t')) {
        line = `${line.slice(0, -1)}=09`;
      }
      lines.push(line);
      line = '';
      i += 1;
      continue;
    }

    let token: string;
    const isPrintableSafe = (b >= 33 && b <= 60) || (b >= 62 && b <= 126) || b === 32 || b === 9;
    // Escape leading '.' on a line as '=2E' for extra defense against SMTP smuggling
    if (line.length === 0 && b === 0x2e) {
      token = '=2E';
    } else if (isPrintableSafe) {
      token = String.fromCharCode(b);
    } else {
      token = `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
    }

    if (line.length + token.length > 75) {
      flushSoftBreak();
    }
    line += token;
  }

  if (line.length > 0) {
    if (line.endsWith(' ')) {
      line = `${line.slice(0, -1)}=20`;
    } else if (line.endsWith('\t')) {
      line = `${line.slice(0, -1)}=09`;
    }
    lines.push(line);
  }
  return lines.join('\r\n');
}

/** Wrap base64 output at 76 characters per CRLF line (RFC 2045 §6.8). */
export function wrapBase64Lines(base64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += 76) {
    lines.push(base64.slice(i, i + 76));
  }
  return lines.join('\r\n');
}

/** Encode a header value with RFC 2047 UTF-8 Base64 encoded-words when non-ASCII is present. */
export function encodeRfc2047Word(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) {
    return value;
  }
  const bytes = new TextEncoder().encode(value);
  // Chunk raw UTF-8 bytes so each encoded-word stays strictly <= 75 chars (max 42 bytes -> 56 b64 + 12 framing = 68 chars)
  const words: string[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    let end = Math.min(offset + 42, bytes.length);
    // Avoid splitting inside a multi-byte UTF-8 continuation byte (10xxxxxx)
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) {
      end -= 1;
    }
    if (end <= offset) end = Math.min(offset + 42, bytes.length);
    const b64 = uint8ArrayToBase64(bytes.subarray(offset, end));
    words.push(`=?UTF-8?B?${b64}?=`);
    offset = end;
  }
  return words.join('\r\n ');
}

/** Format an RFC 5322 mailbox (`Display Name <addr@example>` or `<addr@example>`). */
export function formatRfc5322Mailbox(addr: EmailAddress): string {
  if (!addr.name || addr.name.trim().length === 0) {
    return `<${addr.email}>`;
  }
  const trimmed = addr.name.trim();
  if (/^[\x20-\x7e]*$/.test(trimmed)) {
    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}" <${addr.email}>`;
  }
  return `${encodeRfc2047Word(trimmed)} <${addr.email}>`;
}

/** Fold a long structured header line cleanly at `<= 78` chars per RFC 5322 §2.2.3. */
export function foldHeader(name: string, value: string): string {
  if (value.includes('\r\n')) {
    return `${name}: ${value}`;
  }
  const full = `${name}: ${value}`;
  if (full.length <= 78) return full;

  const tokens = value.split(/(,\s+|\s+)/);
  const lines: string[] = [];
  let current = `${name}: `;
  for (const token of tokens) {
    if (token.length === 0) continue;
    if (current.length + token.length > 78 && current.length > name.length + 2) {
      lines.push(current.trimEnd());
      current = ` ${token.trimStart()}`;
    } else {
      current += token;
    }
  }
  if (current.trim().length > 0) lines.push(current.trimEnd());
  return lines.join('\r\n');
}

/** Format an injected `Temporal.Instant` as an RFC 5322 UTC Date header (`zero ambient Date`). */
export function formatRfc5322Date(instant: Temporal.Instant): string {
  const zdt = instant.toZonedDateTimeISO('UTC');
  const dow = RFC5322_DAYS[zdt.dayOfWeek % 7]!;
  const day = String(zdt.day).padStart(2, '0');
  const mon = RFC5322_MONTHS[zdt.month - 1]!;
  const yr = String(zdt.year);
  const hh = String(zdt.hour).padStart(2, '0');
  const mm = String(zdt.minute).padStart(2, '0');
  const ss = String(zdt.second).padStart(2, '0');
  return `${dow}, ${day} ${mon} ${yr} ${hh}:${mm}:${ss} +0000`;
}

/** Apply RFC 5321 §4.5.2 dot-stuffing to canonicalized CRLF wire data. */
export function dotStuffSmtpData(canonicalData: string): string {
  const lines = canonicalData.split('\r\n');
  return lines.map((line) => (line.startsWith('.') ? `.${line}` : line)).join('\r\n');
}

/** Rendered RFC 5322 MIME payload + deterministic Message-ID ready for SMTP `DATA`. */
export interface BuiltRfc5322MimeMessage {
  readonly messageId: string;
  /** Canonical CRLF RFC 5322 message (WITHOUT trailing `\r\n.\r\n` terminator). */
  readonly rawMessage: string;
  /** Dot-stuffed SMTP DATA body ready to be followed by `\r\n.\r\n`. */
  readonly dotStuffedData: string;
}

/**
 * Build a deterministic, RFC 5322 / MIME-compliant email message from a validated envelope.
 * Never includes `bcc` in headers.
 */
export async function buildRfc5322MimeMessage(params: {
  readonly envelope: ValidatedEmailEnvelope;
  readonly attachments?: readonly EmailAttachment[];
  readonly now: Temporal.Instant;
}): Promise<BuiltRfc5322MimeMessage> {
  const { envelope, attachments = [], now } = params;
  const fromDomain = envelope.from.email.slice(envelope.from.email.lastIndexOf('@') + 1);
  const keyHash = await sha256Hex(envelope.idempotencyKey);

  const callerMsgIdKey = Object.keys(envelope.headers).find(
    (k) => k.toLowerCase() === 'message-id',
  );
  const messageId = callerMsgIdKey
    ? envelope.headers[callerMsgIdKey]!
    : `<${keyHash.slice(0, 32)}@${fromDomain}>`;

  const headers: string[] = [
    foldHeader('Date', formatRfc5322Date(now)),
    foldHeader('Message-ID', messageId),
    foldHeader('From', formatRfc5322Mailbox(envelope.from)),
    foldHeader('To', envelope.to.map(formatRfc5322Mailbox).join(', ')),
  ];
  if (envelope.cc.length > 0) {
    headers.push(foldHeader('Cc', envelope.cc.map(formatRfc5322Mailbox).join(', ')));
  }
  // INVARIANT: envelope.bcc is strictly envelope-only (RCPT TO) and NEVER added to headers!
  if (envelope.replyTo) {
    headers.push(foldHeader('Reply-To', formatRfc5322Mailbox(envelope.replyTo)));
  }
  headers.push(foldHeader('Subject', encodeRfc2047Word(envelope.subject)));
  headers.push('MIME-Version: 1.0');

  for (const [k, v] of Object.entries(envelope.headers)) {
    if (k.toLowerCase() === 'message-id') continue;
    headers.push(foldHeader(k, v));
  }

  const altBoundary = `ns-alt-${keyHash.slice(0, 24)}`;
  const mixedBoundary = `ns-mix-${keyHash.slice(24, 48)}`;

  const renderTextPart = (): string =>
    [
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      encodeQuotedPrintable(envelope.text),
    ].join('\r\n');

  const renderAlternativeBody = (): { readonly contentType: string; readonly body: string } => {
    if (envelope.html === undefined) {
      return {
        contentType: 'text/plain; charset=utf-8',
        body: encodeQuotedPrintable(envelope.text),
      };
    }
    const htmlPart = [
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      encodeQuotedPrintable(envelope.html),
    ].join('\r\n');
    return {
      contentType: `multipart/alternative; boundary="${altBoundary}"`,
      body: [
        `--${altBoundary}`,
        renderTextPart(),
        `--${altBoundary}`,
        htmlPart,
        `--${altBoundary}--`,
      ].join('\r\n'),
    };
  };

  let rawBody: string;
  if (attachments.length === 0) {
    const inner = renderAlternativeBody();
    headers.push(`Content-Type: ${inner.contentType}`);
    if (envelope.html === undefined) {
      headers.push('Content-Transfer-Encoding: quoted-printable');
    }
    rawBody = inner.body;
  } else {
    headers.push(`Content-Type: multipart/mixed; boundary="${mixedBoundary}"`);
    const inner = renderAlternativeBody();
    const parts: string[] = [
      [
        `--${mixedBoundary}`,
        `Content-Type: ${inner.contentType}`,
        ...(envelope.html === undefined ? ['Content-Transfer-Encoding: quoted-printable'] : []),
        '',
        inner.body,
      ].join('\r\n'),
    ];
    for (const att of attachments) {
      const safeName = att.filename.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const disposition = att.disposition ?? 'attachment';
      parts.push(
        [
          `--${mixedBoundary}`,
          `Content-Type: ${att.contentType}; name="${safeName}"`,
          `Content-Disposition: ${disposition}; filename="${safeName}"`,
          ...(att.contentId ? [`Content-ID: <${att.contentId.replace(/^<|>$/g, '')}>`] : []),
          'Content-Transfer-Encoding: base64',
          '',
          wrapBase64Lines(uint8ArrayToBase64(att.content)),
        ].join('\r\n'),
      );
    }
    parts.push(`--${mixedBoundary}--`);
    rawBody = parts.join('\r\n');
  }

  const rawMessage = `${headers.join('\r\n')}\r\n\r\n${rawBody}`;
  return {
    messageId,
    rawMessage,
    dotStuffedData: dotStuffSmtpData(rawMessage),
  };
}
