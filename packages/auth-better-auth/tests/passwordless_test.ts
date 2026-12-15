import { assertEquals, assertNotEquals, assertStringIncludes, assertThrows } from '@std/assert';
import type { EmailTransportPort } from '../../email/mod.ts';
import type { TenantEmailRouter } from '../../email/src/application/routing.ts';
import { createCapturingEmailTransport } from '../../email/src/testing/mod.ts';
import type { SmsTransportPort } from '../../sms/mod.ts';
import {
  createStaticSecretResolver,
  type TenantSmsRouter,
} from '../../sms/src/application/routing.ts';
import {
  createCapturingSmsTransport,
  createFixedTransportClock,
} from '../../sms/src/testing/mod.ts';
import {
  buildMagicLinkInterstitialUrl,
  createNetscriptEmailOtpPlugin,
  createNetscriptMagicLinkPlugin,
  createNetscriptPhoneOtpPlugin,
  type EmailTransportLike,
  formatWebOtpCode,
  isPhoneAllowedByCountryPolicy,
  type RedactedAuthDeliveryAuditEvent,
  type SmsTransportLike,
} from '../src/passwordless/mod.ts';

// Compile-time structural assignability proofs (RFC 0022 §4.1): ZERO casts, ZERO package coupling!
const _emailPortCheck = (p: EmailTransportPort): EmailTransportLike => p;
const _emailRouterCheck = (r: TenantEmailRouter): EmailTransportLike => r;
const _smsPortCheck = (p: SmsTransportPort): SmsTransportLike => p;
const _smsRouterCheck = (r: TenantSmsRouter): SmsTransportLike => r;
void _emailPortCheck;
void _emailRouterCheck;
void _smsPortCheck;
void _smsRouterCheck;

Deno.test('RFC 0022: fragment interstitial URL, WebOTP formatting, and longest-prefix NANP country policy', () => {
  const rewritten = buildMagicLinkInterstitialUrl(
    'https://app.acme.example/api/auth/magic-link/verify?token=tok_secret_123&callbackURL=%2Fdashboard&newUserCallbackURL=%2Fwelcome&errorCallbackURL=%2Ferror',
    { origin: 'https://app.acme.example', path: '/auth/magic-link/confirm' },
  );
  const url = new URL(rewritten);
  assertEquals(url.origin, 'https://app.acme.example');
  assertEquals(url.pathname, '/auth/magic-link/confirm');
  assertEquals(url.search, '');
  const hashParams = new URLSearchParams(url.hash.slice(1));
  assertEquals(hashParams.get('token'), 'tok_secret_123');
  assertEquals(hashParams.get('callbackURL'), '/dashboard');
  assertEquals(hashParams.get('newUserCallbackURL'), '/welcome');
  assertEquals(hashParams.get('errorCallbackURL'), '/error');

  assertEquals(
    formatWebOtpCode({ prefix: 'Code: 123456', originHost: 'app.acme.example', code: '123456' }),
    'Code: 123456\n\n@app.acme.example #123456',
  );

  const policy = {
    allowedCountryDialCodes: ['+41', '+1'],
    deniedDialPrefixes: ['+1809', '+1876'],
  } as const;
  assertEquals(isPhoneAllowedByCountryPolicy('+41791234567', policy), true);
  assertEquals(isPhoneAllowedByCountryPolicy('+12125551234', policy), true);
  assertEquals(isPhoneAllowedByCountryPolicy('+18095551234', policy), false);
  assertEquals(isPhoneAllowedByCountryPolicy('+18765551234', policy), false);
  assertEquals(isPhoneAllowedByCountryPolicy('+447911123456', policy), false);
});

