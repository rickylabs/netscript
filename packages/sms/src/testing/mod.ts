/**
 * Deterministic capturing SMS transport, injectable fixed clock, and provider-neutral core
 * conformance suite (`@netscript/sms/testing`, RFC 0021 §4.2, §4.4).
 *
 * @module
 */

import { assertEquals } from '@std/assert';
import { validateSmsMessagePreHandoff } from '../domain/text.ts';
import type {
  SmsMessage,
  SmsMessageStatusRef,
  SmsMessageStatusResult,
  SmsSendOptions,
  SmsSuppressionCheck,
  SmsTransportOutcome,
  TransportCapabilities,
  TransportClockPort,
} from '../domain/types.ts';
import type { SmsTransportPort } from '../ports/mod.ts';

/** One recorded send captured by {@linkcode createCapturingSmsTransport}. */
export interface CapturedSmsRecord {
  readonly idempotencyKey: string;
  readonly tenantKey?: string;
  readonly from: string;
  readonly to: string;
  /** Redacted to `'[REDACTED:auth_secret]'` when `sensitivity === 'auth_secret'` unless opted in. */
  readonly text: string;
  readonly sensitivity: 'standard' | 'auth_secret';
  readonly segmentCount: number;
  readonly encoding: 'gsm7' | 'ucs2';
  readonly outcome: SmsTransportOutcome;
  readonly capturedAt: Temporal.Instant;
}

/** Injectable deterministic clock for tests. */
export interface FixedTransportClock extends TransportClockPort {
  readonly advanceMs: (ms: number) => void;
  readonly setInstant: (instant: Temporal.Instant) => void;
}

/** Create a deterministic fixed {@linkcode FixedTransportClock}. */
export function createFixedTransportClock(
  initial: Temporal.Instant = Temporal.Instant.from('2026-12-14T12:00:00Z'),
): FixedTransportClock {
  let current = initial;
  let mono = 0;
  return {
    now: () => current,
    monotonicMs: () => mono,
    advanceMs: (ms: number) => {
      current = current.add({ milliseconds: ms });
      mono += ms;
    },
    setInstant: (instant: Temporal.Instant) => {
      current = instant;
    },
  };
}

/** Options constructing {@linkcode createCapturingSmsTransport}. */
export interface CapturingSmsTransportOptions {
  readonly provider?: string;
  readonly routeIdentity?: string;
  readonly defaultFrom?: string;
  readonly maxSegments?: number;
  readonly allowUcs2?: boolean;
  readonly capabilities?: Partial<TransportCapabilities>;
  readonly suppressionCheck?: SmsSuppressionCheck;
  readonly clock?: TransportClockPort;
  /** Explicit test-only opt-in to inspect unredacted `sensitivity: 'auth_secret'` text bodies (default `false`). */
  readonly allowInspectAuthSecrets?: boolean;
}

/** In-memory capturing SMS transport with fault injection and status simulation. */
export interface CapturingSmsTransport extends SmsTransportPort {
  readonly captured: readonly CapturedSmsRecord[];
  readonly queueNextOutcome: (
    outcomeOrFactory:
      | SmsTransportOutcome
      | ((message: SmsMessage) => SmsTransportOutcome | Promise<SmsTransportOutcome>),
  ) => void;
  readonly setStatus: (providerMessageId: string, result: SmsMessageStatusResult) => void;
  readonly reset: () => void;
}

