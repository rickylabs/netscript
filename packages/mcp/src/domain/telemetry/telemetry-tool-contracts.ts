import type { JsonSchema } from '../schema.ts';
import { TELEMETRY_ANALYSIS_OUTPUT_SHAPES } from './telemetry-analysis-schemas.ts';
import { TELEMETRY_PROVENANCE_SCHEMA } from './telemetry-provenance-schema.ts';

const objectSchema = (
  properties: Record<string, unknown> = {},
  required: string[] = [],
): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const stringProperty = { type: 'string' } as const;
const limitProperty = { type: 'integer', minimum: 1, maximum: 100 } as const;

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

/** Telemetry, runtime health, and doctor tool names. */
export type TelemetryToolName =
  | 'get_app_status'
  | 'list_runs'
  | 'get_run'
  | 'get_recent_errors'
  | 'get_last_job_result'
  | 'analyze_service_performance'
  | 'analyze_db_bottlenecks'
  | 'doctor';

/** Input JSON Schemas for telemetry, runtime health, and doctor tools. */
export const TELEMETRY_TOOL_INPUT_SHAPES: Readonly<Record<TelemetryToolName, JsonSchema>> = {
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
};

/** Output JSON Schemas for telemetry, runtime health, and doctor tools. */
export const TELEMETRY_TOOL_OUTPUT_SHAPES: Readonly<Record<TelemetryToolName, JsonSchema>> = {
  ...TELEMETRY_ANALYSIS_OUTPUT_SHAPES,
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
};
