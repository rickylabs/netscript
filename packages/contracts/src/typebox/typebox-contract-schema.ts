/**
 * Standard Schema v1 and `ContractSchema` adapter over TypeBox `Compile()`.
 *
 * Designed as an opt-in subpath (`@netscript/contracts/typebox`) for high-throughput
 * 100 KB+ batch ingestion routes while Zod 4 remains NetScript's default validator.
 *
 * @module
 */

import type { Static, TObject, TProperties, TSchema } from 'typebox';
import { Compile } from 'typebox/compile';
import type { ContractParseResult, ContractSchema } from '../domain/schema-types.ts';

/** Structured validation diagnostic extracted from TypeBox `Compiled.Errors()`. */
export interface TypeBoxValidationIssue {
  /** Human-readable validation message produced by TypeBox. */
  readonly message: string;
  /** Standard Schema path segments (`PropertyKey[]`), omitted for root-level failures. */
  readonly path?: readonly PropertyKey[];
  /** Original JSON Pointer path (`""` or `"/items/0/id"`). */
  readonly instancePath: string;
  /** Schema location pointer (`"#/properties/..."`). */
  readonly schemaPath: string;
  /** Failing JSON Schema keyword (e.g. `"type"`, `"minimum"`, `"required"`). */
  readonly keyword: string;
}

/** Error thrown by {@link TypeBoxContractSchema.parse} when validation fails. */
export class TypeBoxValidationError extends Error {
  /** Machine-readable list of all TypeBox validation issues observed for the payload. */
  readonly issues: readonly TypeBoxValidationIssue[];

  /** Create a typed validation error wrapping structured TypeBox diagnostics. */
  constructor(issues: readonly TypeBoxValidationIssue[]) {
    const first = issues[0];
    const location = first && first.instancePath ? ` at ${first.instancePath}` : '';
    super(
      first
        ? `TypeBox validation failed${location}: ${first.message}`
        : 'TypeBox validation failed',
    );
    this.name = 'TypeBoxValidationError';
    this.issues = issues;
  }
}

/** Standard Schema v1 JSON Schema hook exposed for OpenAPI schema conversion. */
export interface TypeBoxStandardJsonSchema {
  /** Convert the schema for input OpenAPI documentation. */
  input(options: { readonly target: string }): Record<string, unknown>;
  /** Convert the schema for output OpenAPI documentation. */
  output(options: { readonly target: string }): Record<string, unknown>;
}

/** Compiled TypeBox contract schema implementing NetScript's `ContractSchema`. */
export interface TypeBoxContractSchema<TOutput = unknown> extends ContractSchema<TOutput, TOutput> {
  /** Standard Schema v1 descriptor including TypeBox `jsonSchema` interop. */
  readonly '~standard': ContractSchema<TOutput, TOutput>['~standard'] & {
    readonly jsonSchema: TypeBoxStandardJsonSchema;
  };
  /** Underlying TypeBox JSON Schema definition object. */
  readonly rawSchema: Record<string, unknown>;
  /** Parse an untrusted payload or throw {@link TypeBoxValidationError}. */
  parse(input: unknown): TOutput;
  /** Validate an untrusted payload without throwing. */
  safeParse(input: unknown): ContractParseResult<TOutput>;
  /** Return a JSON Schema copy compatible with OpenAPI 3.1 / JSON Schema tools. */
  toJSONSchema(): Record<string, unknown>;
}

/** Object-specialized compiled TypeBox contract schema compatible with `ContractObjectSchema`. */
export interface TypeBoxObjectContractSchema<
  TOutput = unknown,
  TShape extends Record<string, unknown> = Record<string, unknown>,
> extends TypeBoxContractSchema<TOutput> {
  /** Declared object property schemas. */
  readonly shape: TShape;
}

/** Structural `@orpc/openapi` `SchemaConverter` compatible with {@link OpenAPIGenerator}. */
export interface TypeBoxOpenApiConverter {
  /** Match schemas carrying `'~standard'.vendor === 'typebox'`. */
  condition(schema: unknown): boolean;
  /** Convert matched TypeBox contract schema into an OpenAPI JSON Schema tuple. */
  convert(schema: unknown, options: unknown): [boolean, Record<string, unknown>];
}

function unescapeJsonPointerSegment(segment: string): string {
  return segment.replaceAll('~1', '/').replaceAll('~0', '~');
}

