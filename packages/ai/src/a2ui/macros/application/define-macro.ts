/**
 * Macro definition factory (`defineA2uiMacro`) accepting any `StandardSchemaV1` parameter
 * validator alongside reactive parameter markers and principal/tenant authorization hooks.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import { type A2uiComponentSchema, isValidUax31Identifier } from '../../domain/types.ts';
import type { A2uiBuilderNode } from '../domain/builders.ts';
import {
  A2uiMacroAuthzError,
  type A2uiMacroContext,
  A2uiMacroStructuralError,
  A2uiMacroValidationError,
  type A2uiReactiveParamKind,
  isReactiveParamSchema,
  REACTIVE_PARAM_BRAND,
} from '../domain/types.ts';

/** Parameter map form mapping each macro argument name to a `StandardSchemaV1` validator. */
export type A2uiMacroParamMap = Readonly<Record<string, StandardSchemaV1<unknown, unknown>>>;

/** Infer validated argument record type from a {@link A2uiMacroParamMap}. */
export type InferMacroParamMap<TMap extends A2uiMacroParamMap> = {
  readonly [K in keyof TMap]: StandardSchemaV1.InferOutput<TMap[K]>;
};

/** Valid macro parameter schema input: a `StandardSchemaV1` object schema or a per-field map. */
export type A2uiMacroParamsInput<TArgs> =
  | StandardSchemaV1<unknown, TArgs>
  | A2uiMacroParamMap;

/** Configuration passed to {@link defineA2uiMacro}. */
export interface DefineA2uiMacroConfig<TArgs extends Readonly<Record<string, unknown>>> {
  /** Unique UAX 31 macro name (invoked as an ordinary Express call, e.g. `IncidentCard(...)`). */
  readonly name: string;
  /** Human-readable description included in inference prompts. */
  readonly description?: string;
  /**
   * Untrusted model parameter validator: accepts any `StandardSchemaV1` object schema (Zod 4,
   * Valibot, or zero-dep validator) or a record of per-field `StandardSchemaV1` / reactive markers.
   */
  readonly params: StandardSchemaV1<unknown, TArgs>;
  /**
   * Parameter names explicitly permitted to receive reactive `@path` / `@call` bindings when
   * `params` is an opaque object `StandardSchemaV1`. Plain scalar params reject dynamic bindings.
   */
  readonly reactiveParams?: readonly (keyof TArgs & string)[];
  /** Optional parameter names required for catalog schema metadata. */
  readonly requiredParams?: readonly (keyof TArgs & string)[];
  /** Optional property ordering metadata for Express positional compilation. */
  readonly paramOrder?: readonly (keyof TArgs & string)[];
  /**
   * Optional principal/tenant authorization hook executed BEFORE `expand()`.
   * Must explicitly return `true` to authorize; returning `false` or throwing denies execution
   * (fail-closed, always aborts expansion).
   */
  readonly authorize?: (
    args: TArgs,
    ctx: A2uiMacroContext,
  ) => boolean | Promise<boolean>;
  /** Synchronous or asynchronous expansion handler returning a component builder tree. */
  readonly expand: (
    args: TArgs,
    ctx: A2uiMacroContext,
  ) => A2uiBuilderNode | Promise<A2uiBuilderNode>;
}

/** Compiled, registered A2UI macro definition consumed by `createA2uiMacroExpander`. */
export interface A2uiMacroDefinition<
  TArgs extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> {
  /** Unique UAX 31 macro name. */
  readonly name: string;
  /** Optional description for prompt generation. */
  readonly description?: string;
  /** Set of argument names permitted to carry reactive `@path` / `@call` bindings. */
  readonly reactiveParamNames: ReadonlySet<string>;
  /** Component schema entry advertised in the inference-only sidecar catalog. */
  readonly catalogSchema: A2uiComponentSchema;
  /** Validate untrusted raw model arguments (rejecting dynamic bindings on plain scalars). */
  validateArgs(rawArgs: Readonly<Record<string, unknown>>): Promise<TArgs>;
  /** Run authorization hook (throws {@link A2uiMacroAuthzError} when denied). */
  authorize(args: TArgs, ctx: A2uiMacroContext): Promise<void>;
  /** Execute the macro expansion handler. */
  expand(args: TArgs, ctx: A2uiMacroContext): Promise<A2uiBuilderNode>;
}

const RESERVED_MACRO_PARAM_KEYS = new Set([
  'id',
  'component',
  'weight',
  'checks',
  '@checks',
  '@catalogId',
  '@metadata',
  'accessibility',
  '@accessibility',
]);

