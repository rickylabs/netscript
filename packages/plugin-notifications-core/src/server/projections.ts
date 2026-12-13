/**
 * Server-only channel projection and action handler builders preserving per-kind payload and
 * per-action input types.
 *
 * @module
 */

import type {
  ActionInputOf,
  ActionsOfKind,
  KindNameOf,
  NotificationContract,
  PayloadOfKind,
} from '../contract/types.ts';
import type {
  InAppProjection,
  NotificationProjectionContext,
  PushProjection,
} from '../domain/delivery/types.ts';

/** Per-kind server-side channel projections map derived from a {@linkcode NotificationContract}. */
// deno-lint-ignore no-explicit-any
export type NotificationProjectionsMap<TContract extends NotificationContract<any, any>> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly inApp?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => InAppProjection;
    readonly push?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => PushProjection;
  };
};

/** Bind server-only channel projections (`inApp`, `push`) to a browser-safe contract. */
// deno-lint-ignore no-explicit-any
export function defineNotificationProjections<TContract extends NotificationContract<any, any>>(
  _contract: TContract,
  projections: NotificationProjectionsMap<TContract>,
): NotificationProjectionsMap<TContract> {
  return Object.freeze({ ...projections });
}

/** Server-side context supplied to a notification action handler. */
export interface NotificationActionContext<TPayload, TInput> {
  readonly tenantKey: string;
  readonly principalId: string;
  readonly notificationId: string;
  readonly actionId: string;
  readonly actionIdempotencyKey: string;
  readonly payload: TPayload;
  readonly input: TInput;
  readonly now: Temporal.Instant;
  readonly signal?: AbortSignal;
}

/** Result returned by a notification action handler. */
export interface NotificationActionResult {
  readonly summary?: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/** Server-side handler function for one interactive notification action. */
export type NotificationActionHandler<TPayload, TInput> = (
  ctx: NotificationActionContext<TPayload, TInput>,
) => Promise<NotificationActionResult> | NotificationActionResult;

/** Per-kind, per-action handler map derived from a {@linkcode NotificationContract}. */
// deno-lint-ignore no-explicit-any
export type NotificationActionHandlersMap<TContract extends NotificationContract<any, any>> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly [A in keyof ActionsOfKind<TContract, K>]: NotificationActionHandler<
      PayloadOfKind<TContract, K>,
      ActionInputOf<ActionsOfKind<TContract, K>[A]>
    >;
  };
};

/** Bind server-only action handlers to every action declared on a contract. */
// deno-lint-ignore no-explicit-any
export function defineNotificationActionHandlers<TContract extends NotificationContract<any, any>>(
  _contract: TContract,
  handlers: NotificationActionHandlersMap<TContract>,
): NotificationActionHandlersMap<TContract> {
  return Object.freeze({ ...handlers });
}