function parseArrayIndexSegment(segment: string): number | undefined {
  if (!/^(?:0|[1-9]\d*)$/.test(segment)) return undefined;
  const index = Number(segment);
  if (!Number.isSafeInteger(index) || String(index) !== segment) return undefined;
  return index;
}

function parseInstancePath(
  instancePath: string,
  rootValue: unknown,
): readonly PropertyKey[] | undefined {
  if (instancePath === '') return undefined;
  const trimmed = instancePath.startsWith('/') ? instancePath.slice(1) : instancePath;
  const segments = trimmed.split('/').map(unescapeJsonPointerSegment);
  const path: PropertyKey[] = [];
  let current: unknown = rootValue;
  let hasCurrent = true;

  for (const segment of segments) {
    if (hasCurrent && Array.isArray(current)) {
      const index = parseArrayIndexSegment(segment);
      if (index !== undefined) {
        path.push(index);
        if (index < current.length) {
          current = current[index];
        } else {
          hasCurrent = false;
        }
        continue;
      }
    }

    path.push(segment);
    if (hasCurrent && isObjectRecord(current)) {
      if (Object.prototype.hasOwnProperty.call(current, segment)) {
        current = Object.getOwnPropertyDescriptor(current, segment)?.value;
      } else {
        hasCurrent = false;
      }
    } else {
      hasCurrent = false;
    }
  }

  return path;
}

const SCHEMA_MAP_KEYWORDS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
]);

const SINGLE_SUBSCHEMA_KEYWORDS = new Set([
  'additionalProperties',
  'additionalItems',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'propertyNames',
  'unevaluatedProperties',
  'unevaluatedItems',
  'contentSchema',
]);

const SCHEMA_ARRAY_KEYWORDS = new Set([
  'allOf',
  'anyOf',
  'oneOf',
  'prefixItems',
]);

function setOwnDataProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clonePlainJsonValue(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (
    typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol' ||
    typeof value === 'undefined'
  ) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      const cloned = clonePlainJsonValue(item);
      return cloned === undefined ? null : cloned;
    });
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const cloned = clonePlainJsonValue(entry);
      if (cloned !== undefined) {
        setOwnDataProperty(out, key, cloned);
      }
    }
    return out;
  }
  return undefined;
}

function cloneJsonSchemaValueOrBool(value: unknown, target: string): unknown {
  if (typeof value === 'boolean') return value;
  if (isPlainObject(value)) return cloneJsonSchemaNode(value, target);
  return clonePlainJsonValue(value);
}

function cloneJsonSchemaMap(
  value: unknown,
  target: string,
  allowStringArrayValues = false,
): unknown {
  if (!isPlainObject(value)) return clonePlainJsonValue(value);
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const cloned = allowStringArrayValues && Array.isArray(entry)
      ? clonePlainJsonValue(entry)
      : cloneJsonSchemaValueOrBool(entry, target);
    if (cloned !== undefined) {
      setOwnDataProperty(out, key, cloned);
    }
  }
  return out;
}

function cloneJsonSchemaNode(
  node: Record<string, unknown>,
  target: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const isDraft2020Tuple = target !== 'draft-07' && Array.isArray(node.items);

  for (const [key, entry] of Object.entries(node)) {
    // Strip internal TypeBox metadata ('~kind', '~refine', '~codec', etc.) only at schema-keyword positions.
    if (key.startsWith('~')) continue;
    if (isDraft2020Tuple && (key === 'items' || key === 'additionalItems')) continue;

    let cloned: unknown;
    if (SCHEMA_MAP_KEYWORDS.has(key)) {
      cloned = cloneJsonSchemaMap(entry, target);
    } else if (key === 'dependencies') {
      cloned = cloneJsonSchemaMap(entry, target, true);
    } else if (SINGLE_SUBSCHEMA_KEYWORDS.has(key)) {
      cloned = cloneJsonSchemaValueOrBool(entry, target);
    } else if (key === 'items') {
      cloned = Array.isArray(entry)
        ? entry.map((item) => {
          const itemCloned = cloneJsonSchemaValueOrBool(item, target);
          return itemCloned === undefined ? null : itemCloned;
        })
        : cloneJsonSchemaValueOrBool(entry, target);
    } else if (SCHEMA_ARRAY_KEYWORDS.has(key) && Array.isArray(entry)) {
      cloned = entry.map((item) => {
        const itemCloned = cloneJsonSchemaValueOrBool(item, target);
        return itemCloned === undefined ? null : itemCloned;
      });
    } else {
      cloned = clonePlainJsonValue(entry);
    }

    if (cloned !== undefined) {
      setOwnDataProperty(out, key, cloned);
    }
  }

  if (isDraft2020Tuple) {
    const tupleItems = node.items as readonly unknown[];
    if (tupleItems.length > 0) {
      setOwnDataProperty(
        out,
        'prefixItems',
        tupleItems.map((item) => {
          const itemCloned = cloneJsonSchemaValueOrBool(item, target);
          return itemCloned === undefined ? null : itemCloned;
        }),
      );
      if (node.additionalItems !== undefined) {
        const clonedItems = cloneJsonSchemaValueOrBool(node.additionalItems, target);
        if (clonedItems !== undefined) {
          setOwnDataProperty(out, 'items', clonedItems);
        }
      }
    } else {
      if (node.additionalItems !== undefined) {
        const clonedItems = cloneJsonSchemaValueOrBool(node.additionalItems, target);
        if (clonedItems !== undefined) {
          setOwnDataProperty(out, 'items', clonedItems);
        }
      }
      if (node.additionalItems === false && node.maxItems === undefined) {
        setOwnDataProperty(out, 'maxItems', 0);
      }
    }
  }

  return out;
}

