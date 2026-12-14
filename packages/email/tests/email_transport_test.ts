import { assertEquals, assertMatch, assertRejects, assertThrows } from '@std/assert';
import { BIRD_IDEMPOTENCY_WINDOW, createBirdEmailTransport } from '../src/adapters/bird/mod.ts';
import { createResendEmailTransport } from '../src/adapters/resend/mod.ts';
import {
  buildRfc5322MimeMessage,
  createSmtpEmailTransport,
  type SmtpConnection,
  type SmtpSocketConnector,
} from '../src/adapters/smtp/mod.ts';
import {
  createEnvSecretResolver,
  createTenantEmailRouter,
  planTransportRecovery,
  withEmailTransportResilience,
} from '../src/application/routing.ts';
import { uint8ArrayToBase64 } from '../src/domain/http.ts';
import type { EmailMessage, SecretResolver, TransportClockPort } from '../src/domain/types.ts';
import {
  digestEmailAddress,
  normalizeEmailAddress,
  validateEmailAddress,
  validateEmailHeaders,
  validateEmailMessagePreHandoff,
} from '../src/domain/validation.ts';
import {
  createCapturingEmailTransport,
  createLoopbackSmtpEmailTransport,
  verifyEmailTransportCoreConformance,
  verifyHttpEmailTransportConformance,
} from '../src/testing/mod.ts';
import {
  birdEmailWebhookVerifier,
  verifyBirdEmailWebhook,
  verifyResendWebhook,
} from '../src/webhooks/mod.ts';

const FIXED_NOW = Temporal.Instant.from('2026-12-14T12:00:00Z');
const FIXED_CLOCK: TransportClockPort = { now: () => FIXED_NOW, monotonicMs: () => 10_000 };
const TEST_SECRETS: SecretResolver = createEnvSecretResolver({
  env: {
    RESEND_API_KEY: 're_test_secret_value',
    BIRD_API_KEY: 'bird_test_secret_value',
    SMTP_PASS: 'smtp_secret_pass',
    WEBHOOK_SECRET: `whsec_${
      uint8ArrayToBase64(new TextEncoder().encode('super-secret-svix-key-32-bytes!!'))
    }`,
    DIGEST_PEPPER: 'pepper-32-bytes-minimum-random-secret-key',
  },
});

/** Mock SMTP socket connector driving scripted server replies and recording client wire bytes. */
function createMockSmtpConnector(script: {
  readonly banner?: string;
  readonly ehloLines?: readonly string[];
  readonly preTlsInjectedTail?: string;
  readonly rcptFailureAtIndex?: number;
  readonly rcptFailureReply?: string;
  readonly disconnectBeforeTerminator?: boolean;
  readonly disconnectAfterTerminator?: boolean;
  readonly postDataReply?: string;
}): {
  readonly connector: SmtpSocketConnector;
  readonly receivedCommands: string[];
  readonly receivedData: { value: string };
  readonly tlsUpgraded: { value: boolean };
} {
  const receivedCommands: string[] = [];
  const receivedData = { value: '' };
  const tlsUpgraded = { value: false };
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const connector: SmtpSocketConnector = {
    connect: () => {
      let inData = false;
      let rcptCount = 0;
      const outQueue: Uint8Array[] = [
        encoder.encode(script.banner ?? '220 smtp.acme.example ESMTP ready\r\n'),
      ];
      let dataAcc = '';

      const enqueue = (s: string) => outQueue.push(encoder.encode(s));

      const makeConn = (isTls: boolean): SmtpConnection => ({
        read: (buf) => {
          const next = outQueue.shift();
          if (!next) return Promise.resolve(null);
          const n = Math.min(buf.byteLength, next.byteLength);
          buf.set(next.subarray(0, n), 0);
          if (n < next.byteLength) outQueue.unshift(next.subarray(n));
          return Promise.resolve(n);
        },
        write: (data) => {
          const chunk = decoder.decode(data);
          if (inData) {
            if (script.disconnectBeforeTerminator && !chunk.includes('\r\n.\r\n')) {
              return Promise.reject(new Error('reset before terminator'));
            }
            dataAcc += chunk;
            if (dataAcc.endsWith('\r\n.\r\n')) {
              receivedData.value = dataAcc.slice(0, -5);
              inData = false;
              if (script.disconnectAfterTerminator) {
                // Next read returns EOF (simulating disconnect after DATA terminator)
                outQueue.length = 0;
                return Promise.resolve(data.byteLength);
              }
              enqueue(script.postDataReply ?? '250 2.0.0 OK queued\r\n');
            }
            return Promise.resolve(data.byteLength);
          }

          const line = chunk.trim();
          receivedCommands.push(line);
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO ')) {
            const lines = script.ehloLines ?? ['STARTTLS', 'AUTH PLAIN LOGIN'];
            const framed = [
              '250-smtp.acme.example',
              ...lines.slice(0, -1).map((l) => `250-${l}`),
              `250 ${lines[lines.length - 1] ?? 'SIZE 10485760'}`,
            ].join('\r\n') + '\r\n';
            enqueue(framed);
          } else if (upper === 'STARTTLS') {
            // Optionally append pipelined plaintext after 220 to verify buffer discard!
            enqueue(`220 2.0.0 Ready to start TLS\r\n${script.preTlsInjectedTail ?? ''}`);
          } else if (upper.startsWith('AUTH PLAIN ')) {
            enqueue('235 2.7.0 Authentication successful\r\n');
          } else if (upper.startsWith('MAIL FROM:')) {
            enqueue('250 2.1.0 OK\r\n');
          } else if (upper.startsWith('RCPT TO:')) {
            if (script.rcptFailureAtIndex === rcptCount) {
              enqueue(script.rcptFailureReply ?? '550 5.1.1 User unknown\r\n');
            } else {
              enqueue('250 2.1.5 OK\r\n');
            }
            rcptCount += 1;
          } else if (upper === 'RSET') {
            enqueue('250 2.0.0 Reset\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            enqueue('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            enqueue('221 2.0.0 Bye\r\n');
          }
          return Promise.resolve(data.byteLength);
        },
        close: () => {},
        startTls: isTls ? undefined : (_hostname) => {
          tlsUpgraded.value = true;
          outQueue.length = 0; // Fresh TLS stream starts empty
          return Promise.resolve(makeConn(true));
        },
      });

      return Promise.resolve(makeConn(false));
    },
  };

  return { connector, receivedCommands, receivedData, tlsUpgraded };
}