function extractObjectSchemaShapeKeys(schema: unknown): readonly string[] {
  if (typeof schema !== 'object' || schema === null) return [];
  const rec = schema as Record<string, unknown>;
  const shape = rec.shape;
  if (typeof shape === 'object' && shape !== null && !Array.isArray(shape)) {
    return Object.keys(shape as Record<string, unknown>);
  }
  const entries = rec.entries;
  if (typeof entries === 'object' && entries !== null && !Array.isArray(entries)) {
    return Object.keys(entries as Record<string, unknown>);
  }
  return [];
}

function assertNoReservedMacroParams(
  macroName: string,
  keys: Iterable<string>,
): void {
  for (const key of keys) {
    if (RESERVED_MACRO_PARAM_KEYS.has(key)) {
      throw new A2uiMacroStructuralError(
        `Macro "${macroName}" cannot declare reserved A2UI wire parameter "${key}" (use e.g. "${
          key === 'id' ? 'entityId' : `${key}Value`
        }").`,
        'A2UI_MACRO_RESERVED_PARAM',
        macroName,
        `/${key}`,
      );
    }
  }
}

function containsDynamicBinding(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) return value.some(containsDynamicBinding);
  const rec = value as Record<string, unknown>;
  if (Object.hasOwn(rec, '@path') || Object.hasOwn(rec, '@call')) return true;
  return Object.values(rec).some(containsDynamicBinding);
}

/** Catalog schema of each reactive parameter, so that a format knows what may stand there. */
const PROPERTY_SCHEMAS: Readonly<
  Record<A2uiReactiveParamKind, Readonly<Record<string, unknown>>>
> = {
  'dynamic-string': { type: 'string', allowBinding: true },
  'dynamic-number': { type: 'number', allowBinding: true },
  'dynamic-boolean': { type: 'boolean', allowBinding: true },
  action: { type: 'object', kind: 'action', allowBinding: false },
  child: { type: 'string', kind: 'child', allowBinding: false },
  'child-list': { kind: 'childList', allowBinding: false },
};

/**
 * Helper building a zero-dependency object `StandardSchemaV1` from per-field validators
 * (including reactive markers like `a2uiDynamicString()`).
 */
export function macroParamsObject<TMap extends A2uiMacroParamMap>(
  fields: TMap,
  options: { readonly optional?: readonly (keyof TMap & string)[] } = {},
): StandardSchemaV1<unknown, InferMacroParamMap<TMap>> & {
  readonly __reactiveKeys: readonly string[];
  readonly __fieldKeys: readonly string[];
  readonly __requiredKeys: readonly string[];
  readonly __propertySchemas: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
} {
  const optionalSet = new Set<string>(options.optional ?? []);
  const fieldKeys = Object.keys(fields);
  const reactiveKeys = fieldKeys.filter((k) => isReactiveParamSchema(fields[k]));
  const requiredKeys = fieldKeys.filter((k) => !optionalSet.has(k));

  return {
    __reactiveKeys: reactiveKeys,
    __fieldKeys: fieldKeys,
    __requiredKeys: requiredKeys,
    __propertySchemas: Object.fromEntries(
      Object.entries(fields).flatMap(([key, field]) =>
        isReactiveParamSchema(field) ? [[key, PROPERTY_SCHEMAS[field[REACTIVE_PARAM_BRAND]]]] : []
      ),
    ),
    '~standard': {
      version: 1,
      vendor: 'netscript-ai-a2ui-macros',
      async validate(input: unknown) {
        if (typeof input !== 'object' || input === null || Array.isArray(input)) {
          return { issues: [{ message: 'Macro arguments must be an object.' }] };
        }
        const rec = input as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        const issues: StandardSchemaV1.Issue[] = [];

        for (const key of fieldKeys) {
          const val = Object.hasOwn(rec, key) ? rec[key] : undefined;
          if (val === undefined) {
            if (!optionalSet.has(key)) {
              issues.push({ message: `Missing required macro parameter "${key}".`, path: [key] });
            }
            continue;
          }
          const res = await fields[key]!['~standard'].validate(val);
          if (res.issues) {
            for (const issue of res.issues) {
              issues.push({
                message: issue.message,
                path: [key, ...(issue.path ?? [])],
              });
            }
          } else {
            out[key] = res.value;
          }
        }

        if (issues.length > 0) return { issues };
        return { value: out as InferMacroParamMap<TMap> };
      },
    },
  };
}

function readStringArrayProp(target: object, key: string): readonly string[] | undefined {
  if (!Object.hasOwn(target, key)) return undefined;
  const val: unknown = Reflect.get(target, key);
  if (!Array.isArray(val)) return undefined;
  return val.filter((entry): entry is string => typeof entry === 'string');
}

function readPropertySchemas(
  params: object,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const schemas: unknown = Object.hasOwn(params, '__propertySchemas')
    ? Reflect.get(params, '__propertySchemas')
    : undefined;
  return typeof schemas === 'object' && schemas !== null
    ? schemas as Readonly<Record<string, Readonly<Record<string, unknown>>>>
    : {};
}