function cloneJsonSchema(
  schema: Record<string, unknown> | TSchema,
  target = 'draft-2020-12',
): Record<string, unknown> {
  if (!isPlainObject(schema)) return {};
  return cloneJsonSchemaNode(schema, target);
}

function isTypeBoxValid<T extends TSchema>(
  compiled: { Check(value: unknown): boolean },
  value: unknown,
): value is Static<T> {
  return compiled.Check(value);
}

function collectIssues(
  compiled: ReturnType<typeof Compile>,
  value: unknown,
): readonly TypeBoxValidationIssue[] {
  const issues: TypeBoxValidationIssue[] = [];
  for (const err of compiled.Errors(value)) {
    const path = parseInstancePath(err.instancePath, value);
    issues.push({
      message: err.message,
      ...(path ? { path } : {}),
      instancePath: err.instancePath,
      schemaPath: err.schemaPath,
      keyword: err.keyword,
    });
  }
  if (issues.length === 0) {
    issues.push({
      message: 'Validation failed',
      instancePath: '',
      schemaPath: '#',
      keyword: 'type',
    });
  }
  return issues;
}

class CompiledTypeBoxSchema<T extends TSchema> implements TypeBoxContractSchema<Static<T>> {
  readonly rawSchema: Record<string, unknown>;
  readonly '~standard': TypeBoxContractSchema<Static<T>>['~standard'];
  readonly #compiled: ReturnType<typeof Compile>;
  readonly #sourceSchema: T;

  constructor(schema: T) {
    this.#sourceSchema = schema;
    this.rawSchema = cloneJsonSchema(schema, 'draft-2020-12');
    const compiled = Compile(schema);
    this.#compiled = compiled;
    const toJson = (target?: string): Record<string, unknown> =>
      cloneJsonSchema(schema, target ?? 'draft-2020-12');

    this['~standard'] = {
      version: 1,
      vendor: 'typebox',
      validate(value: unknown) {
        if (isTypeBoxValid<T>(compiled, value)) {
          return { value };
        }
        const issues = collectIssues(compiled, value);
        return {
          issues: issues.map((issue) => ({
            message: issue.message,
            ...(issue.path ? { path: issue.path } : {}),
          })),
        };
      },
      get types(): { readonly input: Static<T>; readonly output: Static<T> } | undefined {
        return undefined;
      },
      jsonSchema: {
        input: (options) => toJson(options?.target),
        output: (options) => toJson(options?.target),
      },
    };
  }

  get _input(): Static<T> {
    throw new Error('Type-level _input marker only');
  }

  get _output(): Static<T> {
    throw new Error('Type-level _output marker only');
  }