Deno.test('conformance: CapturingEmailTransport passes core conformance & auth_secret redaction', async () => {
  await verifyEmailTransportCoreConformance(({ verifiedFromDomains, maxAttachmentBytes, clock }) =>
    createCapturingEmailTransport({ verifiedFromDomains, maxAttachmentBytes, clock })
  );

  // auth_secret redacted by default; visible only with allowInspectAuthSecrets: true
  const redactedCap = createCapturingEmailTransport({
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
  });
  await redactedCap.send({
    idempotencyKey: 'auth-1',
    from: { email: 'signin@acme.example' },
    to: [{ email: 'user@example.org' }],
    subject: 'Your sign-in code',
    text: 'Code: 987654',
    sensitivity: 'auth_secret',
  });
  const [rec] = redactedCap.listCaptured();
  assertEquals(rec?.redacted, true);
  assertEquals(rec?.text.includes('987654'), false);
  assertEquals(rec?.headers['Auto-Submitted'], 'auto-generated');
  assertEquals(rec?.headers['X-Auto-Response-Suppress'], 'All');
});

Deno.test('conformance: Resend & Bird adapters pass full HTTP conformance suite', async () => {
  await verifyHttpEmailTransportConformance((
    { fetch, verifiedFromDomains, maxAttachmentBytes, clock },
  ) =>
    createResendEmailTransport({
      apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
      secrets: TEST_SECRETS,
      verifiedFromDomains,
      maxAttachmentBytes,
      clock,
      fetch,
    })
  );

  await verifyHttpEmailTransportConformance((
    { fetch, verifiedFromDomains, maxAttachmentBytes, clock },
  ) =>
    createBirdEmailTransport({
      region: 'eu1',
      apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
      secrets: TEST_SECRETS,
      verifiedFromDomains,
      maxAttachmentBytes,
      clock,
      fetch,
    })
  );
});

Deno.test('resend: normative 409 split, 403 domain misconfigured, 429 quota hold & status readback', async () => {
  const baseMsg: EmailMessage = {
    idempotencyKey: 'resend-edge-1',
    from: { email: 'billing@acme.example' },
    to: [{ email: 'client@example.org' }],
    subject: 'Invoice',
    text: 'Attached',
  };

  // 409 invalid_idempotent_request -> failed / idempotency_payload_mismatch
  const tMismatch = createResendEmailTransport({
    apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ name: 'invalid_idempotent_request' }), { status: 409 }),
      ),
  });
  const oMismatch = await tMismatch.send(baseMsg);
  assertEquals(oMismatch.status, 'failed');
  if (oMismatch.status === 'failed') {
    assertEquals(oMismatch.reasonCode, 'idempotency_payload_mismatch');
  }

  // 409 concurrent_idempotent_requests -> transient_error / idempotency_in_flight
  const tConcurrent = createResendEmailTransport({
    apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ name: 'concurrent_idempotent_requests' }), { status: 409 }),
      ),
  });
  const oConcurrent = await tConcurrent.send(baseMsg);
  assertEquals(oConcurrent.status, 'transient_error');
  if (oConcurrent.status === 'transient_error') {
    assertEquals(oConcurrent.reasonCode, 'idempotency_in_flight');
  }

  // 403 validation_error -> invalid_config / misconfigured_sender
  const tUnverified = createResendEmailTransport({
    apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(new Response(JSON.stringify({ name: 'validation_error' }), { status: 403 })),
  });
  const oUnverified = await tUnverified.send(baseMsg);
  assertEquals(oUnverified.status, 'invalid_config');
  if (oUnverified.status === 'invalid_config') {
    assertEquals(oUnverified.reasonCode, 'misconfigured_sender');
  }

  // 429 daily_quota_exceeded -> transient_error / quota_exhausted + holdScope tenant_provider
  const tQuota = createResendEmailTransport({
    apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ name: 'daily_quota_exceeded' }), { status: 429 }),
      ),
  });
  const oQuota = await tQuota.send(baseMsg);
  assertEquals(oQuota.status, 'transient_error');
  if (oQuota.status === 'transient_error') {
    assertEquals(oQuota.reasonCode, 'quota_exhausted');
    assertEquals(oQuota.holdScope, 'tenant_provider');
  }

  // getMessageStatus normalizes last_event
  const tStatus = createResendEmailTransport({
    apiKey: { kind: 'env', name: 'RESEND_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ id: 're_123', last_event: 'delivered' }), { status: 200 }),
      ),
  });
  const st = await tStatus.getMessageStatus({ providerMessageId: 're_123' });
  assertEquals(st.status, 'delivered');
});

