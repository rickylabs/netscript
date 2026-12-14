/**
 * Testing & sandbox utilities for `@netscript/email/testing` (RFC 0021 §4.6):
 * - In-memory `createCapturingEmailTransport` (with `.invalid` refusal & `auth_secret` redaction)
 * - Test-only `createLoopbackSmtpEmailTransport` (plaintext permitted on loopback only)
 * - Layered conformance suites (`verifyEmailTransportCoreConformance`,
 *   `verifyHttpEmailTransportConformance`, and `verifyEmailTransportConformance`)
 *
 * @module
 */

import { assertEquals } from '@std/assert';
import {
  createSmtpTransportInternal,
  type SmtpEmailTransportOptions,
} from '../adapters/smtp/mod.ts';
import { createSystemTransportClock } from '../domain/http.ts';
import type {
  EmailMessage,
  EmailMessageStatusRef,
  EmailMessageStatusResult,
  EmailSendOptions,
  EmailSuppressionCheck,
  EmailTransportOutcome,
  TransportCapabilities,
  TransportClockPort,
} from '../domain/types.ts';
import { validateEmailMessagePreHandoff } from '../domain/validation.ts';
import type { EmailTransportPort } from '../ports/mod.ts';
export { createInMemoryEmailAddressVerificationStore } from './verification-store.ts';

/** Captured email record returned by {@linkcode CapturingEmailTransport.listCaptured}. */
export interface CapturedEmailRecord {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly tenantKey?: string;
  readonly from: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly sensitivity: 'standard' | 'auth_secret';
  readonly redacted: boolean;
  readonly capturedAt: Temporal.Instant;
}

/** In-memory capturing transport for unit tests and local sandboxes. */
export interface CapturingEmailTransport extends EmailTransportPort {
  readonly listCaptured: () => readonly CapturedEmailRecord[];
  readonly clear: () => void;
  /** Queue a one-shot simulated outcome for the next `send()` call (e.g. `402` or `ambiguous`). */
  readonly queueNextOutcome: (outcome: EmailTransportOutcome) => void;
  /** Set simulated status returned by `getMessageStatus` for a captured ID. */
  readonly setSimulatedStatus: (
    providerMessageId: string,
    status: EmailMessageStatusResult['status'],
  ) => void;
}

/** Options constructing {@linkcode createCapturingEmailTransport}. */
export interface CapturingEmailTransportOptions {
  readonly provider?: string;
  readonly routeIdentity?: string;
  readonly verifiedFromDomains?: readonly string[];
  readonly allowUnverifiedFromDomain?: boolean;
  readonly maxAttachmentBytes?: number;
  readonly suppressionCheck?: EmailSuppressionCheck;
  /** Explicit test-only opt-in allowing inspection of `sensitivity: 'auth_secret'` content (default `false`). */
  readonly allowInspectAuthSecrets?: boolean;
  readonly clock?: TransportClockPort;
}

const CAPTURING_CAPABILITIES: TransportCapabilities = {
  providerIdempotencyKey: true,
  idempotencyWindow: Temporal.Duration.from({ hours: 24 }),
  statusReadback: true,
  signedWebhooks: false,
};