/** Create a deterministic in-memory capturing {@linkcode CapturingSmsTransport}. */
export function createCapturingSmsTransport(
  options: CapturingSmsTransportOptions = {},
): CapturingSmsTransport {
  const provider = options.provider ?? 'capturing';
  const routeIdentity = options.routeIdentity ?? `${provider}:memory:default`;
  const clock = options.clock ?? createFixedTransportClock();
  const allowInspectAuthSecrets = options.allowInspectAuthSecrets ?? false;
  const capabilities: TransportCapabilities = {
    providerIdempotencyKey: options.capabilities?.providerIdempotencyKey ?? true,
    idempotencyWindow: options.capabilities?.idempotencyWindow ??
      Temporal.Duration.from({ hours: 24 }),
    statusReadback: options.capabilities?.statusReadback ?? true,
    signedWebhooks: options.capabilities?.signedWebhooks ?? false,
  };

  const records: CapturedSmsRecord[] = [];
  const queued: Array<
    | SmsTransportOutcome
    | ((message: SmsMessage) => SmsTransportOutcome | Promise<SmsTransportOutcome>)
  > = [];
  const statuses = new Map<string, SmsMessageStatusResult>();
  let seq = 0;

  return {
    provider,
    routeIdentity,
    capabilities,
    get captured(): readonly CapturedSmsRecord[] {
      return records;
    },
    queueNextOutcome: (item) => {
      queued.push(item);
    },
    setStatus: (id, status) => {
      statuses.set(id, status);
    },
    reset: () => {
      records.length = 0;
      queued.length = 0;
      statuses.clear();
      seq = 0;
    },
    send: async (
      message: SmsMessage,
      sendOptions?: SmsSendOptions,
    ): Promise<SmsTransportOutcome> => {
      const now = clock.now();
      const precheck = await validateSmsMessagePreHandoff(message, {
        provider,
        routeIdentity,
        now,
        defaultFrom: options.defaultFrom,
        defaultMaxSegments: options.maxSegments,
        defaultAllowUcs2: options.allowUcs2,
        suppressionCheck: options.suppressionCheck,
        signal: sendOptions?.signal,
      });
      if (!precheck.ok) return precheck.outcome;

      const env = precheck.envelope;
      const next = queued.shift();
      let outcome: SmsTransportOutcome;
      if (next !== undefined) {
        outcome = typeof next === 'function' ? await next(message) : next;
      } else {
        seq += 1;
        const id = `${provider}_sms_${seq}`;
        outcome = {
          status: 'provider_accepted',
          provider,
          routeIdentity,
          providerMessageId: id,
          idempotencyKey: env.idempotencyKey,
          acceptedAt: now,
          segmentCount: env.analysis.segments,
          encoding: env.analysis.encoding,
          httpStatus: 202,
        };
        statuses.set(id, {
          provider,
          providerMessageId: id,
          status: 'provider_accepted',
          segmentCount: env.analysis.segments,
          updatedAt: now,
        });
      }

      const sensitivity = message.sensitivity ?? 'standard';
      const shouldRedact = sensitivity === 'auth_secret' && !allowInspectAuthSecrets;
      records.push({
        idempotencyKey: env.idempotencyKey,
        ...(message.tenantKey ? { tenantKey: message.tenantKey } : {}),
        from: env.from,
        to: env.to,
        text: shouldRedact ? '[REDACTED:auth_secret]' : env.text,
        sensitivity,
        segmentCount: env.analysis.segments,
        encoding: env.analysis.encoding,
        outcome,
        capturedAt: now,
      });

      return outcome;
    },
    getMessageStatus: (ref: SmsMessageStatusRef): Promise<SmsMessageStatusResult> => {
      if (ref.provider !== undefined && ref.provider !== provider) {
        return Promise.resolve({
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        });
      }
      if (ref.routeIdentity !== undefined && ref.routeIdentity !== routeIdentity) {
        return Promise.resolve({
          provider,
          providerMessageId: ref.providerMessageId,
          status: 'unknown',
          reasonCode: 'route_mismatch',
        });
      }
      const existing = statuses.get(ref.providerMessageId);
      if (existing) return Promise.resolve(existing);
      return Promise.resolve({
        provider,
        providerMessageId: ref.providerMessageId,
        status: 'unknown',
        reasonCode: 'not_found',
      });
    },
  };
}

/**
 * Provider-neutral core conformance suite for any {@linkcode SmsTransportPort} implementation
 * (first-party or consumer-defined sandbox transport).
 */
export async function verifySmsTransportCoreConformance(
  createTransport: () => SmsTransportPort,
  options: { readonly validFrom: string; readonly now: Temporal.Instant },
): Promise<void> {
  const transport = createTransport();

  // 1. Invalid E.164 recipient fails pre-handoff
  const badTo = await transport.send({
    idempotencyKey: 'conformance-bad-to',
    from: options.validFrom,
    to: '0791234567',
    text: 'Hello',
    category: 'transactional',
  });
  assertEquals(badTo.status, 'failed');
  if (badTo.status === 'failed') {
    assertEquals(badTo.preHandoff, true);
    assertEquals(badTo.reasonCode, 'invalid_recipient');
  }

  // 2. Expired message fails pre-handoff without touching network
  const expired = await transport.send({
    idempotencyKey: 'conformance-expired',
    from: options.validFrom,
    to: '+41791234567',
    text: 'Hello',
    category: 'transactional',
    expiresAt: options.now.subtract({ seconds: 10 }),
  });
  assertEquals(expired.status, 'failed');
  if (expired.status === 'failed') {
    assertEquals(expired.preHandoff, true);
    assertEquals(expired.reasonCode, 'expired_before_handoff');
  }

  // 3. Segment limit exceeded fails pre-handoff
  const tooLong = await transport.send({
    idempotencyKey: 'conformance-too-long',
    from: options.validFrom,
    to: '+41791234567',
    text: 'A'.repeat(200),
    category: 'transactional',
    maxSegments: 1,
  });
  assertEquals(tooLong.status, 'failed');
  if (tooLong.status === 'failed') {
    assertEquals(tooLong.preHandoff, true);
    assertEquals(tooLong.reasonCode, 'segment_limit_exceeded');
  }

  // 4. UCS-2 rejected when allowUcs2: false
  const ucs2Blocked = await transport.send({
    idempotencyKey: 'conformance-ucs2',
    from: options.validFrom,
    to: '+41791234567',
    text: 'Hello 👋',
    category: 'otp',
    allowUcs2: false,
  });
  assertEquals(ucs2Blocked.status, 'failed');
  if (ucs2Blocked.status === 'failed') {
    assertEquals(ucs2Blocked.preHandoff, true);
    assertEquals(ucs2Blocked.reasonCode, 'encoding_rejected');
  }

  // 5. Route mismatch on getMessageStatus fails closed
  const mismatch = await transport.getMessageStatus({
    provider: 'other-provider',
    providerMessageId: 'msg-1',
  });
  assertEquals(mismatch.status, 'unknown');
  assertEquals(mismatch.reasonCode, 'route_mismatch');
}