Deno.test('bird: eu1 wire contract, status readback, 402/409/503/421/422 & 3h idempotency recovery (#2915)', async () => {
  assertThrows(
    () =>
      createBirdEmailTransport({
        baseUrl: 'https://api.bird.com',
        apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
        secrets: TEST_SECRETS,
      }),
    RangeError,
  );

  let capturedUrl = '';
  let capturedKey = '';
  let capturedAccept = '';
  let capturedBody: Record<string, unknown> = {};
  const bird = createBirdEmailTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedKey = headers.get('idempotency-key') ?? '';
      capturedAccept = headers.get('accept') ?? '';
      if (init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 'em_01krdgeqcxet5s7t44vh8rt9mg',
              status: 'accepted',
              category: 'transactional',
              accepted_count: 1,
              delivered_count: 0,
            }),
            { status: 202 },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'em_01krdgeqcxet5s7t44vh8rt9mg',
            status: 'delivered',
            accepted_count: 1,
            delivered_count: 1,
          }),
          { status: 200 },
        ),
      );
    },
  });
  assertEquals(bird.capabilities.providerIdempotencyKey, true);
  assertEquals(bird.capabilities.idempotencyWindow?.toString(), BIRD_IDEMPOTENCY_WINDOW.toString());
  assertEquals(bird.capabilities.statusReadback, true);
  assertEquals(bird.capabilities.signedWebhooks, true);

  const ok = await bird.send({
    idempotencyKey: 'bird-k1',
    from: { email: 'booking@acme.example' },
    to: [{ email: 'guest@example.org' }],
    replyTo: { email: 'support@acme.example' },
    subject: 'Sign-in code',
    text: 'Code 123456',
    sensitivity: 'auth_secret',
    attachments: [{
      filename: 'receipt.pdf',
      contentType: 'application/pdf',
      content: new TextEncoder().encode('%PDF-1.7'),
    }],
  });
  assertEquals(capturedUrl, 'https://eu1.platform.bird.com/v1/email/messages');
  assertEquals(capturedKey, 'bird-k1');
  assertEquals(capturedAccept, 'application/json');
  assertEquals(capturedBody.category, 'transactional');
  assertEquals(capturedBody.reply_to, [{ email: 'support@acme.example' }]);
  assertEquals(capturedBody.track_opens, false);
  assertEquals(capturedBody.track_clicks, false);
  const atts = capturedBody.attachments as ReadonlyArray<Record<string, unknown>>;
  assertEquals(atts[0]?.content_type, 'application/pdf');
  assertEquals(ok.status, 'provider_accepted');
  if (ok.status === 'provider_accepted') {
    assertEquals(ok.providerMessageId, 'em_01krdgeqcxet5s7t44vh8rt9mg');
  }

  // Status readback GET /v1/email/messages/{id}
  const st = await bird.getMessageStatus({ providerMessageId: 'em_01krdgeqcxet5s7t44vh8rt9mg' });
  assertEquals(st.status, 'delivered');
  assertEquals(
    capturedUrl,
    'https://eu1.platform.bird.com/v1/email/messages/em_01krdgeqcxet5s7t44vh8rt9mg',
  );

  const msg: EmailMessage = {
    idempotencyKey: 'bird-k2',
    from: { email: 'booking@acme.example' },
    to: [{ email: 'guest@example.org' }],
    subject: 'Confirmed',
    text: 'See you tomorrow.',
  };

  // 402 E07001 WalletInsufficientBalance -> transient_error / wallet_exhausted + tenant_provider hold
  const bird402 = createBirdEmailTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: {
              type: 'billing_error',
              code: 'E07001',
              name: 'WalletInsufficientBalance',
              message: 'Insufficient wallet balance.',
            },
          }),
          { status: 402 },
        ),
      ),
  });
  const o402 = await bird402.send(msg);
  assertEquals(o402.status, 'transient_error');
  if (o402.status === 'transient_error') {
    assertEquals(o402.reasonCode, 'wallet_exhausted');
    assertEquals(o402.holdScope, 'tenant_provider');
    assertEquals(o402.preHandoff, true);
  }

  // 409 E01004 RequestInProgress -> transient_error (retry same key after brief wait)
  const bird409InFlight = createBirdEmailTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { code: 'E01004', name: 'RequestInProgress' } }),
          { status: 409 },
        ),
      ),
  });
  const oInFlight = await bird409InFlight.send(msg);
  assertEquals(oInFlight.status, 'transient_error');

  // 409 E01005 IdempotencyKeyReuse -> failed / idempotency_key_conflict (non-retryable)
  const bird409Reuse = createBirdEmailTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { code: 'E01005', name: 'IdempotencyKeyReuse' } }),
          { status: 409 },
        ),
      ),
  });
  const oReuse = await bird409Reuse.send(msg);
  assertEquals(oReuse.status, 'failed');
  if (oReuse.status === 'failed') assertEquals(oReuse.reasonCode, 'idempotency_payload_mismatch');

  // 503 E01033 IdempotencyUnavailable -> transient_error preHandoff: true
  const bird503 = createBirdEmailTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { code: 'E01033', name: 'IdempotencyUnavailable' } }),
          { status: 503 },
        ),
      ),
  });
  const o503 = await bird503.send(msg);
  assertEquals(o503.status, 'transient_error');
  if (o503.status === 'transient_error') assertEquals(o503.preHandoff, true);

  // 500 -> ambiguous with same_idempotency_key_only inside 3h window; quarantined past 3h!
  const bird500 = createBirdEmailTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_API_KEY' },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    fetch: () => Promise.resolve(new Response('err', { status: 500 })),
  });
  const amb = await bird500.send(msg);
  assertEquals(amb.status, 'ambiguous');
  if (amb.status === 'ambiguous') {
    assertEquals(amb.retryPolicy, 'same_idempotency_key_only');
    assertEquals(amb.idempotencyWindow?.toString(), 'PT3H');
    // Inside 3h window -> safe to retry under the exact same idempotencyKey
    const insideWindow = planTransportRecovery(
      amb,
      {
        retryBudgetUsed: 0,
        maxAttempts: 5,
        allowAmbiguousRetry: true,
        pinnedRouteIdentity: amb.routeIdentity,
        pinnedRequestFingerprint: 'fp-1',
        currentRequestFingerprint: 'fp-1',
        firstHandoffAt: FIXED_NOW,
      },
      FIXED_NOW.add({ minutes: 30 }),
    );
    assertEquals(insideWindow.action, 'retry_after');
    if (insideWindow.action === 'retry_after') {
      assertEquals(insideWindow.sameIdempotencyKeyOnly, true);
    }
    // Past 3h window -> MUST quarantine rather than risking duplicate send
    const pastWindow = planTransportRecovery(
      amb,
      {
        retryBudgetUsed: 0,
        maxAttempts: 5,
        allowAmbiguousRetry: true,
        pinnedRouteIdentity: amb.routeIdentity,
        pinnedRequestFingerprint: 'fp-1',
        currentRequestFingerprint: 'fp-1',
        firstHandoffAt: FIXED_NOW,
      },
      FIXED_NOW.add({ hours: 3, seconds: 1 }),
    );
    assertEquals(pastWindow.action, 'quarantine_ambiguous');
  }
});