/**
 * Define a typed, design-system-agnostic A2UI server-side macro.
 *
 * Accepts any `StandardSchemaV1` parameter validator (Zod 4, Valibot, or {@link macroParamsObject})
 * and rejects reactive `@path`/`@call` bindings on non-reactive scalar parameters before `expand()`.
 */
export function defineA2uiMacro<TArgs extends Readonly<Record<string, unknown>>>(
  config: DefineA2uiMacroConfig<TArgs>,
): A2uiMacroDefinition<TArgs> {
  if (!isValidUax31Identifier(config.name)) {
    throw new A2uiMacroStructuralError(
      `Macro name "${config.name}" must be a valid UAX 31 identifier.`,
      'A2UI_MACRO_INVALID_NAME',
      config.name,
    );
  }

  const metaReactiveKeys = readStringArrayProp(config.params, '__reactiveKeys');
  const metaFieldKeys = readStringArrayProp(config.params, '__fieldKeys');
  const metaRequiredKeys = readStringArrayProp(config.params, '__requiredKeys');
  const reactiveParamNames = new Set<string>([
    ...(config.reactiveParams ?? []),
    ...(metaReactiveKeys ?? []),
  ]);
  const propKeys = config.paramOrder ?? metaFieldKeys ?? [];
  const requiredProps = config.requiredParams ?? metaRequiredKeys;

  const declaredKeys = new Set<string>([
    ...propKeys,
    ...(metaFieldKeys ?? []),
    ...(requiredProps ?? []),
    ...reactiveParamNames,
    ...extractObjectSchemaShapeKeys(config.params),
  ]);
  assertNoReservedMacroParams(config.name, declaredKeys);

  const propertySchemas = readPropertySchemas(config.params);
  const properties: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const key of propKeys) {
    properties[key] = Object.hasOwn(propertySchemas, key)
      ? propertySchemas[key]!
      : { allowBinding: reactiveParamNames.has(key) };
  }
  // The expansion passes the weight of the macro on to its root component.
  if (propKeys.length > 0) properties.weight = { type: 'number', allowBinding: false };

  const catalogSchema: A2uiComponentSchema = {
    name: config.name,
    ...(config.description !== undefined ? { description: config.description } : {}),
    ...(requiredProps && requiredProps.length > 0 ? { requiredProps } : {}),
    ...(Object.keys(properties).length > 0 ? { properties } : {}),
  };

  return {
    name: config.name,
    ...(config.description !== undefined ? { description: config.description } : {}),
    reactiveParamNames,
    catalogSchema,
    async validateArgs(rawArgs: Readonly<Record<string, unknown>>): Promise<TArgs> {
      for (const key of Object.keys(rawArgs)) {
        if (RESERVED_MACRO_PARAM_KEYS.has(key)) {
          throw new A2uiMacroValidationError(
            `Macro "${config.name}" cannot receive reserved A2UI wire property "${key}" as an argument.`,
            config.name,
            `/${key}`,
          );
        }
      }
      for (const [key, val] of Object.entries(rawArgs)) {
        if (!reactiveParamNames.has(key) && containsDynamicBinding(val)) {
          throw new A2uiMacroValidationError(
            `Macro "${config.name}" parameter "${key}" is a plain scalar and rejects dynamic @path/@call bindings.`,
            config.name,
            `/${key}`,
          );
        }
      }
      const res = await config.params['~standard'].validate(rawArgs);
      if (res.issues && res.issues.length > 0) {
        const first = res.issues[0]!;
        const pathStr = first.path && first.path.length > 0
          ? `/${
            first.path.map((
              p,
            ) => (typeof p === 'object' && p !== null && 'key' in p ? String(p.key) : String(p)))
              .join('/')
          }`
          : undefined;
        throw new A2uiMacroValidationError(
          `Macro "${config.name}" argument validation failed: ${first.message}`,
          config.name,
          pathStr,
        );
      }
      return (res as StandardSchemaV1.SuccessResult<TArgs>).value;
    },
    async authorize(args: TArgs, ctx: A2uiMacroContext): Promise<void> {
      if (!config.authorize) return;
      let allowed: boolean;
      try {
        allowed = await config.authorize(args, ctx);
      } catch (err) {
        if (err instanceof A2uiMacroAuthzError) throw err;
        throw new A2uiMacroAuthzError(
          config.name,
          err instanceof Error ? err.message : 'Macro authorization hook threw.',
        );
      }
      if (allowed !== true) {
        throw new A2uiMacroAuthzError(
          config.name,
          `Principal "${ctx.principal.id}" is not authorized to expand macro "${config.name}".`,
        );
      }
    },
    async expand(args: TArgs, ctx: A2uiMacroContext): Promise<A2uiBuilderNode> {
      return await config.expand(args, ctx);
    },
  };
}
