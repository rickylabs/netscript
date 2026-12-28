import {
  THEME_CODE_MAX_LENGTH,
  themeDocumentSchema,
  themeSettingsSchema,
} from '@netscript/fresh-ui/theme';
import type { PluginHealthSummary } from '@netscript/plugin/health';
import { createToolSchema, isRecord, type ToolSchema } from './schema.ts';
import type { ToolName } from './tool-types.ts';
import { CLI_EXECUTION_IDENTITY_JSON_SCHEMA } from './command-executor-port.ts';
import type { OperationAccessSummary } from './openapi/operation-access.ts';
import * as exportSurfaceShapes from '../application/export-surfaces/export-surface-tool-contracts.ts';
import {
  DB_TOOL_INPUT_SHAPES,
  DB_TOOL_OUTPUT_SHAPES,
  EXECUTE_COMMAND_INPUT_SHAPE,
  EXECUTE_COMMAND_OUTPUT_SHAPE,
} from './db/db-tool-contracts.ts';
import { DOCS_TOOL_INPUT_SHAPES, DOCS_TOOL_OUTPUT_SHAPES } from './docs/docs-tool-contracts.ts';
import {
  TELEMETRY_TOOL_INPUT_SHAPES,
  TELEMETRY_TOOL_OUTPUT_SHAPES,
} from './telemetry/telemetry-tool-contracts.ts';

const objectSchema = (
  properties: Record<string, unknown> = {},
  required: string[] = [],
): Readonly<Record<string, unknown>> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const stringProperty = { type: 'string' } as const;
const limitProperty = { type: 'integer', minimum: 1, maximum: 100 } as const;
const operationAccessValueProperty = { type: 'string', minLength: 1, maxLength: 2000 } as const;
const operationAccessValuesShape = {
  type: 'array',
  maxItems: 50,
  items: operationAccessValueProperty,
} as const;
const operationAccessExample: OperationAccessSummary = {
  authentication: 'required',
  securitySchemes: ['bearerAuth'],
  scopes: ['catalog:read'],
  roles: ['reader'],
};
const operationAccessShape = {
  ...objectSchema({
    authentication: { enum: ['none', 'optional', 'required'] },
    securitySchemes: operationAccessValuesShape,
    scopes: operationAccessValuesShape,
    roles: operationAccessValuesShape,
  }, ['authentication', 'securitySchemes', 'scopes', 'roles']),
  examples: [operationAccessExample],
};
const isObject = (value: unknown): value is Record<string, unknown> => isRecord(value);

/** Compact diagnostic severity. */
export type DoctorStatus = 'pass' | 'warn' | 'fail';

/** One doctor diagnostic check. */
export interface DoctorCheck {
  /** Stable check name. */ readonly name: string;
  /** Check severity. */ readonly status: DoctorStatus;
  /** Bounded human-readable outcome. */ readonly summary: string;
  /** Action that can resolve a warning or failure. */ readonly fix?: string;
  /** Next diagnostic step when the finding involves a service endpoint. */
  readonly operationSchemaHint?: string;
  /** Shared runtime verdict supplied by the host plugin doctor. */
  readonly runtimeHealth?: PluginHealthSummary;
}

/** Doctor check counts grouped by severity. */
export interface DoctorCounts {
  /** Passing checks. */ readonly pass: number;
  /** Warning checks. */ readonly warn: number;
  /** Failing checks. */ readonly fail: number;
}

/** Bounded doctor result. */
export interface DoctorResult {
  /** Overall severity. */ readonly status: DoctorStatus;
  /** Endpoint label that was probed. */ readonly endpoint: string;
  /** Counts grouped by severity. */ readonly counts: DoctorCounts;
  /** Bounded diagnostic checks. */ readonly checks: readonly DoctorCheck[];
  /** Checks grouped by diagnostic family. */ readonly families:
    readonly import('./doctor-check-family.ts').DoctorFamilyResult[];
}

const registryPageProperties = {
  offset: { type: 'integer', minimum: 0, maximum: 100000 },
  limit: { type: 'integer', minimum: 1, maximum: 20 },
};
const registryNameProperty = { type: 'string', minLength: 1, maxLength: 2000 } as const;
const registryPageShape = objectSchema({
  items: {
    type: 'array',
    maxItems: 20,
    items: objectSchema({
      name: stringProperty,
      type: stringProperty,
      title: stringProperty,
      description: stringProperty,
    }, ['name', 'type']),
  },
  total: { type: 'integer', minimum: 0 },
  nextOffset: { type: 'integer', minimum: 0 },
}, ['items', 'total']);

