/**
 * Test-only loopback FCM HTTP v1 provider factory for local integration tests.
 *
 * Intentionally separated from `@netscript/push-fcm` so production callers always dial Google's
 * hardcoded HTTPS OAuth2 and FCM HTTP v1 origins.
 *
 * @module
 */

import type { RegisteredPushProvider } from '@netscript/plugin-notifications-core/ports/providers';
import { buildFcmProvider, type CreateFcmProviderOptions } from '../adapters/fcm.ts';

/** Options constructing a loopback test FCM provider. */
export interface CreateTestFcmProviderOptions extends CreateFcmProviderOptions {
  /** Local loopback FCM API base URL (e.g. `http://127.0.0.1:<port>`). */
  readonly apiBaseUrl: string;
  /** Local loopback OAuth2 token URL (e.g. `http://127.0.0.1:<port>/token`). */
  readonly tokenUrl: string;
}

/** Create a test-only FCM provider wired to local mock OAuth2 and FCM HTTP v1 endpoints. */
export function createTestFcmProvider(
  options: CreateTestFcmProviderOptions,
): RegisteredPushProvider {
  const { apiBaseUrl, tokenUrl, ...rest } = options;
  return buildFcmProvider({
    ...rest,
    __testApiBaseUrl: apiBaseUrl,
    __testTokenUrl: tokenUrl,
  });
}
