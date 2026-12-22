import {
  type CronExpression,
  DEFAULT_TRIGGER_DURABILITY_TIER,
  type ScheduledTriggerDefinition,
  type ScheduledTriggerPayload,
  type ScheduledTriggerSpec,
  type TriggerCircuitBreakerSpec,
  type TriggerConcurrencySpec,
  type TriggerContext,
  type TriggerDeduplicationSpec,
  type TriggerEvent,
  type TriggerHandler,
  type TriggerId,
  type TriggerRetryPolicy,
  TriggersError,
} from '../domain/mod.ts';

/** Scheduled trigger handler signature used by `defineScheduledTrigger`. */
export type ScheduledTriggerHandler = TriggerHandler<
  TriggerEvent<'scheduled', ScheduledTriggerPayload>,
  TriggerContext
>;

/** Scheduled trigger definition fields accepted by `defineScheduledTrigger`. */
export type DefineScheduledTriggerSpec<TId extends string = string> =
  & Readonly<{
    id: TId;
    name?: string;
    enabled?: boolean;
    retry?: TriggerRetryPolicy;
    concurrency?: TriggerConcurrencySpec;
    circuitBreaker?: TriggerCircuitBreakerSpec;
    deduplication?: TriggerDeduplicationSpec;
    description?: string;
    tags?: readonly string[];
    metadata?: Readonly<Record<string, unknown>>;
  }>
  & ScheduledTriggerSpec;

/**
 * Define a scheduled trigger from a handler and static cron spec.
 *
 * @param handler - Handler invoked when the scheduler emits a trigger event.
 * @param spec - Static schedule metadata discovered by the walker.
 * @returns Frozen scheduled trigger definition.
 */
export function defineScheduledTrigger<TId extends string>(
  handler: ScheduledTriggerHandler,
  spec: DefineScheduledTriggerSpec<TId>,
): ScheduledTriggerDefinition<
  TId,
  TriggerEvent<'scheduled', ScheduledTriggerPayload>,
  TriggerContext
> {
  assertNonEmpty(spec.id, 'Scheduled trigger id is required.');
  assertNonEmpty(spec.cron, 'Scheduled trigger cron expression is required.');
  if (
    spec.concurrency && (!Number.isInteger(spec.concurrency.limit) || spec.concurrency.limit < 1)
  ) {
    throw TriggersError.validationFailed('Trigger concurrency limit must be a positive integer.');
  }
  return Object.freeze({
    id: spec.id as TriggerId<TId>,
    kind: 'scheduled',
    name: spec.name,
    enabled: spec.enabled,
    durability: DEFAULT_TRIGGER_DURABILITY_TIER,
    handler,
    cron: spec.cron as CronExpression,
    timezone: spec.timezone,
    retry: spec.retry ? Object.freeze({ ...spec.retry }) : undefined,
    concurrency: spec.concurrency ? Object.freeze({ ...spec.concurrency }) : undefined,
    circuitBreaker: spec.circuitBreaker ? Object.freeze({ ...spec.circuitBreaker }) : undefined,
    deduplication: spec.deduplication ? Object.freeze({ ...spec.deduplication }) : undefined,
    description: spec.description,
    tags: spec.tags ? Object.freeze([...spec.tags]) : undefined,
    metadata: spec.metadata ? Object.freeze({ ...spec.metadata }) : undefined,
  });
}

function assertNonEmpty(value: string, message: string): void {
  if (value.trim().length === 0) {
    throw TriggersError.validationFailed(message);
  }
}
