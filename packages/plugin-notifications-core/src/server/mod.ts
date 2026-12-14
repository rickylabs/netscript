/**
 * Server-only notifications orchestration: projections, action handlers, gateway, supervised
 * background processor, scoped KV circuit breaker, and redacted OpenTelemetry.
 *
 * @module
 */

export {
  defineNotificationActionHandlers,
  defineNotificationProjections,
  projectWireInboxItem,
  projectWireLedgerEntry,
  projectWirePreferences,
  projectWireTargetBinding,
  simulateNotificationWindow,
} from './projections.ts';
export type {
  NotificationActionContext,
  NotificationActionHandler,
  NotificationActionHandlersMap,
  NotificationActionResult,
  NotificationProjectionsMap,
  WireInboxItem,
  WireLedgerEntry,
  WirePreferencesDocument,
  WireSimulateWindowResult,
  WireTargetBinding,
} from './projections.ts';

export {
  createNotificationGateway,
  DEFAULT_MAX_BINDINGS_PER_CAPABILITY,
  DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
  NotificationIdempotencyConflictError,
} from './gateway.ts';
export type {
  CancelPendingPushInput,
  CancelPendingPushResult,
  CreateNotificationGatewayOptions,
  FindNotificationByIdempotencyKeyInput,
  FindNotificationByIdempotencyKeyResult,
  InboxEventPublisherPort,
  InvokeNotificationActionInput,
  InvokeNotificationActionResult,
  NotificationGateway,
  NotificationGatewaySurface,
  SendNotificationInput,
  SendNotificationReceipt,
  SendUnknownNotificationInput,
  SkippedPushBindingsSummary,
} from './gateway.ts';

export { createNotificationProcessor } from './processor.ts';
export type { CreateNotificationProcessorOptions, NotificationProcessor } from './processor.ts';
export {
  computeCanonicalAddressDigest,
  DEFAULT_WALLET_HOLD_MS,
  deriveProviderAccountId,
} from './address-channel-delivery.ts';

export { createKvCircuitBreaker } from './circuit-breaker.ts';
export type { CircuitBreakerConfig } from './circuit-breaker.ts';

export { createNotificationsTelemetry } from './telemetry.ts';
export type { NotificationsTelemetry } from './telemetry.ts';