  parse(input: unknown): Static<T> {
    if (isTypeBoxValid<T>(this.#compiled, input)) {
      return input;
    }
    throw new TypeBoxValidationError(collectIssues(this.#compiled, input));
  }

  safeParse(input: unknown): ContractParseResult<Static<T>> {
    if (isTypeBoxValid<T>(this.#compiled, input)) {
      return { success: true, data: input };
    }
    return {
      success: false,
      error: new TypeBoxValidationError(collectIssues(this.#compiled, input)),
    };
  }

  toJSONSchema(): Record<string, unknown> {
    return cloneJsonSchema(this.#sourceSchema, 'draft-2020-12');
  }
}

class CompiledTypeBoxObjectSchema<T extends TObject<TProperties>> extends CompiledTypeBoxSchema<T>
  implements TypeBoxObjectContractSchema<Static<T>, T['properties']> {
  readonly shape: T['properties'];

  constructor(schema: T) {
    super(schema);
    this.shape = schema.properties;
  }
}

/**
 * Compile a TypeBox schema once via `Compile()` into a reusable Standard Schema v1
 * and NetScript `ContractSchema` adapter (`'~standard'.vendor = 'typebox'`).
 *
 * Uses zero-allocation `compiled.Check(value)` on the hot valid path and only
 * materializes diagnostic issue arrays when validation fails.
 *
 * @param schema TypeBox schema definition to compile once.
 * @returns Reusable Standard Schema v1 and `ContractSchema` wrapper.
 * @example
 * ```ts
 * import Type from 'typebox';
 * import { typeboxSchema } from '@netscript/contracts/typebox';
 *
 * const Item = typeboxSchema(Type.Object({ id: Type.String(), qty: Type.Integer({ minimum: 1 }) }));
 * const parsed = Item.parse({ id: 'item-1', qty: 2 });
 * ```
 */
export function typeboxSchema<T extends TSchema>(schema: T): TypeBoxContractSchema<Static<T>> {
  return new CompiledTypeBoxSchema(schema);
}

/**
 * Compile a TypeBox `Type.Object(...)` schema into a `ContractObjectSchema`-compatible adapter
 * exposing `.shape` for object-shape contract builders alongside compiled `StandardSchemaV1`.
 *
 * @param schema TypeBox `Type.Object(...)` schema to compile and expose `.shape` from.
 * @returns Object-shape contract schema wrapper with `shape` and compiled validation.
 * @example
 * ```ts
 * import Type from 'typebox';
 * import { typeboxObjectSchema } from '@netscript/contracts/typebox';
 *
 * const OrderInput = typeboxObjectSchema(
 *   Type.Object({ orderId: Type.String(), priority: Type.Integer({ minimum: 1 }) }),
 * );
 * const result = OrderInput.safeParse({ orderId: 'ord-1', priority: 1 });
 * ```
 */
export function typeboxObjectSchema<T extends TObject<TProperties>>(
  schema: T,
): TypeBoxObjectContractSchema<Static<T>, T['properties']> {
  return new CompiledTypeBoxObjectSchema(schema);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractTypeBoxJsonSchema(schema: unknown): Record<string, unknown> | null {
  if (!isObjectRecord(schema)) return null;
  const standard = schema['~standard'];
  if (!isObjectRecord(standard) || standard.vendor !== 'typebox') return null;

  const jsonSchema = standard.jsonSchema;
  if (isObjectRecord(jsonSchema) && typeof jsonSchema.input === 'function') {
    const generated: unknown = jsonSchema.input({ target: 'draft-2020-12' });
    if (isObjectRecord(generated)) return generated;
  }
  if (typeof schema.toJSONSchema === 'function') {
    const generated: unknown = schema.toJSONSchema();
    if (isObjectRecord(generated)) return generated;
  }
  return {};
}

/**
 * Create an `@orpc/openapi` `SchemaConverter` adapter so `OpenAPIGenerator` renders exact
 * JSON Schema definitions for contracts using {@link typeboxSchema} or {@link typeboxObjectSchema}.
 *
 * @returns An `@orpc/openapi` `SchemaConverter` handling `'~standard'.vendor === 'typebox'` schemas.
 * @example
 * ```ts
 * import { createTypeBoxOpenApiConverter } from '@netscript/contracts/typebox';
 *
 * const converter = createTypeBoxOpenApiConverter();
 * const handlesTypeBox = converter.condition({ '~standard': { vendor: 'typebox' } });
 * ```
 */
export function createTypeBoxOpenApiConverter(): TypeBoxOpenApiConverter {
  return {
    condition(schema: unknown): boolean {
      return isObjectRecord(schema) &&
        isObjectRecord(schema['~standard']) &&
        schema['~standard'].vendor === 'typebox';
    },
    convert(schema: unknown): [boolean, Record<string, unknown>] {
      return [true, extractTypeBoxJsonSchema(schema) ?? {}];
    },
  };
}
