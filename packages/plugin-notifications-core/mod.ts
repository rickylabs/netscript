/**
 * @module @netscript/plugin-notifications-core
 *
 * Curated root entrypoint (`<= 20` exports per Architecture Doctrine F-5).
 *
 * For browser-only bundles, import `@netscript/plugin-notifications-core/contract` or
 * `@netscript/plugin-notifications-core/sdk`. For server-only orchestration, import
 * `@netscript/plugin-notifications-core/server`.
 */

export {
  defineNotificationContract,
  defineNotificationKind,
  type NotificationContract,
  NotificationContractError,
  type NotificationKindDef,
} from './src/contract/mod.ts';

export {
  computeClampedPushTtl,
  type DeliveryOutcome,
  type DeliveryWindowSchedule,
  evaluateDeliveryWindow,
  parseRetryAfter,
  type PushProjection,
  resolveImmutableDeadline,
} from './src/domain/delivery/mod.ts';

export {
  DEFAULT_TENANT_KEY,
  normalizeTenantKey,
  type NotificationBindingRecord,
  type PushEndpointRecord,
} from './src/domain/target/mod.ts';

export {
  createSystemNotificationClock,
  type PushProviderAdapter,
  type RegisteredPushProvider,
  registerPushProvider,
} from './src/ports/providers/mod.ts';
