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

function decodeJsonPointerSegment(segment: string): PropertyKey {
  const unescaped = segment.replaceAll('~1', '/').replaceAll('~0', '~');
  if (/^(?:0|[1-9]\d*)$/.test(unescaped)) {
    return Number.parseInt(unescaped, 10);
  }
  return unescaped;
}

function parseInstancePath(instancePath: string): readonly PropertyKey[] | undefined {
  if (!instancePath || instancePath === '/') return undefined;
  const trimmed = instancePath.startsWith('/') ? instancePath.slice(1) : instancePath;
  if (!trimmed) return undefined;
  return trimmed.split('/').map(decodeJsonPointerSegment);
}

function cloneJsonValue(value: unknown): unknown {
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
      const cloned = cloneJsonValue(item);
      return cloned === undefined ? null : cloned;
    });
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key.startsWith('~')) continue;
      const cloned = cloneJsonValue(entry);
      if (cloned !== undefined) {
        out[key] = cloned;
      }
    }
    return out;
  }
  return undefined;
}

function cloneJsonSchema(schema: Record<string, unknown> | TSchema): Record<string, unknown> {
  const cloned = cloneJsonValue(schema);
  return typeof cloned === 'object' && cloned !== null && !Array.isArray(cloned)
    ? cloned as Record<string, unknown>
    : {};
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
    const path = parseInstancePath(err.instancePath);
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

  constructor(schema: T) {
    this.rawSchema = cloneJsonSchema(schema);
    const compiled = Compile(schema);
    this.#compiled = compiled;
    const toJson = (): Record<string, unknown> => cloneJsonSchema(schema);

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
        input: () => toJson(),
        output: () => toJson(),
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
    return cloneJsonSchema(this.rawSchema);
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
