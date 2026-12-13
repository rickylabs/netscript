/**
 * Delivery domain types, pure `Temporal` schedule/TTL engine, and `Retry-After` parser.
 *
 * @module
 */

export {
  computeClampedPushTtl,
  DEFAULT_PUSH_TTL_SECONDS,
  DEFAULT_SCHEDULE_HORIZON_DAYS,
  earliestInstant,
  evaluateDeliveryWindow,
  MAX_PROVIDER_TTL_SECONDS,
  resolveImmutableDeadline,
  validateRelativeTtlDuration,
} from './schedule.ts';

export { parseRetryAfter } from './retry-after.ts';

export type {
  ClosedInstantInterval,
  DeliveryFailureAttribution,
  DeliveryOptions,
  DeliveryOutcome,
  DeliveryWindowEvaluation,
  DeliveryWindowSchedule,
  InAppProjection,
  NotificationProjectionContext,
  PushProjection,
  PushUrgency,
  WeeklyWindowInterval,
} from './types.ts';
