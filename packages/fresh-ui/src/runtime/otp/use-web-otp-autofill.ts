/**
 * Progressive-enhancement WebOTP autofill hook for `@netscript/fresh-ui/interactive`
 * (RFC 0022 §4.4).
 *
 * Pairs cleanly with `<InputOTP />` (`autoComplete="one-time-code"`): on Android Chrome in a
 * secure HTTPS context, requests the incoming domain-bound `@host #code` SMS via
 * `navigator.credentials.get({ otp: { transport: ['sms'] }, signal })` and invokes `onCode` with
 * the sanitized numeric code. No-ops cleanly during SSR, on non-secure origins, Desktop, Firefox,
 * and Safari (where iOS/macOS Safari natively autofills `<InputOTP />`).
 *
 * Embedded iframes require `Permissions-Policy: otp-credentials=(self)`.
 *
 * @module
 */

import { useEffect, useRef } from 'preact/hooks';

/** Options accepted by {@linkcode useWebOtpAutofill}. */
export interface UseWebOtpAutofillOptions {
  /** Enable listening when an OTP input is mounted and awaiting a code (default `true`). */
  readonly enabled?: boolean;
  /** Invoked with the sanitized numeric OTP code delivered by WebOTP (stored in a ref so inline closures never restart the request). */
  readonly onCode: (code: string) => void;
  /** Optional external AbortSignal to cancel the credential request early. */
  readonly signal?: AbortSignal;
}

interface OtpCredentialResult {
  readonly code?: unknown;
}

/**
 * Listen for an incoming domain-bound SMS OTP via the browser WebOTP API when available.
 */
export function useWebOtpAutofill(options: UseWebOtpAutofillOptions): void {
  const { enabled = true, onCode, signal } = options;
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!enabled) return;
    if (signal?.aborted) return;

    const isSecure = Reflect.get(globalThis, 'isSecureContext') === true;
    const hasOtpCredential = Reflect.get(globalThis, 'OTPCredential') !== undefined;
    const nav = Reflect.get(globalThis, 'navigator');
    const credentials = typeof nav === 'object' && nav !== null
      ? Reflect.get(nav, 'credentials')
      : undefined;
    const getCredential = typeof credentials === 'object' && credentials !== null
      ? Reflect.get(credentials, 'get')
      : undefined;

    if (!isSecure || !hasOtpCredential || typeof getCredential !== 'function') {
      return;
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    let active = true;
    const requestPromise = (getCredential as (
      this: unknown,
      opts: unknown,
    ) => Promise<OtpCredentialResult | null>).call(credentials, {
      otp: { transport: ['sms'] },
      signal: controller.signal,
    });
    void Promise.resolve(requestPromise)
      .then((cred) => {
        if (!active || !cred || typeof cred.code !== 'string') return;
        const digits = cred.code.replace(/\D+/g, '');
        if (digits.length > 0) {
          onCodeRef.current(digits);
        }
      })
      .catch(() => {
        // Swallow AbortError, NotAllowedError, and unsupported-context rejections cleanly.
      });

    return () => {
      active = false;
      signal?.removeEventListener('abort', onExternalAbort);
      controller.abort();
    };
  }, [enabled, signal]);
}
