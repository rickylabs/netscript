import type { JsonSchema } from '../schema.ts';
import { TELEMETRY_PROVENANCE_SCHEMA } from './telemetry-provenance-schema.ts';
const stringProperty = { type: 'string' } as const;

/** Analysis schemas colocate sampling evidence with the measured summary contract. */
export const TELEMETRY_ANALYSIS_OUTPUT_SHAPES: Readonly<
  Record<'analyze_service_performance' | 'analyze_db_bottlenecks', JsonSchema>
> = {
  analyze_service_performance: {
    type: 'object',
    properties: {
      provenance: TELEMETRY_PROVENANCE_SCHEMA,
      service: stringProperty,
      sinceUnixMs: { type: 'number' },
      sampleCount: { type: 'integer' },
      errorCount: { type: 'integer' },
      errorRate: { type: 'number' },
      averageDurationMs: { type: 'number' },
      p50DurationMs: { type: 'number' },
      p95DurationMs: { type: 'number' },
      throughputPerMinute: { type: 'number' },
      topOperations: { type: 'array', maxItems: 20 },
    },
    required: [
      'provenance',
      'service',
      'sinceUnixMs',
      'sampleCount',
      'errorCount',
      'errorRate',
      'averageDurationMs',
      'p50DurationMs',
      'p95DurationMs',
      'throughputPerMinute',
      'topOperations',
    ],
    additionalProperties: false,
  },
  analyze_db_bottlenecks: {
    type: 'object',
    properties: {
      provenance: TELEMETRY_PROVENANCE_SCHEMA,
      sinceUnixMs: { type: 'number' },
      sampleCount: { type: 'integer' },
      operations: { type: 'array', maxItems: 20 },
      metrics: {
        type: 'object',
        properties: {
          sampleCount: { type: 'integer', minimum: 1 },
          poolConnectionsMax: { type: 'number' },
          poolPendingMax: { type: 'number' },
          poolUseTimeMsP95: { type: 'number' },
          poolWaitMsP95: { type: 'number' },
          cdcWalLagMsP95: { type: 'number' },
          cdcWalLagMsMax: { type: 'number' },
          lockWaitMsMax: { type: 'number' },
          batchSizeMax: { type: 'number' },
        },
        required: ['sampleCount'],
        additionalProperties: false,
      },
      recommendations: {
        type: 'array',
        maxItems: 10,
        items: {
          type: 'object',
          properties: {
            kind: {
              enum: [
                'n_plus_one_burst',
                'slow_rqb_fanout',
                'pool_exhaustion',
                'lock_wait',
                'cdc_wal_lag',
              ],
            },
            severity: { enum: ['warn', 'fail'] },
            signalSource: { enum: ['spans', 'metrics', 'spans_and_metrics'] },
            summary: stringProperty,
            advice: stringProperty,
            operation: stringProperty,
          },
          required: ['kind', 'severity', 'signalSource', 'summary', 'advice'],
          additionalProperties: false,
        },
      },
    },
    required: ['provenance', 'sinceUnixMs', 'sampleCount', 'operations'],
    additionalProperties: false,
  },
};