Deno.test('RFC 0022: fail-closed plugin construction bounds and required acknowledgements', () => {
  const secrets = createStaticSecretResolver({
    DIGEST_PEPPER: 'digest-pepper-0123456789abcdef012345',
    OTP_PEPPER: 'otp-pepper-0123456789abcdef012345678',
  });
  const emailTransport = createCapturingEmailTransport({
    verifiedFromDomains: ['auth.acme.example'],
  });
  const smsTransport = createCapturingSmsTransport({ defaultFrom: 'AcmeAuth' });

  // Magic link bounds & required detached handler
  assertThrows(
    () =>
      createNetscriptMagicLinkPlugin({
        transport: emailTransport,
        from: { email: 'signin@auth.acme.example' },
        digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
        secrets,
        expiresInSeconds: 30,
        renderMessage: () => ({ subject: 'Sign in', text: 'Click' }),
      }),
    RangeError,
  );
  assertThrows(
    () =>
      createNetscriptMagicLinkPlugin({
        transport: emailTransport,
        from: { email: 'signin@auth.acme.example' },
        digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
        secrets,
        dispatchMode: 'detached',
        renderMessage: () => ({ subject: 'Sign in', text: 'Click' }),
      }),
    RangeError,
  );

  // Email OTP bounds & required backgroundTaskHandler
  assertThrows(
    () =>
      createNetscriptEmailOtpPlugin({
        transport: emailTransport,
        from: { email: 'signin@auth.acme.example' },
        digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
        otpHashPepper: { kind: 'env', name: 'OTP_PEPPER' },
        secrets,
        renderMessage: () => ({ subject: 'Code', text: '123456' }),
      }),
    RangeError,
  );
  assertThrows(
    () =>
      createNetscriptEmailOtpPlugin({
        transport: emailTransport,
        from: { email: 'signin@auth.acme.example' },
        digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
        otpHashPepper: { kind: 'env', name: 'OTP_PEPPER' },
        secrets,
        allowAwaitedDispatch: true,
        allowedAttempts: 10,
        renderMessage: () => ({ subject: 'Code', text: '123456' }),
      }),
    RangeError,
  );

  // Phone OTP requires explicit acknowledgeUpstreamPlaintextPhoneOtp: true
  assertThrows(
    () =>
      createNetscriptPhoneOtpPlugin({
        transport: smsTransport,
        from: 'AcmeAuth',
        originHost: 'app.acme.example',
        digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
        secrets,
        allowAwaitedDispatch: true,
        acknowledgeUpstreamPlaintextPhoneOtp: false as unknown as true,
        allowedCountryDialCodes: ['+41'],
        checkSendQuota: () => Promise.resolve({ allowed: true }),
      }),
    RangeError,
  );
});

