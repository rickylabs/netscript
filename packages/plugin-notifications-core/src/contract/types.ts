/**
 * Browser-safe notification contract types and validation helpers.
 *
 * Zero server, Deno, KV, or framework runtime imports.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';

/** JSON primitive value accepted across notification wire boundaries. */
export type JsonPrimitive = string | number | boolean | null;

/** Recursive JSON-serializable value accepted across notification wire boundaries. */
export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue | undefined };

/** JSON-serializable object payload for notification kinds. */
export type JsonObject = { readonly [key: string]: JsonValue | undefined };

/** Supported notification delivery channels (RFC 0020 + RFC 0021). */
export type NotificationChannel = 'in_app' | 'push' | 'email' | 'sms';

/** Notification severity levels mapped to UI visual roles. */
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'urgent';

/** Reserved discriminator name used for unrecognized runtime wire kinds. */
export type ReservedKindName = '__unknown__';

/** Standard Schema constrained to JSON-round-trippable values with identical input/output types. */
export type JsonRoundTripSchema<T extends JsonValue = JsonValue> = StandardSchemaV1<T, T>;

/** Structural shape of a single notification action definition. */
export type AnyNotificationActionDef = {
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly input?: StandardSchemaV1<JsonValue, JsonValue>;
};

/** Map of action identifiers to their definitions for one notification kind. */
export type NotificationActionsMap = Readonly<Record<string, AnyNotificationActionDef>>;

/** Compile-time validator rejecting non-JSON and transforming action input schemas. */
export type ValidateActionsMap<TActions extends NotificationActionsMap> = {
  readonly [K in keyof TActions]: TActions[K] extends {
    readonly input: StandardSchemaV1<infer TI, infer TO>;
  } ? [TI] extends [JsonValue] ? [TO] extends [TI] ? [TI] extends [TO] ? TActions[K]
        : never
      : never
    : never
    : TActions[K];
};

/** Typed definition of a single notification kind. */
export interface NotificationKindDef<
  TKind extends string = string,
  TCategory extends string = string,
  TPayload extends JsonObject = JsonObject,
  TActions extends NotificationActionsMap = Readonly<Record<never, never>>,
> {
  /** Unique notification kind discriminator (never `'__unknown__'`). */
  readonly kind: TKind;
  /** Category key declared on the owning {@linkcode NotificationContract}. */
  readonly category: TCategory;
  /** Default severity level. */
  readonly severity: NotificationSeverity;
  /** JSON-round-trippable Standard Schema validating this kind's payload. */
  readonly payload: JsonRoundTripSchema<TPayload>;
  /** Optional interactive action definitions. */
  readonly actions?: TActions;
}

/** Category metadata declared on a {@linkcode NotificationContract}. */
export interface NotificationCategoryDef {
  /** Human-readable category label shown in preference matrices. */
  readonly label: string;
  /** Optional explanatory copy for preference settings. */
  readonly description?: string;
  /** Default enabled channels for this category. */
  readonly defaultChannels: readonly NotificationChannel[];
}

/** Structural supertype of any {@linkcode NotificationKindDef} with zero `any`. */
export type AnyNotificationKindDef<TCategory extends string = string> = NotificationKindDef<
  string,
  TCategory,
  JsonObject,
  NotificationActionsMap
>;

/** Versioned collection of categories and discriminated notification kinds. */
export interface NotificationContract<
  TCategories extends Readonly<Record<string, NotificationCategoryDef>> = Readonly<
    Record<string, NotificationCategoryDef>
  >,
  TKinds extends readonly AnyNotificationKindDef<keyof TCategories & string>[] =
    readonly AnyNotificationKindDef<keyof TCategories & string>[],
> {
  /** Positive integer schema version stamped onto persisted inbox items. */
  readonly version: number;
  /** Category definitions keyed by category slug. */
  readonly categories: TCategories;
  /** Discriminated tuple of notification kind definitions. */
  readonly kinds: TKinds;
}

