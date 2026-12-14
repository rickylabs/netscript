import { assertEquals, assertExists } from '@std/assert';
import { createEnvSecretResolver } from '../src/application/routing.ts';
import type { EmailTransportOutcome, TransportClockPort } from '../src/domain/types.ts';
import {
  createCapturingEmailTransport,
  createInMemoryEmailAddressVerificationStore,
} from '../src/testing/mod.ts';
import { createEmailAddressVerifier } from '../src/verification/mod.ts';

const SECRETS = createEnvSecretResolver({
  env: {
    DIGEST_PEPPER: 'pepper-32-bytes-minimum-random-secret-key',
  },
});

Deno.test('verification: issue, confirm, stale superseding, cross-principal isolation, attempt cap, expiry, cancel, rate limit & failed send (#2916)', async () => {
  let now = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const clock: TransportClockPort = { now: () => now, monotonicMs: () => now.epochMilliseconds };

  const capture = createCapturingEmailTransport({
    verifiedFromDomains: ['acme.example'],
    allowInspectAuthSecrets: true,
    clock,
  });
  const store = createInMemoryEmailAddressVerificationStore();
  let lastRenderedCode = '';

  const verifier = createEmailAddressVerifier({
    transport: capture,
    store,
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: SECRETS,
    from: { email: 'verify@acme.example', name: 'Acme Security' },
    renderMessage: ({ code, expiresAt }) => {
      lastRenderedCode = code;
      return {
        subject: 'Confirm your email',
        text: `Code: ${code} (expires ${expiresAt.toString()})`,
      };
    },
    maxAttempts: 3,
    maxIssuesPerWindow: 4,
    ttlSeconds: 600,
    clock,
  });

  // 1. Issue delivers with sensitivity: 'auth_secret' and expiresAt
  const issued1 = await verifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    address: 'Admin@Customer.Example',
  });
  assertEquals(issued1.status, 'sent');
  const code1 = lastRenderedCode;
  assertEquals(code1.length, 6);
  const sent1 = capture.listCaptured()[0]!;
  assertEquals(sent1.sensitivity, 'auth_secret');
  assertEquals(sent1.to, ['admin@customer.example']);
  assertEquals(sent1.headers['Auto-Submitted'], 'auto-generated');

  // 2. Issuing a new code invalidates the stale code1
  const issued2 = await verifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    address: 'Admin@Customer.Example',
  });
  assertEquals(issued2.status, 'sent');
  const code2 = lastRenderedCode;
  const staleRes = await verifier.confirm({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    code: code1 === code2 ? '000000' : code1,
  });
  assertEquals(staleRes.status, 'wrong_code');

  // 3. Another principal cannot confirm user_1's code
  const otherPrincipalRes = await verifier.confirm({
    tenantKey: 'tenant_acme',
    principalId: 'user_2',
    code: code2,
  });
  assertEquals(otherPrincipalRes.status, 'expired');

  // 4. Confirming with the valid code returns verifiedAt + ownershipVersion and clears pending
  const ok = await verifier.confirm({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    code: code2,
  });
  assertEquals(ok.status, 'verified');
  if (ok.status === 'verified') {
    assertEquals(ok.address, 'admin@customer.example');
    assertEquals(ok.verifiedAt.toString(), now.toString());
    assertExists(ok.ownershipVersion);
  }
  // Re-using the same code fails cleanly
  const replay = await verifier.confirm({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    code: code2,
  });
  assertEquals(replay.status, 'expired');

  // 5. Attempt cap locks after maxAttempts (3)
  const issued3 = await verifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    address: 'admin@customer.example',
  });
  assertEquals(issued3.status, 'sent');
  assertEquals(
    await verifier.confirm({ tenantKey: 'tenant_acme', principalId: 'user_1', code: '999999' }),
    { status: 'wrong_code', attemptsRemaining: 2 },
  );
  assertEquals(
    await verifier.confirm({ tenantKey: 'tenant_acme', principalId: 'user_1', code: '888888' }),
    { status: 'wrong_code', attemptsRemaining: 1 },
  );
  assertEquals(
    await verifier.confirm({ tenantKey: 'tenant_acme', principalId: 'user_1', code: '777777' }),
    { status: 'locked' },
  );

  // 6. Expiry returns expired
  const issued4 = await verifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    address: 'admin@customer.example',
  });
  assertEquals(issued4.status, 'sent');
  const code4 = lastRenderedCode;
  now = now.add({ seconds: 601 });
  assertEquals(
    await verifier.confirm({ tenantKey: 'tenant_acme', principalId: 'user_1', code: code4 }),
    { status: 'expired' },
  );

  // 7. Rate limit enforces maxIssuesPerWindow (4 already used in 15m window -> 5th rate_limited)
  const rl = await verifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    address: 'admin@customer.example',
  });
  assertEquals(rl.status, 'rate_limited');

  // 8. Cancel clears pending code (e.g. address removed while pending)
  const issuedOther = await verifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_3',
    address: 'ops@customer.example',
  });
  assertEquals(issuedOther.status, 'sent');
  const codeOther = lastRenderedCode;
  await verifier.cancel({ tenantKey: 'tenant_acme', principalId: 'user_3' });
  assertEquals(
    await verifier.confirm({ tenantKey: 'tenant_acme', principalId: 'user_3', code: codeOther }),
    { status: 'expired' },
  );

  // 9. Definite send failure clears pending; ambiguous leaves pending valid without retrying
  let nextOutcome: EmailTransportOutcome = {
    status: 'failed',
    provider: 'stub',
    routeIdentity: 'stub:default',
    reasonCode: 'provider_rejected',
    preHandoff: true,
    rejectedBy: 'provider',
    retryable: false,
  };
  let sendCalls = 0;
  const stubVerifier = createEmailAddressVerifier({
    transport: {
      provider: 'stub',
      routeIdentity: 'stub:default',
      capabilities: { providerIdempotencyKey: true, statusReadback: false, signedWebhooks: false },
      send: () => {
        sendCalls += 1;
        return Promise.resolve(nextOutcome);
      },
      getMessageStatus: () =>
        Promise.resolve({ provider: 'stub', providerMessageId: 'x', status: 'unknown' }),
    },
    store,
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets: SECRETS,
    from: { email: 'verify@acme.example' },
    renderMessage: ({ code }) => {
      lastRenderedCode = code;
      return { subject: 'Verify', text: code };
    },
    clock,
  });

  const failedSend = await stubVerifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_fail',
    address: 'fail@customer.example',
  });
  assertEquals(failedSend.status, 'send_failed');
  assertEquals(await store.getPending('tenant_acme', 'user_fail'), undefined);

  nextOutcome = {
    status: 'ambiguous',
    provider: 'stub',
    routeIdentity: 'stub:default',
    idempotencyKey: 'k',
    reasonCode: 'response_timeout',
    preHandoff: false,
    retryPolicy: 'manual_or_webhook_only',
  };
  sendCalls = 0;
  const ambSend = await stubVerifier.issue({
    tenantKey: 'tenant_acme',
    principalId: 'user_amb',
    address: 'amb@customer.example',
  });
  assertEquals(ambSend.status, 'send_failed');
  assertEquals(sendCalls, 1); // Never auto-retried on ambiguous!
  const ambConfirm = await stubVerifier.confirm({
    tenantKey: 'tenant_acme',
    principalId: 'user_amb',
    code: lastRenderedCode,
  });
  assertEquals(ambConfirm.status, 'verified');
});