Deno.test('webhooks: Bird Standard Webhooks (valid, rotated, tampered, replayed, wrong key, soft vs hard bounce suppression) (#2915)', async () => {
  const whId = 'msg_bird_01';
  const ts = String(Math.floor(FIXED_NOW.epochMilliseconds / 1_000));
  const rawSecretBytes = new TextEncoder().encode('super-secret-svix-key-32-bytes!!');
  const sign = async (
    body: string,
    keyBytes = rawSecretBytes,
    id = whId,
    stamp = ts,
  ): Promise<string> => {
    const key = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${id}.${stamp}.${body}`),
    );
    return `v1,${uint8ArrayToBase64(new Uint8Array(sig))}`;
  };

  // 1. Valid hard bounce suppresses address through EmailSuppressionHook
  const hardBounceBody = JSON.stringify({
    type: 'email.bounced',
    timestamp: '2026-12-14T11:59:45Z',
    data: {
      email_id: 'em_01krdgeqcxet5s7t44vh8rt9mg',
      recipient_id: 'er_01krdgeqcxet5s7t44vh8rt9mg',
      workspace_id: 'ws_01krdgeqcxet5s7t44vh8rt9mg',
      recipient: 'HardBounce@Example.ORG',
      recipient_role: 'to',
      bounce_type: 'hard',
      bounce_class: 10,
      bounce_code: '550',
    },
  });
  const suppressed: string[] = [];
  const suppressionHook = {
    recordSuppression: (record: { readonly recipientDigest: string; readonly reason: string }) => {
      suppressed.push(`${record.recipientDigest}:${record.reason}`);
      return Promise.resolve();
    },
  };
  const validRes = await birdEmailWebhookVerifier.verify({
    rawBody: hardBounceBody,
    headers: new Headers({
      'webhook-id': whId,
      'webhook-timestamp': ts,
      // Also prove secret-rotation space-delimited header works
      'webhook-signature': `v1,deadbeef ${await sign(hardBounceBody)}`,
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(validRes.ok, true);
  if (validRes.ok) {
    assertEquals(validRes.events.length, 1);
    const ev = validRes.events[0]!;
    assertEquals(ev.type, 'bounced_hard');
    assertEquals(ev.recipientAttribution, 'exact');
    assertEquals(ev.providerMessageId, 'em_01krdgeqcxet5s7t44vh8rt9mg');
    if (ev.type === 'bounced_hard' && ev.recipientDigest) {
      await suppressionHook.recordSuppression({
        recipientDigest: ev.recipientDigest,
        reason: 'hard_bounce',
      });
    }
    const expectedDigest = await digestEmailAddress(
      'hardbounce@example.org',
      'pepper-32-bytes-minimum-random-secret-key',
    );
    assertEquals(suppressed, [`${expectedDigest}:hard_bounce`]);
  }

  // 2. Soft/block/admin bounce maps to bounced_soft (does NOT trigger hard_bounce suppression)
  const softBounceBody = JSON.stringify({
    type: 'email.bounced',
    timestamp: '2026-12-14T11:59:50Z',
    data: {
      email_id: 'em_01krdgeqcxet5s7t44vh8rt9mg',
      recipient: 'soft@example.org',
      bounce_type: 'soft',
      bounce_class: 22,
    },
  });
  const softRes = await verifyBirdEmailWebhook({
    rawBody: softBounceBody,
    headers: new Headers({
      'webhook-id': 'msg_bird_02',
      'webhook-timestamp': ts,
      'webhook-signature': await sign(softBounceBody, rawSecretBytes, 'msg_bird_02', ts),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(softRes.ok, true);
  if (softRes.ok) assertEquals(softRes.events[0]?.type, 'bounced_soft');

  // 3. Synthetic test probe {"type":"email.delivered","test":true} succeeds with empty events
  const testProbeBody = JSON.stringify({ type: 'email.delivered', test: true });
  const testRes = await verifyBirdEmailWebhook({
    rawBody: testProbeBody,
    headers: new Headers({
      'webhook-id': 'msg_bird_test',
      'webhook-timestamp': ts,
      'webhook-signature': await sign(testProbeBody, rawSecretBytes, 'msg_bird_test', ts),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(testRes.ok, true);
  if (testRes.ok) assertEquals(testRes.events.length, 0);

  // 4. Tampered body -> invalid_signature
  const tamperedRes = await verifyBirdEmailWebhook({
    rawBody: hardBounceBody.replace('HardBounce', 'Tampered'),
    headers: new Headers({
      'webhook-id': whId,
      'webhook-timestamp': ts,
      'webhook-signature': await sign(hardBounceBody),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(tamperedRes, { ok: false, reason: 'invalid_signature' });

  // 5. Replayed (> 300s old) -> timestamp_out_of_window
  const oldTs = String(Math.floor(FIXED_NOW.epochMilliseconds / 1_000) - 600);
  const replayedRes = await verifyBirdEmailWebhook({
    rawBody: hardBounceBody,
    headers: new Headers({
      'webhook-id': whId,
      'webhook-timestamp': oldTs,
      'webhook-signature': await sign(hardBounceBody, rawSecretBytes, whId, oldTs),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(replayedRes, { ok: false, reason: 'timestamp_out_of_window' });

  // 6. Wrong signing key -> invalid_signature
  const wrongKeySig = await sign(
    hardBounceBody,
    new TextEncoder().encode('wrong-secret-key-bytes-32-bytes!'),
  );
  const wrongKeyRes = await verifyBirdEmailWebhook({
    rawBody: hardBounceBody,
    headers: new Headers({
      'webhook-id': whId,
      'webhook-timestamp': ts,
      'webhook-signature': wrongKeySig,
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(wrongKeyRes, { ok: false, reason: 'invalid_signature' });
});

Deno.test('smtp: STARTTLS buffer discard, Bcc isolation, smuggling defense, all-or-nothing RCPT, and terminator ambiguity', async () => {
  // 1. Happy path with STARTTLS + pre-TLS injected tail discarded + Bcc excluded from DATA + Content-Language
  const mock = createMockSmtpConnector({
    preTlsInjectedTail: '250 INJECTED_PLAINTEXT_COMMAND\r\n',
  });
  const smtp = createSmtpEmailTransport({
    host: 'eu1.smtp.bird.com',
    port: 587,
    security: 'starttls',
    auth: { username: 'bird-user', password: { kind: 'env', name: 'SMTP_PASS' } },
    secrets: TEST_SECRETS,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    connector: mock.connector,
  });

  const ok = await smtp.send({
    idempotencyKey: 'smtp-key-1',
    from: { email: 'billing@acme.example', name: 'Acme — Facturation' },
    to: [{ email: 'alice@example.org' }],
    bcc: [{ email: 'hidden-audit@example.org' }],
    subject: 'Facture №42',
    text: 'Line 1\n.\nSmuggle attempt\rLine 3',
    locale: 'fr-CH',
  });

  assertEquals(ok.status, 'provider_accepted');
  assertEquals(mock.tlsUpgraded.value, true);
  // Fresh EHLO issued after STARTTLS
  assertEquals(mock.receivedCommands.filter((c) => c.startsWith('EHLO ')).length, 2);
  // Bcc present in RCPT TO, NEVER in DATA headers!
  assertEquals(mock.receivedCommands.includes('RCPT TO:<hidden-audit@example.org>'), true);
  assertEquals(mock.receivedData.value.includes('hidden-audit@example.org'), false);
  // Content-Language emitted from locale
  assertEquals(mock.receivedData.value.includes('Content-Language: fr-CH'), true);
  // Leading '.' line escaped by quoted-printable ('=2E') -> zero bare CRLF.CRLF smuggling!
  assertEquals(mock.receivedData.value.includes('\r\n.\r\n'), false);

  // 2. All-or-nothing RCPT refusal sends RSET and aborts before DATA
  const mockRcpt = createMockSmtpConnector({ rcptFailureAtIndex: 1 });
  const smtpRcpt = createSmtpEmailTransport({
    host: 'eu1.smtp.bird.com',
    port: 587,
    security: 'starttls',
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    connector: mockRcpt.connector,
  });
  const rFail = await smtpRcpt.send({
    idempotencyKey: 'smtp-key-2',
    from: { email: 'billing@acme.example' },
    to: [{ email: 'ok@example.org' }, { email: 'bad@example.org' }],
    subject: 'Multi',
    text: 'Hi',
  });
  assertEquals(rFail.status, 'failed');
  if (rFail.status === 'failed') {
    assertEquals(rFail.preHandoff, true);
    assertEquals(rFail.smtpCode, 550);
  }
  assertEquals(mockRcpt.receivedCommands.includes('RSET'), true);
  assertEquals(mockRcpt.receivedCommands.includes('DATA'), false);

  // 3. Disconnect BEFORE terminator -> network_pre_handoff (preHandoff: true)
  const mockPre = createMockSmtpConnector({ disconnectBeforeTerminator: true });
  const smtpPre = createSmtpEmailTransport({
    host: 'eu1.smtp.bird.com',
    port: 587,
    security: 'starttls',
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    connector: mockPre.connector,
  });
  const oPre = await smtpPre.send({
    idempotencyKey: 'smtp-key-3',
    from: { email: 'billing@acme.example' },
    to: [{ email: 'alice@example.org' }],
    subject: 'Hi',
    text: 'Body',
  });
  assertEquals(oPre.status, 'transient_error');
  if (oPre.status === 'transient_error') assertEquals(oPre.reasonCode, 'network_pre_handoff');

  // 4. Disconnect AFTER terminator -> ambiguous (smtp_post_data_disconnect + clientMessageId)
  const mockPost = createMockSmtpConnector({ disconnectAfterTerminator: true });
  const smtpPost = createSmtpEmailTransport({
    host: 'eu1.smtp.bird.com',
    port: 587,
    security: 'starttls',
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
    connector: mockPost.connector,
  });
  const oPost = await smtpPost.send({
    idempotencyKey: 'smtp-key-4',
    from: { email: 'billing@acme.example' },
    to: [{ email: 'alice@example.org' }],
    subject: 'Hi',
    text: 'Body',
  });
  assertEquals(oPost.status, 'ambiguous');
  if (oPost.status === 'ambiguous') {
    assertEquals(oPost.reasonCode, 'smtp_post_data_disconnect');
    assertEquals(oPost.retryPolicy, 'manual_or_webhook_only');
    assertMatch(oPost.clientMessageId ?? '', /^<[0-9a-f]{32}@acme\.example>$/);
  }
});

Deno.test('smtp: real TCP loopback round-trip via createLoopbackSmtpEmailTransport', async () => {
  const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
  const port = (listener.addr as Deno.NetAddr).port;
  let capturedBody = '';
  const serverDone = (async () => {
    const conn = await listener.accept();
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const write = (s: string) => conn.write(enc.encode(s));
    await write('220 localhost ESMTP\r\n');
    const buf = new Uint8Array(8192);
    let inData = false;
    let acc = '';
    while (true) {
      const n = await conn.read(buf);
      if (n === null) break;
      const chunk = dec.decode(buf.subarray(0, n));
      if (inData) {
        acc += chunk;
        if (acc.endsWith('\r\n.\r\n')) {
          capturedBody = acc;
          inData = false;
          await write('250 OK\r\n');
        }
        continue;
      }
      const cmd = chunk.trim().toUpperCase();
      if (cmd.startsWith('EHLO')) await write('250 localhost\r\n');
      else if (cmd.startsWith('MAIL FROM:')) await write('250 OK\r\n');
      else if (cmd.startsWith('RCPT TO:')) await write('250 OK\r\n');
      else if (cmd === 'DATA') {
        inData = true;
        await write('354 Go ahead\r\n');
      } else if (cmd === 'QUIT') {
        await write('221 Bye\r\n');
        break;
      }
    }
    conn.close();
    listener.close();
  })();

  const loopback = createLoopbackSmtpEmailTransport({
    host: '127.0.0.1',
    port,
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
  });
  const res = await loopback.send({
    idempotencyKey: 'loopback-1',
    from: { email: 'billing@acme.example' },
    to: [{ email: 'user@example.org' }],
    subject: 'Loopback test',
    text: 'Plain text',
    html: '<p>HTML text</p>',
    attachments: [{
      filename: 'inv.txt',
      contentType: 'text/plain',
      content: new TextEncoder().encode('PDF'),
    }],
  });
  await serverDone;
  assertEquals(res.status, 'provider_accepted');
  assertEquals(capturedBody.includes('multipart/mixed'), true);
  assertEquals(capturedBody.includes('multipart/alternative'), true);
  assertEquals(capturedBody.includes('filename="inv.txt"'), true);
});

Deno.test('webhooks: Resend Svix verification, bounce subtype, multi-recipient attribution & keyed HMAC digest', async () => {
  const svixId = 'msg_svix_1';
  const ts = String(Math.floor(FIXED_NOW.epochMilliseconds / 1_000));
  const rawSecretBytes = new TextEncoder().encode('super-secret-svix-key-32-bytes!!');
  const sign = async (body: string): Promise<string> => {
    const key = await crypto.subtle.importKey(
      'raw',
      rawSecretBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`${svixId}.${ts}.${body}`),
    );
    return `v1,${uint8ArrayToBase64(new Uint8Array(sig))}`;
  };

  // 1. Single-recipient Permanent bounce -> bounced_hard + exact keyed HMAC digest
  const hardBody = JSON.stringify({
    type: 'email.bounced',
    created_at: '2026-12-14T11:59:50Z',
    data: {
      email_id: 're_999',
      to: ['Alice@Example.ORG'],
      bounce: { type: 'Permanent', subType: 'Suppressed' },
    },
  });
  const hardRes = await verifyResendWebhook({
    rawBody: hardBody,
    headers: new Headers({
      'svix-id': svixId,
      'svix-timestamp': ts,
      'svix-signature': await sign(hardBody),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(hardRes.ok, true);
  if (hardRes.ok) {
    assertEquals(hardRes.events.length, 1);
    assertEquals(hardRes.events[0]!.type, 'bounced_hard');
    assertEquals(hardRes.events[0]!.recipientAttribution, 'exact');
    const expectedDigest = await digestEmailAddress(
      'alice@example.org',
      'pepper-32-bytes-minimum-random-secret-key',
    );
    assertEquals(hardRes.events[0]!.recipientDigest, expectedDigest);
  }

  // 2. Multi-recipient bounce without bounce.recipient -> ambiguous_multi_recipient (no innocent suppression!)
  const multiBody = JSON.stringify({
    type: 'email.bounced',
    created_at: '2026-12-14T11:59:50Z',
    data: {
      email_id: 're_1000',
      to: ['a@example.org', 'b@example.org'],
      bounce: { type: 'Transient' },
    },
  });
  const multiRes = await verifyResendWebhook({
    rawBody: multiBody,
    headers: new Headers({
      'svix-id': svixId,
      'svix-timestamp': ts,
      'svix-signature': await sign(multiBody),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(multiRes.ok, true);
  if (multiRes.ok) {
    assertEquals(multiRes.events[0]!.type, 'bounced_soft');
    assertEquals(multiRes.events[0]!.recipientAttribution, 'ambiguous_multi_recipient');
    assertEquals(multiRes.events[0]!.recipientDigest, undefined);
  }

  // 3. Stale timestamp rejected
  const staleRes = await verifyResendWebhook({
    rawBody: hardBody,
    headers: new Headers({
      'svix-id': svixId,
      'svix-timestamp': String(Number(ts) - 600),
      'svix-signature': await sign(hardBody),
    }),
    secret: { kind: 'env', name: 'WEBHOOK_SECRET' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: TEST_SECRETS,
    now: FIXED_NOW,
  });
  assertEquals(staleRes, { ok: false, reason: 'timestamp_out_of_window' });
});

Deno.test('routing & recovery: tenant router invalidate(), route mismatch, and pure planTransportRecovery', async () => {
  let resolveCount = 0;
  const t1 = createCapturingEmailTransport({
    provider: 'cap-a',
    routeIdentity: 'cap-a:r1',
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
  });
  const t2 = createCapturingEmailTransport({
    provider: 'cap-b',
    routeIdentity: 'cap-b:r2',
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
  });
  const router = createTenantEmailRouter({
    resolve: () => {
      resolveCount += 1;
      return resolveCount === 1 ? t1 : t2;
    },
    clock: FIXED_CLOCK,
    cacheTtlMs: 60_000,
  });

  const o1 = await router.send({
    tenantKey: 'tenant_1',
    idempotencyKey: 'rt-1',
    from: { email: 'a@acme.example' },
    to: [{ email: 'u@example.org' }],
    subject: 'Hi',
    text: '1',
  });
  assertEquals(o1.provider, 'cap-a');

  // Cached hit before invalidation
  const o2 = await router.send({
    tenantKey: 'tenant_1',
    idempotencyKey: 'rt-2',
    from: { email: 'a@acme.example' },
    to: [{ email: 'u@example.org' }],
    subject: 'Hi',
    text: '2',
  });
  assertEquals(o2.provider, 'cap-a');
  assertEquals(resolveCount, 1);

  // Explicit invalidate evicts immediately
  router.invalidate('tenant_1');
  const o3 = await router.send({
    tenantKey: 'tenant_1',
    idempotencyKey: 'rt-3',
    from: { email: 'a@acme.example' },
    to: [{ email: 'u@example.org' }],
    subject: 'Hi',
    text: '3',
  });
  assertEquals(o3.provider, 'cap-b');
  assertEquals(resolveCount, 2);

  // Route mismatch fails closed on getMessageStatus
  const mismatch = await router.getMessageStatus({
    tenantKey: 'tenant_1',
    provider: 'cap-a',
    providerMessageId: 'cap_1',
  });
  assertEquals(mismatch.status, 'unknown');
  assertEquals(mismatch.reasonCode, 'route_mismatch');

  // Pure planTransportRecovery: 402 wallet hold does NOT consume retryBudgetUsed
  const holdDecision = planTransportRecovery(
    {
      status: 'transient_error',
      provider: 'bird',
      routeIdentity: 'bird:eu1:1',
      reasonCode: 'wallet_exhausted',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: true,
      holdScope: 'tenant_provider',
    },
    { retryBudgetUsed: 0, maxAttempts: 3 },
    FIXED_NOW,
  );
  assertEquals(holdDecision.action, 'hold_tenant_provider');
  if (holdDecision.action === 'hold_tenant_provider') {
    assertEquals(holdDecision.consumeRetryBudget, false);
  }

  // Ambiguous route mismatch -> quarantine_ambiguous (NEVER fails over)
  const routeDrift = planTransportRecovery(
    {
      status: 'ambiguous',
      provider: 'resend',
      routeIdentity: 'resend:new-acct',
      idempotencyKey: 'k1',
      reasonCode: 'http_5xx',
      preHandoff: false,
      retryPolicy: 'same_idempotency_key_only',
      idempotencyWindow: Temporal.Duration.from({ hours: 24 }),
    },
    {
      retryBudgetUsed: 0,
      maxAttempts: 3,
      allowAmbiguousRetry: true,
      pinnedRouteIdentity: 'resend:old-acct',
    },
    FIXED_NOW,
  );
  assertEquals(routeDrift.action, 'quarantine_ambiguous');
  if (routeDrift.action === 'quarantine_ambiguous') {
    assertEquals(routeDrift.quarantineReason, 'route_identity_mismatch');
  }

  // Ambiguous within 24h window with matching route & fingerprint -> retry_after (same key)
  const retrySafe = planTransportRecovery(
    {
      status: 'ambiguous',
      provider: 'resend',
      routeIdentity: 'resend:acct1',
      idempotencyKey: 'k1',
      reasonCode: 'http_5xx',
      preHandoff: false,
      retryPolicy: 'same_idempotency_key_only',
      idempotencyWindow: Temporal.Duration.from({ hours: 24 }),
    },
    {
      retryBudgetUsed: 0,
      maxAttempts: 3,
      allowAmbiguousRetry: true,
      pinnedRouteIdentity: 'resend:acct1',
      pinnedRequestFingerprint: 'fp1',
      currentRequestFingerprint: 'fp1',
      firstHandoffAt: FIXED_NOW,
    },
    FIXED_NOW,
  );
  assertEquals(retrySafe.action, 'retry_after');

  // Standalone resilience wrapper paces 429 cleanly
  const capResilient = createCapturingEmailTransport({
    verifiedFromDomains: ['acme.example'],
    clock: FIXED_CLOCK,
  });
  capResilient.queueNextOutcome({
    status: 'transient_error',
    provider: 'capturing',
    routeIdentity: capResilient.routeIdentity,
    reasonCode: 'rate_limited',
    preHandoff: true,
    rejectedBy: 'provider',
    retryable: true,
    retryAfter: Temporal.Duration.from({ seconds: 10 }),
  });
  const resilient = withEmailTransportResilience(capResilient, { clock: FIXED_CLOCK });
  const r1 = await resilient.send({
    idempotencyKey: 'res-1',
    from: { email: 'a@acme.example' },
    to: [{ email: 'u@example.org' }],
    subject: 'Hi',
    text: '1',
  });
  assertEquals(r1.status, 'transient_error');
  const r2 = await resilient.send({
    idempotencyKey: 'res-2',
    from: { email: 'a@acme.example' },
    to: [{ email: 'u@example.org' }],
    subject: 'Hi',
    text: '2',
  });
  assertEquals(r2.status, 'transient_error');
  if (r2.status === 'transient_error') assertEquals(r2.rejectedBy, 'local');

  // Direct validation sanity checks
  assertEquals(normalizeEmailAddress(' Alice@Acme.Example '), 'alice@acme.example');
  assertEquals(validateEmailAddress('bad@domain.invalid').valid, false);
  assertEquals(validateEmailHeaders({ 'X-Ok': '1', 'x-ok': '2' }).valid, false);
  const envCheck = await validateEmailMessagePreHandoff(
    {
      idempotencyKey: 'mime-1',
      from: { email: 'a@acme.example' },
      to: [{ email: 'b@example.org' }],
      subject: 'Hello',
      text: 'Body',
    },
    {
      provider: 'test',
      routeIdentity: 'test:1',
      now: FIXED_NOW,
      verifiedFromDomains: ['acme.example'],
    },
  );
  assertEquals(envCheck.ok, true);
  if (envCheck.ok) {
    const built = await buildRfc5322MimeMessage({ envelope: envCheck.envelope, now: FIXED_NOW });
    assertMatch(built.messageId, /^<[0-9a-f]{32}@acme\.example>$/);
  }
  await assertRejects(() => TEST_SECRETS.resolve({ kind: 'env', name: 'DOES_NOT_EXIST' }));
});
