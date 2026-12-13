/**
 * Browser-safe notification contract builders (`defineNotificationKind`, `defineNotificationContract`).
 *
 * Safe to import from Fresh islands and browser SDK code; carries zero server imports.
 *
 * @module
 */

import {
  assertJsonRoundTrippable,
  type JsonObject,
  type JsonRoundTripSchema,
  type NotificationActionsMap,
  type NotificationCategoryDef,
  type NotificationContract,
  NotificationContractError,
  type NotificationKindDef,
  type NotificationSeverity,
  type ReservedKindName,
  type ValidateActionsMap,
  validateJsonSchema,
} from './types.ts';

export { assertJsonRoundTrippable, NotificationContractError, validateJsonSchema };

export type {
  ActionInputOf,
  ActionsOfKind,
  AnyNotificationActionDef,
  JsonObject,
  JsonPrimitive,
  JsonRoundTripSchema,
  JsonValue,
  KindDefByName,
  KindNameOf,
  NotificationActionsMap,
  NotificationCategoryDef,
  NotificationChannel,
  NotificationContract,
  NotificationKindDef,
  NotificationSeverity,
  PayloadOfKind,
  ReservedKindName,
  ValidateActionsMap,
} from './types.ts';

/**
 * Define one strongly typed notification kind preserving both its JSON payload schema and
 * per-action input schemas.
 */
export function defineNotificationKind<
  const TKind extends string,
  const TCategory extends string,
  TPayload extends JsonObject,
  const TActions extends NotificationActionsMap = Readonly<Record<never, never>>,
>(def: {
  readonly kind: TKind extends ReservedKindName ? never : TKind;
  readonly category: TCategory;
  readonly severity: NotificationSeverity;
  readonly payload: JsonRoundTripSchema<TPayload>;
  readonly actions?: ValidateActionsMap<TActions>;
}): NotificationKindDef<TKind, TCategory, TPayload, TActions> {
  if (typeof def.kind !== 'string' || def.kind.trim().length === 0) {
    throw new NotificationContractError(
      'VALIDATION_FAILED',
      'Notification kind must be non-empty.',
    );
  }
  if ((def.kind as string) === '__unknown__') {
    throw new NotificationContractError(
      'RESERVED_KIND',
      'Notification kind "__unknown__" is reserved for forward-compatible fallback items.',
    );
  }
  return Object.freeze({ ...def }) as NotificationKindDef<TKind, TCategory, TPayload, TActions>;
}

/**
 * Define a versioned, browser-safe notification contract with runtime validation of version,
 * uniqueness, reserved discriminators, and category membership.
 */
export function defineNotificationContract<
  const TCategories extends Readonly<Record<string, NotificationCategoryDef>>,
  // deno-lint-ignore no-explicit-any
  const TKinds extends readonly NotificationKindDef<string, keyof TCategories & string, any, any>[],
>(
  def: NotificationContract<TCategories, TKinds>,
): NotificationContract<TCategories, TKinds> {
  if (!Number.isSafeInteger(def.version) || def.version < 1) {
    throw new NotificationContractError(
      'INVALID_VERSION',
      `Notification contract version must be a positive integer; received ${String(def.version)}.`,
    );
  }
  const seenKinds = new Set<string>();
  const categoryKeys = new Set(Object.keys(def.categories));
  for (const kindDef of def.kinds) {
    if (kindDef.kind === '__unknown__') {
      throw new NotificationContractError(
        'RESERVED_KIND',
        'Notification kind "__unknown__" is reserved.',
      );
    }
    if (seenKinds.has(kindDef.kind)) {
      throw new NotificationContractError(
        'DUPLICATE_KIND',
        `Duplicate notification kind "${kindDef.kind}" in contract.`,
      );
    }
    seenKinds.add(kindDef.kind);
    if (!categoryKeys.has(kindDef.category)) {
      throw new NotificationContractError(
        'UNKNOWN_CATEGORY',
        `Notification kind "${kindDef.kind}" references unknown category "${kindDef.category}".`,
      );
    }
  }
  return Object.freeze({
    version: def.version,
    categories: Object.freeze({ ...def.categories }),
    kinds: Object.freeze([...def.kinds]) as unknown as TKinds,
  });
}

/** Find a kind definition by name on a contract, returning `undefined` for unknown kinds. */
export function findNotificationKind(
  // deno-lint-ignore no-explicit-any
  contract: NotificationContract<any, any>,
  kind: string,
  // deno-lint-ignore no-explicit-any
): NotificationKindDef<string, string, any, any> | undefined {
  // deno-lint-ignore no-explicit-any
  return contract.kinds.find((candidate: NotificationKindDef<string, string, any, any>) =>
    candidate.kind === kind
  );
}