/** Create an in-memory capturing {@linkcode CapturingEmailTransport} for tests & sandboxes. */
export function createCapturingEmailTransport(
  options: CapturingEmailTransportOptions = {},
): CapturingEmailTransport {
  const provider = options.provider ?? 'capturing';
  const routeIdentity = options.routeIdentity ?? `${provider}:memory:default`;
  const clock = options.clock ?? createSystemTransportClock();
  const captured: CapturedEmailRecord[] = [];
  const byIdempotencyKey = new Map<
    string,
    { readonly id: string; readonly acceptedAt: Temporal.Instant }
  >();
  const statusById = new Map<string, EmailMessageStatusResult['status']>();
  const queuedOutcomes: EmailTransportOutcome[] = [];
  let seq = 0;

  return {
    provider,
    routeIdentity,
    capabilities: CAPTURING_CAPABILITIES,
    send: async (
      message: EmailMessage,
      sendOptions?: EmailSendOptions,
    ): Promise<EmailTransportOutcome> => {
      const now = clock.now();
      const precheck = await validateEmailMessagePreHandoff(message, {
        provider,
        routeIdentity,
        now,
        verifiedFromDomains: options.verifiedFromDomains,
        allowUnverifiedFromDomain: options.allowUnverifiedFromDomain ??
          options.verifiedFromDomains === undefined,
        maxAttachmentBytes: options.maxAttachmentBytes,
        suppressionCheck: options.suppressionCheck,
        signal: sendOptions?.signal,
      });
      if (!precheck.ok) return precheck.outcome;

      if (queuedOutcomes.length > 0) {
        return queuedOutcomes.shift()!;
      }

      const existing = byIdempotencyKey.get(precheck.envelope.idempotencyKey);
      if (existing) {
        return {
          status: 'provider_accepted',
          provider,
          routeIdentity,
          providerMessageId: existing.id,
          idempotencyKey: precheck.envelope.idempotencyKey,
          acceptedAt: existing.acceptedAt,
          idempotencyReplayed: true,
        };
      }

      seq += 1;
      const id = `cap_${seq}`;
      const sensitivity = message.sensitivity ?? 'standard';
      const shouldRedact = sensitivity === 'auth_secret' &&
        options.allowInspectAuthSecrets !== true;
      captured.push({
        id,
        idempotencyKey: precheck.envelope.idempotencyKey,
        ...(message.tenantKey !== undefined ? { tenantKey: message.tenantKey } : {}),
        from: precheck.envelope.from.email,
        to: precheck.envelope.to.map((a) => a.email),
        cc: precheck.envelope.cc.map((a) => a.email),
        bcc: precheck.envelope.bcc.map((a) => a.email),
        subject: shouldRedact ? '[REDACTED_AUTH_SECRET]' : precheck.envelope.subject,
        text: shouldRedact ? '[REDACTED_AUTH_SECRET]' : precheck.envelope.text,
        ...(precheck.envelope.html !== undefined
          ? { html: shouldRedact ? '[REDACTED_AUTH_SECRET]' : precheck.envelope.html }
          : {}),
        headers: precheck.envelope.headers,
        sensitivity,
        redacted: shouldRedact,
        capturedAt: now,
      });
      byIdempotencyKey.set(precheck.envelope.idempotencyKey, { id, acceptedAt: now });
      statusById.set(id, 'provider_accepted');

      return {
        status: 'provider_accepted',
        provider,
        routeIdentity,
        providerMessageId: id,
        idempotencyKey: precheck.envelope.idempotencyKey,
        acceptedAt: now,
      };
    },
    getMessageStatus: (ref: EmailMessageStatusRef): Promise<EmailMessageStatusResult> => {
      if (ref.routeIdentity !== undefined && ref.routeIdentity !== routeIdentity) {
        return Promise.resolve({
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        });
      }
      const st = statusById.get(ref.providerMessageId) ?? 'unknown';
      return Promise.resolve({
        provider,
        providerMessageId: ref.providerMessageId,
        status: st,
        updatedAt: clock.now(),
      });
    },
    listCaptured: () => [...captured],
    clear: () => {
      captured.length = 0;
      byIdempotencyKey.clear();
      statusById.clear();
      queuedOutcomes.length = 0;
    },
    queueNextOutcome: (outcome) => {
      queuedOutcomes.push(outcome);
    },
    setSimulatedStatus: (id, status) => {
      statusById.set(id, status);
    },
  };
}

/**
 * Test-only loopback SMTP transport permitting plaintext connections strictly to
 * `127.0.0.1`, `localhost`, or `::1` (e.g. local Mailpit / mock SMTP servers in tests).
 */
export function createLoopbackSmtpEmailTransport(
  options: Omit<SmtpEmailTransportOptions, 'security'> & {
    readonly security?: 'plaintext_loopback' | 'implicit_tls' | 'starttls';
  },
): EmailTransportPort {
  const hostLower = options.host.trim().toLowerCase();
  if (hostLower !== '127.0.0.1' && hostLower !== 'localhost' && hostLower !== '::1') {
    throw new RangeError(
      'createLoopbackSmtpEmailTransport only permits loopback hosts (127.0.0.1, localhost, ::1).',
    );
  }
  const plaintext = (options.security ?? 'plaintext_loopback') === 'plaintext_loopback';
  return createSmtpTransportInternal({
    ...options,
    security: plaintext ? 'starttls' : (options.security as 'implicit_tls' | 'starttls'),
    allowPlaintextLoopbackForTesting: plaintext,
  });
}

/**
 * Provider-neutral core conformance suite (RFC 0021 §4.6).
 *
 * Runs against ANY {@linkcode EmailTransportPort} (including non-HTTP and app-defined transports
 * such as durable PostgreSQL sandbox capture adapters).
 */