/** Structural supertype of any {@linkcode NotificationContract} with zero `any`. */
export type AnyNotificationContract = NotificationContract<
  Readonly<Record<string, NotificationCategoryDef>>,
  readonly AnyNotificationKindDef[]
>;

/** Union of all kind discriminator strings in a contract. */
export type KindNameOf<TContract extends AnyNotificationContract> =
  TContract['kinds'][number]['kind'];

/** Extract the {@linkcode NotificationKindDef} matching a specific kind name. */
export type KindDefByName<
  TContract extends AnyNotificationContract,
  TKind extends KindNameOf<TContract>,
> = Extract<TContract['kinds'][number], { readonly kind: TKind }>;

/** Extract the payload type for a specific kind in a contract. */
export type PayloadOfKind<
  TContract extends AnyNotificationContract,
  TKind extends KindNameOf<TContract>,
> = KindDefByName<TContract, TKind> extends
  NotificationKindDef<string, string, infer TPayload, NotificationActionsMap> ? TPayload
  : never;

/** Extract the action map for a specific kind in a contract. */
export type ActionsOfKind<
  TContract extends AnyNotificationContract,
  TKind extends KindNameOf<TContract>,
> = KindDefByName<TContract, TKind> extends
  NotificationKindDef<string, string, JsonObject, infer TActions> ? NonNullable<TActions>
  : Readonly<Record<never, never>>;

/** Extract the input type of a single action definition (`undefined` when omitted). */
export type ActionInputOf<TAction> = TAction extends {
  readonly input: StandardSchemaV1<infer TI, infer TO>;
} ? [TI] extends [TO] ? ([TO] extends [TI] ? TO : never) : never
  : undefined;

/** Error thrown when a notification contract or payload violates structural invariants. */
export class NotificationContractError extends Error {
  /** Machine-readable error code. */
  readonly code:
    | 'INVALID_VERSION'
    | 'RESERVED_KIND'
    | 'DUPLICATE_KIND'
    | 'UNKNOWN_CATEGORY'
    | 'NON_JSON_VALUE'
    | 'VALIDATION_FAILED';

  constructor(
    code:
      | 'INVALID_VERSION'
      | 'RESERVED_KIND'
      | 'DUPLICATE_KIND'
      | 'UNKNOWN_CATEGORY'
      | 'NON_JSON_VALUE'
      | 'VALIDATION_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'NotificationContractError';
    this.code = code;
  }
}

/** Verify at runtime that a value is strictly JSON-round-trippable (no Date, NaN, BigInt, functions). */
export function assertJsonRoundTrippable(value: unknown, path: string = '$'): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new NotificationContractError(
        'NON_JSON_VALUE',
        `Non-finite number at ${path} is not JSON-round-trippable.`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertJsonRoundTrippable(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new NotificationContractError(
        'NON_JSON_VALUE',
        `Non-plain object (${
          proto?.constructor?.name ?? 'unknown'
        }) at ${path} is not JSON-round-trippable.`,
      );
    }
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      assertJsonRoundTrippable(v, `${path}.${k}`);
    }
    return;
  }
  throw new NotificationContractError(
    'NON_JSON_VALUE',
    `Unsupported value type "${typeof value}" at ${path} is not JSON-round-trippable.`,
  );
}

/** Validate a value against a Standard Schema (sync or async) and verify JSON round-tripping. */
export async function validateJsonSchema<T extends JsonValue>(
  schema: StandardSchemaV1<T, T>,
  value: unknown,
): Promise<T> {
  const result = await schema['~standard'].validate(value);
  if (result.issues) {
    const detail = result.issues.map((issue) => issue.message).join('; ');
    throw new NotificationContractError('VALIDATION_FAILED', `Schema validation failed: ${detail}`);
  }
  assertJsonRoundTrippable(result.value);
  return result.value;
}
