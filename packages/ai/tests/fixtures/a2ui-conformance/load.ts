/**
 * Loads the pinned A2UI conformance cases and converts their JSON Schema catalogs into
 * {@link A2uiCatalogDefinition}s.
 *
 * @module
 */

import type {
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiFunctionAllowedCaller,
  A2uiFunctionReturnType,
  A2uiFunctionSchema,
  AgentToRendererMessage,
} from '../../../src/a2ui/mod.ts';

type Json = Readonly<Record<string, unknown>>;

/** Expected failure of a case. */
export interface ConformanceError {
  readonly category: 'ParseError' | 'ValidationError';
  readonly message?: string;
}

/** One `compile` case. */
export interface CompileCase {
  readonly name: string;
  readonly catalogs: readonly string[];
  readonly input: string;
  readonly expect?: readonly AgentToRendererMessage[];
  readonly expect_error?: ConformanceError;
  readonly expect_present?: readonly string[];
}

/** One `decompile` case. */
export interface DecompileCase {
  readonly name: string;
  readonly catalogs: readonly (string | Json)[];
  readonly messages: readonly AgentToRendererMessage[];
  readonly expect_contains?: readonly string[];
  readonly expect_absent?: readonly string[];
  readonly expect_round_trip?: boolean;
  readonly expect_recompiled?: readonly AgentToRendererMessage[];
  readonly expect_error?: ConformanceError;
}

/** One `parse_chunk` case. */
export interface StreamCase {
  readonly name: string;
  readonly catalogs: readonly string[];
  readonly args?: { readonly after_rejected_block?: string };
  readonly steps: readonly {
    readonly input: string;
    readonly expect_error?: ConformanceError;
    readonly expect?: readonly {
      readonly a2ui?: readonly AgentToRendererMessage[];
      readonly text?: string;
    }[];
  }[];
  readonly expect_close?: Json;
  readonly expect_error?: ConformanceError;
}

function read(name: string): unknown {
  return JSON.parse(Deno.readTextFileSync(new URL(`./${name}`, import.meta.url)));
}

const RAW_CATALOGS = read('catalogs.json') as Readonly<Record<string, Json>>;

/** `compile` cases of Express. */
export const EXPRESS_COMPILE_CASES = read('express-compile.json') as readonly CompileCase[];
/** `decompile` cases of Express. */
export const EXPRESS_DECOMPILE_CASES = read('express-decompile.json') as readonly DecompileCase[];
/** Streaming cases of Express. */
export const EXPRESS_STREAM_CASES = read('express-stream.json') as readonly StreamCase[];
/** `compile` cases of Elemental. */
export const ELEMENTAL_COMPILE_CASES = read('elemental-compile.json') as readonly CompileCase[];
/** `decompile` cases of Elemental. */
export const ELEMENTAL_DECOMPILE_CASES = read(
  'elemental-decompile.json',
) as readonly DecompileCase[];

const ENVELOPE_KEYS = new Set(['id', 'component', '@catalogId', '@metadata', '@accessibility']);
const DYNAMIC_TYPES: Readonly<Record<string, string>> = {
  DynamicString: 'string',
  DynamicNumber: 'number',
  DynamicBoolean: 'boolean',
  DynamicStringList: 'array',
};