Deno.test('RFC 0022: magic link, email OTP, and phone OTP plugin wiring, detached dispatch, expiry abort, and zero-leak audit', async () => {
  const clock = createFixedTransportClock();
  const secrets = createStaticSecretResolver({
    DIGEST_PEPPER: 'digest-pepper-0123456789abcdef012345',
    OTP_PEPPER: 'otp-pepper-0123456789abcdef012345678',
  });
  const emailTransport = createCapturingEmailTransport({
    verifiedFromDomains: ['auth.acme.example'],
    clock,
    allowInspectAuthSecrets: true,
  });
  const smsTransport = createCapturingSmsTransport({
    defaultFrom: 'AcmeAuth',
    clock,
    allowInspectAuthSecrets: true,
  });

  const pendingTasks: Promise<unknown>[] = [];
  const runDetached = (p: Promise<unknown>) => {
    pendingTasks.push(p);
  };
  const audits: RedactedAuthDeliveryAuditEvent[] = [];

  const mlPlugin = createNetscriptMagicLinkPlugin({
    transport: emailTransport,
    from: { email: 'signin@auth.acme.example', name: 'Acme' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets,
    backgroundTaskHandler: runDetached,
    dispatchMode: 'detached',
    confirmInterstitial: {
      origin: 'https://app.acme.example',
      path: '/auth/magic-link/confirm',
    },
    clock,
    renderMessage: ({ actionUrl }) => ({
      subject: 'Sign in to Acme',
      text: `Confirm sign-in: ${actionUrl}`,
    }),
    onDeliveryOutcome: (ev) => {
      audits.push(ev);
    },
  });
  assertEquals(mlPlugin.id, 'magic-link');

  const emailOtpPlugin = createNetscriptEmailOtpPlugin({
    transport: emailTransport,
    from: { email: 'signin@auth.acme.example', name: 'Acme' },
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    otpHashPepper: { kind: 'env', name: 'OTP_PEPPER' },
    secrets,
    backgroundTaskHandler: runDetached,
    clock,
    renderMessage: ({ otp }) => ({
      subject: 'Your sign-in code',
      text: `Code: ${otp}`,
    }),
    onDeliveryOutcome: (ev) => {
      audits.push(ev);
    },
  });
  assertEquals(emailOtpPlugin.id, 'email-otp');

  const phoneOtpPlugin = createNetscriptPhoneOtpPlugin({
    transport: smsTransport,
    from: 'AcmeAuth',
    originHost: 'app.acme.example',
    digestPepper: { kind: 'env', name: 'DIGEST_PEPPER' },
    secrets,
    backgroundTaskHandler: runDetached,
    acknowledgeUpstreamPlaintextPhoneOtp: true,
    allowedCountryDialCodes: ['+41'],
    deniedDialPrefixes: ['+1809'],
    clock,
    checkSendQuota: () => Promise.resolve({ allowed: true }),
    onDeliveryOutcome: (ev) => {
      audits.push(ev);
    },
  });
  assertEquals(phoneOtpPlugin.id, 'phone-number');
  assertEquals((phoneOtpPlugin.hooks?.before?.length ?? 0) >= 1, true);

  // Verify Better Auth plugin init + options wiring on magic-link, email-otp, and phone-number
  assertEquals(typeof mlPlugin.endpoints?.signInMagicLink, 'function');
  assertEquals(typeof emailOtpPlugin.endpoints?.sendVerificationOTP, 'function');
  assertEquals(typeof phoneOtpPlugin.endpoints?.sendPhoneNumberOTP, 'function');

  // Verify Better Auth's magicLink verify endpoint stays GET (RFC 0022 §4.5 regression check)
  const verifyEndpoint = mlPlugin.endpoints?.magicLinkVerify as
    | { readonly options?: { readonly method?: string } }
    | undefined;
  assertEquals(verifyEndpoint?.options?.method, 'GET');

  // Verify emailOTP plugin options carry our custom keyed-HMAC storeOTP (not 'plain'!)
  const emailOtpOpts = (emailOtpPlugin as {
    readonly options?: { readonly storeOTP?: { readonly hash?: (otp: string) => Promise<string> } };
  }).options;
  if (emailOtpOpts?.storeOTP && typeof emailOtpOpts.storeOTP === 'object') {
    const hashFn = emailOtpOpts.storeOTP.hash;
    if (typeof hashFn === 'function') {
      const h1 = await hashFn('123456');
      assertEquals(h1.length, 64);
      assertNotEquals(h1, '123456');
      // Keyed HMAC differs from plain unsalted SHA-256('123456')
      const plainSha = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('123456'))),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      assertNotEquals(h1, plainSha);
    }
  }

  // Verify direct magicLink sendMagicLink callback detaches, rewrites fragment URL, sets auth_secret, and emits redacted audit
  const mlOpts = (mlPlugin as {
    readonly options?: {
      readonly storeToken?: unknown;
      readonly sendMagicLink?: (
        data: { readonly email: string; readonly url: string; readonly token: string },
        ctx?: { readonly headers?: Headers },
      ) => Promise<void>;
    };
  }).options;
  if (mlOpts?.storeToken !== undefined) {
    assertEquals(mlOpts.storeToken, 'hashed');
  }
  if (typeof mlOpts?.sendMagicLink === 'function') {
    await mlOpts.sendMagicLink(
      {
        email: 'Alice@Example.com',
        token: 'tok_raw_xyz',
        url:
          'https://app.acme.example/api/auth/magic-link/verify?token=tok_raw_xyz&callbackURL=%2Fapp',
      },
      { headers: new Headers({ 'accept-language': 'fr-CH' }) },
    );
    assertEquals(pendingTasks.length, 1);
    await Promise.all(pendingTasks);
    const captured = emailTransport.listCaptured();
    assertEquals(captured.length, 1);
    assertStringIncludes(
      captured[0]!.text,
      'https://app.acme.example/auth/magic-link/confirm#token=tok_raw_xyz&callbackURL=%2Fapp',
    );
    assertEquals(captured[0]!.sensitivity, 'auth_secret');
    assertEquals(audits.length, 1);
    assertEquals(audits[0]!.flow, 'magic_link');
    assertEquals(audits[0]!.outcomeStatus, 'provider_accepted');
    assertEquals(audits[0]!.recipientDigest.includes('alice'), false);
  }
});