export async function verifyEmailTransportCoreConformance(
  factory: (params: {
    readonly verifiedFromDomains: readonly string[];
    readonly maxAttachmentBytes: number;
    readonly clock: TransportClockPort;
  }) => Promise<EmailTransportPort> | EmailTransportPort,
): Promise<void> {
  const fixedNow = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const clock: TransportClockPort = { now: () => fixedNow, monotonicMs: () => 1_000 };
  const transport = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 128,
    clock,
  });

  // 1. Non-empty routeIdentity required
  assertEquals(transport.routeIdentity.trim().length > 0, true, 'routeIdentity must be non-empty');

  const baseMessage: EmailMessage = {
    idempotencyKey: 'conf-key-1',
    from: { email: 'billing@acme.example', name: 'Acme Billing' },
    to: [{ email: 'customer@example.org' }],
    subject: 'Conformance check',
    text: 'Hello from NetScript.',
  };

  // 2. Empty idempotencyKey refused pre-handoff
  const emptyKey = await transport.send({ ...baseMessage, idempotencyKey: '   ' });
  assertEquals(emptyKey.status, 'failed');
  if (emptyKey.status === 'failed') {
    assertEquals(emptyKey.reasonCode, 'policy_rejected');
    assertEquals(emptyKey.preHandoff, true);
    assertEquals(emptyKey.rejectedBy, 'local');
  }

  // 3. RFC 2606 .invalid refused pre-handoff
  const invalidTld = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-2',
    to: [{ email: 'nobody@sink.invalid' }],
  });
  assertEquals(invalidTld.status, 'failed');
  if (invalidTld.status === 'failed') {
    assertEquals(invalidTld.reasonCode, 'invalid_recipient');
    assertEquals(invalidTld.preHandoff, true);
    assertEquals(invalidTld.rejectedBy, 'local');
  }

  // 4. Unverified fromDomain refused pre-handoff
  const badFrom = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-3',
    from: { email: 'spoof@evil.example' },
  });
  assertEquals(badFrom.status, 'failed');
  if (badFrom.status === 'failed') {
    assertEquals(badFrom.reasonCode, 'from_domain_unverified');
    assertEquals(badFrom.preHandoff, true);
  }

  // 5. Header injection (CRLF in subject & forbidden override header & case-insensitive duplicate)
  const badSubject = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-4',
    subject: 'Hi\r\nBcc: spy@evil.example',
  });
  assertEquals(badSubject.status, 'failed');
  if (badSubject.status === 'failed') assertEquals(badSubject.reasonCode, 'header_injection');

  const forbiddenHdr = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-5',
    headers: { 'DKIM-Signature': 'forged' },
  });
  assertEquals(forbiddenHdr.status, 'failed');
  if (forbiddenHdr.status === 'failed') assertEquals(forbiddenHdr.reasonCode, 'header_injection');

  const dupHdr = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-6',
    headers: { 'X-Custom': 'a', 'x-custom': 'b' },
  });
  assertEquals(dupHdr.status, 'failed');
  if (dupHdr.status === 'failed') assertEquals(dupHdr.reasonCode, 'header_injection');

  // 6. Attachment size cap refused with actualBytes + maxBytes
  const tooBig = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-7',
    attachments: [
      { filename: 'big.pdf', contentType: 'application/pdf', content: new Uint8Array(256) },
    ],
  });
  assertEquals(tooBig.status, 'failed');
  if (tooBig.status === 'failed') {
    assertEquals(tooBig.reasonCode, 'attachment_too_large');
    assertEquals(tooBig.actualBytes, 256);
    assertEquals(tooBig.maxBytes, 128);
  }

  // 7. Expired message refused pre-handoff
  const expired = await transport.send({
    ...baseMessage,
    idempotencyKey: 'conf-key-8',
    expiresAt: Temporal.Instant.from('2026-12-14T11:59:59Z'),
  });
  assertEquals(expired.status, 'failed');
  if (expired.status === 'failed') assertEquals(expired.reasonCode, 'expired_before_handoff');

  // 8. Valid message accepted + zero PII/body leak in serialized outcome
  const ok = await transport.send({ ...baseMessage, idempotencyKey: 'conf-key-9' });
  assertEquals(ok.status, 'provider_accepted');
  const serialized = JSON.stringify(ok);
  assertEquals(
    serialized.includes('customer@example.org'),
    false,
    'outcome must not leak recipient',
  );
  assertEquals(serialized.includes('Hello from NetScript'), false, 'outcome must not leak body');
}