function record(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function refName(schema: Json): string | undefined {
  return typeof schema.$ref === 'string' ? schema.$ref.split('/').pop() : undefined;
}

/** Follows a `$ref` into the catalog's own `$defs`. References to common types stay as they are. */
function resolve(schema: Json, catalog: Json): Json {
  if (typeof schema.$ref !== 'string' || !schema.$ref.startsWith('#/')) return schema;
  let node: unknown = catalog;
  for (const segment of schema.$ref.slice(2).split('/')) node = record(node)[segment];
  return resolve(record(node), catalog);
}

/** Lists the properties an object schema declares itself or through `allOf`. */
function declaredProperties(schema: Json, catalog: Json): readonly [string, unknown][] {
  const own = resolve(schema, catalog);
  return [
    ...list(own.allOf).flatMap((part) => declaredProperties(record(part), catalog)),
    ...Object.entries(record(own.properties)),
  ];
}

function describeProperty(schema: Json, catalog: Json): Json {
  const own = resolve(schema, catalog);
  const ref = refName(own);
  if (ref === 'Child' || ref === 'ComponentId') {
    return { type: 'string', kind: 'child', allowBinding: false };
  }
  if (ref === 'ChildList') return { kind: 'childList', allowBinding: false };
  if (ref === 'Action') return { type: 'object', kind: 'action', allowBinding: false };
  if (ref?.startsWith('Dynamic')) {
    return {
      ...(Object.hasOwn(DYNAMIC_TYPES, ref) ? { type: DYNAMIC_TYPES[ref] } : {}),
      allowBinding: true,
    };
  }
  const members = [...list(own.oneOf), ...list(own.anyOf), ...list(own.allOf)]
    .map((member) => describeProperty(record(member), catalog));
  if (members.length > 0) {
    const merged = Object.assign({}, ...members) as Record<string, unknown>;
    const types = new Set(members.map((member) => member.type).filter(Boolean));
    if (types.size > 1) delete merged.type;
    return { ...merged, allowBinding: members.some((member) => member.allowBinding === true) };
  }
  if (own.type === undefined && own.enum === undefined) return { allowBinding: true };
  const itemProperties = Object.fromEntries(
    declaredProperties(record(own.items), catalog).map(([key, value]) => [
      key,
      describeProperty(record(value), catalog),
    ]),
  );
  const isOptions = Object.hasOwn(itemProperties, 'label') &&
    Object.hasOwn(itemProperties, 'value') && Object.keys(itemProperties).length === 2;
  return {
    ...(typeof own.type === 'string' ? { type: own.type } : {}),
    ...(own.enum !== undefined ? { enum: own.enum } : {}),
    ...(own.default !== undefined ? { default: own.default } : {}),
    ...(isOptions ? { kind: 'options' } : {}),
    ...(Object.keys(itemProperties).length > 0 ? { itemProperties } : {}),
    // An object schema without declared keys is a plain map. Its values are data and may bind.
    allowBinding: own.type === 'object' && own.properties === undefined,
  };
}

function convertComponent(name: string, schema: Json, catalog: Json): A2uiComponentSchema {
  const properties: Record<string, Json> = {};
  const required = new Set<string>();
  let checkable = false;
  const visit = (part: Json): void => {
    const own = resolve(part, catalog);
    if (refName(own) === 'Checkable') checkable = true;
    for (const mixin of list(own.allOf)) visit(record(mixin));
    for (const [key, value] of Object.entries(record(own.properties))) {
      if (key === 'checks' || key === '@checks') checkable = true;
      else if (!ENVELOPE_KEYS.has(key)) properties[key] = describeProperty(record(value), catalog);
    }
    for (const key of list(own.required)) required.add(String(key));
  };
  visit(schema);
  if (checkable) properties.checks = { type: 'array', kind: 'checks', allowBinding: false };
  return {
    name,
    properties,
    requiredProps: [...required].filter((key) => Object.hasOwn(properties, key)),
    checkable,
  };
}

function convertFunction(name: string, schema: Json, catalog: Json): A2uiFunctionSchema {
  const args = record(record(schema.properties).args);
  const argTypes = Object.fromEntries(
    Object.entries(record(args.properties)).flatMap(([key, value]) => {
      const { type } = describeProperty(record(value), catalog);
      return typeof type === 'string' ? [[key, type]] : [];
    }),
  );
  return {
    name,
    returnType: (schema.returnType ?? 'any') as A2uiFunctionReturnType,
    argOrder: Object.keys(record(args.properties)),
    requiredArgs: list(args.required).map(String),
    argTypes,
    ...(schema.allowedCallers !== undefined
      ? { allowedCallers: schema.allowedCallers as A2uiFunctionAllowedCaller }
      : {}),
    ...(schema.requiresUserActivation === true ? { requiresUserActivation: true } : {}),
  };
}

/** Loads one catalog by the name a case uses, or converts an inline one. */
export function loadConformanceCatalog(source: string | Json): A2uiCatalogDefinition {
  const raw = typeof source === 'string' ? record(RAW_CATALOGS[source]) : source;
  if (typeof raw.catalogId !== 'string') throw new Error(`Unknown catalog ${String(source)}.`);
  return {
    catalogId: raw.catalogId,
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    components: Object.fromEntries(
      Object.entries(record(raw.components)).map(([name, schema]) => [
        name,
        convertComponent(name, record(schema), raw),
      ]),
    ),
    functions: Object.fromEntries(
      Object.entries(record(raw.functions)).map(([name, schema]) => [
        name,
        convertFunction(name, record(schema), raw),
      ]),
    ),
  };
}
