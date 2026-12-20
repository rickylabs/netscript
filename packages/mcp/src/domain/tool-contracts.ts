import {
  THEME_CODE_MAX_LENGTH,
  themeDocumentSchema,
  themeSettingsSchema,
} from '@netscript/fresh-ui/theme';
import { TELEMETRY_ANALYSIS_OUTPUT_SHAPES } from './telemetry/telemetry-analysis-schemas.ts';
import { TELEMETRY_PROVENANCE_SCHEMA } from './telemetry/telemetry-provenance-schema.ts';
import type { PluginHealthSummary } from '@netscript/plugin/health';
import { createToolSchema, isRecord, type ToolSchema } from './schema.ts';
import type { ToolName } from './tool-types.ts';
import { CLI_EXECUTION_IDENTITY_JSON_SCHEMA } from './command-executor-port.ts';
import type { OperationAccessSummary } from './openapi/operation-access.ts';
import * as exportSurfaceShapes from '../application/export-surfaces/export-surface-tool-contracts.ts';
import {
  GUIDANCE_CONFIDENCE_LEVELS,
  GUIDANCE_LINK_RELATIONS,
  GUIDANCE_MAX_CODE_CHARACTERS,
  GUIDANCE_MAX_CODE_EXCERPTS_PER_RECOMMENDATION,
  GUIDANCE_MAX_EXCERPT_CHARACTERS,
  GUIDANCE_MAX_FALLBACK_CHARACTERS,
  GUIDANCE_MAX_INTENT_CHARACTERS,
  GUIDANCE_MAX_RECOMMENDATIONS,
  GUIDANCE_MAX_RELATED_LINKS,
  GUIDANCE_MAX_WHY_CHARACTERS,
  GUIDANCE_STAGES,
} from './docs/guidance-contract.ts';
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
const docsCitationShape = objectSchema({
  frameworkVersion: stringProperty,
  sha256: { type: 'string', minLength: 64, maxLength: 64 },
}, ['frameworkVersion', 'sha256']);
const limitProperty = { type: 'integer', minimum: 1, maximum: 100 } as const;
const searchLimitProperty = { type: 'integer', minimum: 1, maximum: 20 } as const;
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
const doctorCountsShape = objectSchema({
  pass: { type: 'integer' },
  warn: { type: 'integer' },
  fail: { type: 'integer' },
}, ['pass', 'warn', 'fail']);
const resourceHealthShape = objectSchema({
  name: stringProperty,
  status: { enum: ['healthy', 'unhealthy', 'unknown'] },
  state: stringProperty,
}, ['name', 'status', 'state']);
const pluginHealthShape = objectSchema({
  pluginName: stringProperty,
  status: { enum: ['healthy', 'degraded', 'unhealthy', 'unknown'] },
  apiResources: { type: 'array', items: stringProperty },
  childResources: { type: 'array', items: stringProperty },
  apis: { type: 'array', items: resourceHealthShape },
  children: { type: 'array', items: resourceHealthShape },
}, ['pluginName', 'status', 'apiResources', 'childResources', 'apis', 'children']);
const doctorCheckShape = objectSchema({
  name: stringProperty,
  status: { enum: ['pass', 'warn', 'fail'] },
  summary: stringProperty,
  fix: stringProperty,
  operationSchemaHint: stringProperty,
  runtimeHealth: pluginHealthShape,
}, ['name', 'status', 'summary']);
const doctorFamilyShape = objectSchema({
  name: { enum: ['telemetry', 'aspire', 'project', 'plugins'] },
  status: { enum: ['pass', 'warn', 'fail'] },
  counts: doctorCountsShape,
  checks: { type: 'array', maxItems: 20, items: doctorCheckShape },
}, ['name', 'status', 'counts', 'checks']);
const guidanceCitationShape = objectSchema({
  slug: stringProperty,
  section: stringProperty,
  heading: stringProperty,
}, ['slug', 'section', 'heading']);
const guidanceCodeShape = objectSchema({
  language: stringProperty,
  code: { type: 'string', maxLength: GUIDANCE_MAX_CODE_CHARACTERS },
  source: guidanceCitationShape,
}, ['language', 'code', 'source']);
const guidanceRecommendationShape = objectSchema({
  stage: { enum: [...GUIDANCE_STAGES] },
  slug: stringProperty,
  section: stringProperty,
  heading: stringProperty,
  why: { type: 'string', maxLength: GUIDANCE_MAX_WHY_CHARACTERS },
  excerpt: { type: 'string', maxLength: GUIDANCE_MAX_EXCERPT_CHARACTERS },
  code: {
    type: 'array',
    maxItems: GUIDANCE_MAX_CODE_EXCERPTS_PER_RECOMMENDATION,
    items: guidanceCodeShape,
  },
}, ['stage', 'slug', 'section', 'heading', 'why', 'excerpt', 'code']);
const guidanceRelatedShape = objectSchema({
  relation: { enum: [...GUIDANCE_LINK_RELATIONS] },
  slug: stringProperty,
  section: stringProperty,
  heading: stringProperty,
}, ['relation', 'slug', 'section', 'heading']);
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
  get_app_status: objectSchema({
    service: stringProperty,
    sinceUnixMs: { type: 'number' },
    limit: limitProperty,
  }),
  list_runs: objectSchema({
    domain: stringProperty,
    status: stringProperty,
    service: stringProperty,
    sinceUnixMs: { type: 'number' },
    limit: limitProperty,
  }),
  get_run: objectSchema({ id: stringProperty }, ['id']),
  get_recent_errors: objectSchema({
    service: stringProperty,
    domain: stringProperty,
    sinceUnixMs: { type: 'number' },
    limit: limitProperty,
  }),
  get_last_job_result: objectSchema({
    jobId: stringProperty,
    jobName: stringProperty,
    service: stringProperty,
    sinceUnixMs: { type: 'number' },
  }),
  analyze_service_performance: objectSchema({
    service: stringProperty,
    sinceUnixMs: { type: 'number' },
    limit: limitProperty,
  }, ['service']),
  analyze_db_bottlenecks: objectSchema({
    service: stringProperty,
    sinceUnixMs: { type: 'number' },
    limit: limitProperty,
  }),
  doctor: objectSchema({ endpoint: stringProperty, resource: stringProperty }),
  search_docs: objectSchema({ query: stringProperty, limit: searchLimitProperty }, ['query']),
  list_docs: objectSchema({ limit: limitProperty }),
  get_doc: objectSchema({
    slug: { type: 'string', minLength: 1, maxLength: 2000 },
    section: { type: 'string', minLength: 1, maxLength: 2000 },
    full: { type: 'boolean' },
    cursor: { type: 'string', minLength: 1, maxLength: 128 },
  }, ['slug']),
  find_guidance: objectSchema({
    intent: {
      type: 'string',
      minLength: 1,
      maxLength: GUIDANCE_MAX_INTENT_CHARACTERS,
    },
    limit: { type: 'integer', minimum: 1, maximum: GUIDANCE_MAX_RECOMMENDATIONS },
  }, ['intent']),
  ...exportSurfaceShapes.EXPORT_SURFACE_INPUT_SHAPES,
  list_commands: objectSchema({ filter: stringProperty, limit: limitProperty }),
  execute_command: objectSchema({
    command: stringProperty,
    args: { type: 'array', items: stringProperty, maxItems: 32 },
    resource: stringProperty,
  }, ['command']),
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
  ...TELEMETRY_ANALYSIS_OUTPUT_SHAPES,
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
  get_app_status: objectSchema({
    provenance: TELEMETRY_PROVENANCE_SCHEMA,
    diagnostic: stringProperty,
    status: { enum: ['pass', 'warn', 'fail'] },
    counts: { type: 'object' },
    domains: { type: 'array', maxItems: 5 },
    pluginHealth: { type: 'array', maxItems: 20, items: pluginHealthShape },
    healthStatus: { enum: ['healthy', 'degraded', 'unhealthy', 'unknown'] },
    runtimeChecks: { type: 'array', maxItems: 20, items: doctorCheckShape },
  }, ['status', 'counts', 'domains', 'provenance']),
  list_runs: objectSchema({ count: { type: 'integer' }, runs: { type: 'array', maxItems: 100 } }, [
    'count',
    'runs',
  ]),
  get_run: objectSchema({
    id: stringProperty,
    summary: stringProperty,
    traceId: stringProperty,
    outcome: stringProperty,
    errorMessage: stringProperty,
    spans: { type: 'array', maxItems: 50 },
    logs: { type: 'array', maxItems: 20 },
  }, ['id', 'summary']),
  get_recent_errors: objectSchema({
    count: { type: 'integer' },
    groups: { type: 'array', maxItems: 20 },
  }, ['count', 'groups']),
  get_last_job_result: objectSchema({
    found: { type: 'boolean' },
    jobName: stringProperty,
    jobId: stringProperty,
    status: stringProperty,
    outcome: stringProperty,
    exitCode: { type: 'number' },
    startUnixMs: { type: 'number' },
    completedUnixMs: { type: 'number' },
    durationMs: { type: 'number' },
    errorMessage: stringProperty,
    traceId: stringProperty,
  }, ['found']),

  doctor: objectSchema({
    status: { enum: ['pass', 'warn', 'fail'] },
    endpoint: stringProperty,
    counts: doctorCountsShape,
    checks: { type: 'array', maxItems: 20, items: doctorCheckShape },
    families: { type: 'array', maxItems: 4, items: doctorFamilyShape },
  }, ['status', 'endpoint', 'counts', 'checks', 'families']),
  search_docs: objectSchema({
    citation: docsCitationShape,
    confidence: { enum: ['low'] },
    fallback: { type: 'string', maxLength: GUIDANCE_MAX_FALLBACK_CHARACTERS },
    count: { type: 'integer' },
    matches: {
      type: 'array',
      maxItems: 20,
      items: objectSchema({
        slug: stringProperty,
        title: stringProperty,
        snippet: stringProperty,
        score: { type: 'number' },
      }, ['slug', 'title', 'snippet', 'score']),
    },
  }, ['count', 'matches']),
  list_docs: objectSchema({
    citation: docsCitationShape,
    count: { type: 'integer' },
    corpus: objectSchema({
      kind: { enum: ['filesystem', 'embedded'] },
      root: { type: ['string', 'null'] },
      documentCount: { type: 'integer' },
    }, ['kind', 'root', 'documentCount']),
    docs: {
      type: 'array',
      maxItems: 100,
      items: objectSchema({
        slug: stringProperty,
        title: stringProperty,
        description: stringProperty,
      }, ['slug', 'title', 'description']),
    },
  }, ['count', 'corpus', 'docs']),
  get_doc: objectSchema({
    citation: docsCitationShape,
    contractVersion: { enum: [2] },
    mode: { enum: ['verbatim', 'extract', 'full'] },
    description: stringProperty,
    outline: {
      type: 'array',
      items: objectSchema({
        heading: stringProperty,
        slug: stringProperty,
        characters: { type: 'integer', minimum: 0 },
      }, ['heading', 'slug', 'characters']),
    },
    omitted: objectSchema({
      blocks: { type: 'integer', minimum: 0 },
      characters: { type: 'integer', minimum: 0 },
    }, ['blocks', 'characters']),
    nextCursor: { type: 'string', maxLength: 128 },
    slug: stringProperty,
    title: stringProperty,
    section: stringProperty,
    content: stringProperty,
    redirectedFrom: stringProperty,
  }, [
    'slug',
    'title',
    'content',
    'mode',
    'contractVersion',
  ]),
  find_guidance: objectSchema({
    citation: docsCitationShape,
    intent: { type: 'string', maxLength: GUIDANCE_MAX_INTENT_CHARACTERS },
    confidence: { enum: [...GUIDANCE_CONFIDENCE_LEVELS] },
    recommendations: {
      type: 'array',
      maxItems: GUIDANCE_MAX_RECOMMENDATIONS,
      items: guidanceRecommendationShape,
    },
    related: {
      type: 'array',
      maxItems: GUIDANCE_MAX_RELATED_LINKS,
      items: guidanceRelatedShape,
    },
    fallback: { type: 'string', maxLength: GUIDANCE_MAX_FALLBACK_CHARACTERS },
    truncated: { type: 'boolean' },
  }, ['intent', 'confidence', 'recommendations', 'related', 'truncated']),
  ...exportSurfaceShapes.EXPORT_SURFACE_OUTPUT_SHAPES,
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
  execute_command: objectSchema({
    executor: CLI_EXECUTION_IDENTITY_JSON_SCHEMA,
    status: { enum: ['pass', 'fail'] },
    exitCode: { type: 'integer' },
    durationMs: { type: 'number' },
    outputTail: stringProperty,
    truncated: { type: 'boolean' },
    timedOut: { type: 'boolean' },
  }, ['executor', 'status', 'exitCode', 'durationMs', 'outputTail', 'truncated', 'timedOut']),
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
