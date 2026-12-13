/**
 * Test-only loopback Web Push provider factory for local integration tests.
 *
 * Intentionally separated from the production entrypoint (`@netscript/push-webpush`) so loopback
 * endpoints can never be enabled in production configs.
 *
 * @module
 */

import type { RegisteredPushProvider } from '@netscript/plugin-notifications-core/ports/providers';
import { buildWebPushProvider, type CreateWebPushProviderOptions } from '../adapters/webpush.ts';

/**
 * Create a test-only Web Push provider permitted to dial `http://127.0.0.1` / `localhost` mock
 * relays while still enforcing `redirect: 'error'`, full RFC 8291 encryption, and RFC 8292 VAPID.
 */
export function createTestWebPushProvider(
  options: CreateWebPushProviderOptions,
): RegisteredPushProvider {
  return buildWebPushProvider({ ...options, __allowTestLoopback: true });
}