const inputShapes: Record<ToolName, Readonly<Record<string, unknown>>> = {
  list_themes: objectSchema(),
  build_theme: objectSchema({
    base: {
      description: 'A built-in theme ID, an ns2 code, or a version 2 theme document.',
      anyOf: [
        { type: 'string', minLength: 1, maxLength: THEME_CODE_MAX_LENGTH },
        themeDocumentSchema(),
      ],
    },
    settings: themeSettingsSchema(),
  }, ['base']),
  list_registry_items: objectSchema(registryPageProperties),
  search_registry_items: objectSchema({
    ...registryPageProperties,
    query: { type: 'string', minLength: 1, maxLength: 500 },
  }, ['query']),
  view_registry_item: objectSchema({ name: registryNameProperty }, ['name']),
  get_registry_add_command: objectSchema({ name: registryNameProperty }, ['name']),
  ...TELEMETRY_TOOL_INPUT_SHAPES,
  ...DOCS_TOOL_INPUT_SHAPES,
  ...exportSurfaceShapes.EXPORT_SURFACE_INPUT_SHAPES,
  ...DB_TOOL_INPUT_SHAPES,
  list_commands: objectSchema({ filter: stringProperty, limit: limitProperty }),
  execute_command: EXECUTE_COMMAND_INPUT_SHAPE,
  record_drift: objectSchema({
    resource: stringProperty,
    summary: stringProperty,
    details: stringProperty,
  }, ['resource', 'summary']),
  list_api_services: objectSchema(),
  list_service_operations: objectSchema({
    service: stringProperty,
    filter: stringProperty,
    limit: limitProperty,
  }, ['service']),
  get_operation_schema: objectSchema({
    service: stringProperty,
    operation: stringProperty,
    view: { enum: ['request', 'response', 'errors', 'all'] },
  }, ['service', 'operation']),
};

const outputShapes: Record<ToolName, Readonly<Record<string, unknown>>> = {
  ...TELEMETRY_TOOL_OUTPUT_SHAPES,
  ...DOCS_TOOL_OUTPUT_SHAPES,
  ...exportSurfaceShapes.EXPORT_SURFACE_OUTPUT_SHAPES,
  ...DB_TOOL_OUTPUT_SHAPES,
  list_themes: objectSchema({
    themes: { type: 'array', items: themeDocumentSchema() },
  }, ['themes']),
  build_theme: objectSchema({
    document: themeDocumentSchema(),
    code: stringProperty,
    previewUrl: stringProperty,
  }, ['document', 'code', 'previewUrl']),
  list_registry_items: registryPageShape,
  search_registry_items: registryPageShape,
  view_registry_item: objectSchema({ item: { type: 'object' } }, ['item']),
  get_registry_add_command: objectSchema({
    command: { const: 'netscript' },
    args: { type: 'array', minItems: 2, maxItems: 2, items: stringProperty },
  }, ['command', 'args']),
  list_commands: objectSchema({
    count: { type: 'integer' },
    commands: {
      type: 'array',
      maxItems: 100,
      items: objectSchema({
        path: stringProperty,
        description: stringProperty,
        usage: stringProperty,
      }, ['path', 'description', 'usage']),
    },
    executor: CLI_EXECUTION_IDENTITY_JSON_SCHEMA,
  }, ['count', 'commands', 'executor']),
  execute_command: EXECUTE_COMMAND_OUTPUT_SHAPE,
  record_drift: objectSchema({
    recorded: { type: 'boolean' },
    resource: stringProperty,
    receipt: { type: 'object' },
  }, ['recorded', 'resource', 'receipt']),
  list_api_services: objectSchema({
    services: { type: 'array', maxItems: 49 },
    sources: { type: 'array', maxItems: 4 },
    truncated: { type: 'boolean' },
  }, ['services', 'sources', 'truncated']),
  list_service_operations: objectSchema({
    service: stringProperty,
    operations: {
      type: 'array',
      maxItems: 49,
      items: objectSchema({
        operation: stringProperty,
        method: stringProperty,
        path: stringProperty,
        summary: stringProperty,
        tags: { type: 'array', maxItems: 50, items: stringProperty },
        access: operationAccessShape,
      }, ['operation', 'method', 'path', 'summary', 'tags']),
    },
    truncated: { type: 'boolean' },
  }, ['service', 'operations', 'truncated']),
  get_operation_schema: objectSchema({
    service: stringProperty,
    operation: stringProperty,
    method: stringProperty,
    path: stringProperty,
    view: { enum: ['request', 'response', 'errors', 'all'] },
    schema: { type: 'object' },
    curlExample: stringProperty,
    authNote: stringProperty,
    access: operationAccessShape,
  }, ['service', 'operation', 'method', 'path', 'view', 'schema', 'curlExample', 'authNote']),
};

/** Standard-Schema input contracts for the complete v1 tool surface. */
export const TOOL_INPUT_SCHEMAS: Readonly<Record<ToolName, ToolSchema<unknown>>> = Object
  .fromEntries(
    Object.entries(inputShapes).map((
      [name, schema],
    ) => [name, createToolSchema(schema, isObject, `${name} input must be an object`)]),
  ) as Record<ToolName, ToolSchema<unknown>>;

/** Standard-Schema output contracts for the complete v1 tool surface. */
export const TOOL_OUTPUT_SCHEMAS: Readonly<Record<ToolName, ToolSchema<unknown>>> = Object
  .fromEntries(
    Object.entries(outputShapes).map((
      [name, schema],
    ) => [name, createToolSchema(schema, isObject, `${name} output must be an object`)]),
  ) as Record<ToolName, ToolSchema<unknown>>;