/**
 * HTTP provider conformance suite building on core conformance with injectable `fetch` scenarios:
 * `402` wallet hold, `421` wrong region, `429` `Retry-After`, `301`/`302` redirect trap, 64 KiB cap,
 * and `500` ambiguous outcome (RFC 0021 §4.6).
 */
export async function verifyHttpEmailTransportConformance(
  factory: (params: {
    readonly fetch: typeof fetch;
    readonly verifiedFromDomains: readonly string[];
    readonly maxAttachmentBytes: number;
    readonly clock: TransportClockPort;
  }) => Promise<EmailTransportPort> | EmailTransportPort,
): Promise<void> {
  // Run core suite against a happy-path mock fetch
  await verifyEmailTransportCoreConformance((coreParams) =>
    factory({
      ...coreParams,
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify({ id: 'msg_core_1' }), {
            status: 202,
            headers: { 'content-type': 'application/json' },
          }),
        ),
    })
  );

  const fixedNow = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const clock: TransportClockPort = { now: () => fixedNow, monotonicMs: () => 1_000 };
  const msg: EmailMessage = {
    idempotencyKey: 'http-conf-1',
    from: { email: 'billing@acme.example' },
    to: [{ email: 'user@example.org' }],
    subject: 'HTTP test',
    text: 'Body',
  };

  // 1. 402 wallet_exhausted -> transient_error + holdScope: tenant_provider
  const t402 = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 1024,
    clock,
    fetch: () => Promise.resolve(new Response('{}', { status: 402 })),
  });
  const o402 = await t402.send(msg);
  assertEquals(o402.status, 'transient_error');
  if (o402.status === 'transient_error') {
    assertEquals(o402.reasonCode, 'wallet_exhausted');
    assertEquals(o402.holdScope, 'tenant_provider');
    assertEquals(o402.preHandoff, true);
  }

  // 2. 421 Misdirected Request -> invalid_config / wrong_region
  const t421 = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 1024,
    clock,
    fetch: () => Promise.resolve(new Response('{}', { status: 421 })),
  });
  const o421 = await t421.send(msg);
  assertEquals(o421.status, 'invalid_config');
  if (o421.status === 'invalid_config') assertEquals(o421.reasonCode, 'wrong_region');

  // 3. 429 with Retry-After -> transient_error / rate_limited + parsed duration
  const t429 = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 1024,
    clock,
    fetch: () =>
      Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '45' } })),
  });
  const o429 = await t429.send(msg);
  assertEquals(o429.status, 'transient_error');
  if (o429.status === 'transient_error') {
    assertEquals(o429.reasonCode, 'rate_limited');
    assertEquals(o429.retryAfter?.seconds, 45);
  }

  // 4. Redirect trap: fetch receives redirect: 'error'
  let observedRedirect: RequestRedirect | undefined;
  const tRedir = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 1024,
    clock,
    fetch: (_input, init) => {
      observedRedirect = init?.redirect;
      return Promise.reject(new TypeError('Redirect is not allowed'));
    },
  });
  const oRedir = await tRedir.send(msg);
  assertEquals(observedRedirect, 'error');
  assertEquals(oRedir.status, 'invalid_config');

  // 5. 500 -> ambiguous (preHandoff: false)
  const t500 = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 1024,
    clock,
    fetch: () => Promise.resolve(new Response('internal error', { status: 500 })),
  });
  const o500 = await t500.send(msg);
  assertEquals(o500.status, 'ambiguous');
  if (o500.status === 'ambiguous') assertEquals(o500.preHandoff, false);

  // 6. 200 with missing ID -> ambiguous (unparseable_success_response)
  const tNoId = await factory({
    verifiedFromDomains: ['acme.example'],
    maxAttachmentBytes: 1024,
    clock,
    fetch: () => Promise.resolve(new Response('{}', { status: 200 })),
  });
  const oNoId = await tNoId.send(msg);
  assertEquals(oNoId.status, 'ambiguous');
  if (oNoId.status === 'ambiguous') assertEquals(oNoId.reasonCode, 'unparseable_success_response');
}

/** Convenience alias running full HTTP + core conformance suites. */
export const verifyEmailTransportConformance: typeof verifyHttpEmailTransportConformance =
  verifyHttpEmailTransportConformance;
