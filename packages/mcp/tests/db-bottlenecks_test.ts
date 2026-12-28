import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { KVAttributes } from '@netscript/telemetry/attributes';
import {
  type DbMetricsSnapshotPort,
  formatDbOperationLabel,
  TOOL_OUTPUT_SCHEMAS,
  validateSchema,
} from '../mod.ts';
import { aggregateDbBottlenecks } from '../src/application/telemetry-aggregation.ts';
import { createAnalyzeDbBottlenecksFlow } from '../src/application/flows/analyze-db-bottlenecks-flow.ts';
import { emptyTelemetryProvenance } from '../src/domain/telemetry/telemetry-diagnostics.ts';
import { FakeTelemetryQuery, span } from './telemetry-fixtures.ts';

Deno.test('formatDbOperationLabel obeys exact 5-branch precedence without bare db.operation.name collapse', () => {
  // 1. netscript.kv.operation wins over everything else.
  assertEquals(
    formatDbOperationLabel(span({
      name: 'raw.span',
      attributes: {
        [KVAttributes.KV_OPERATION]: 'kv.get',
        'db.query.summary': 'SELECT orders',
        'db.operation.name': 'SELECT',
        'db.collection.name': 'orders',
        'db.statement': 'SELECT * FROM orders',
      },
    })),
    'kv.get',
  );

  // 2. [space] db.query.summary (and bare db.query.summary when space absent).
  assertEquals(
    formatDbOperationLabel(span({
      name: 'pg.query',
      attributes: {
        'netscript.db.space': 'billing',
        'db.query.summary': 'SELECT invoices BY tenant_id',
        'db.operation.name': 'SELECT',
        'db.collection.name': 'invoices',
      },
    })),
    '[billing] SELECT invoices BY tenant_id',
  );
  assertEquals(
    formatDbOperationLabel(span({
      name: 'pg.query',
      attributes: {
        'db.query.summary': 'UPDATE orders SET status',
      },
    })),
    'UPDATE orders SET status',
  );

  // 3. db.operation.name + db.collection.name (BOTH required).
  assertEquals(
    formatDbOperationLabel(span({
      name: 'pg.query',
      attributes: {
        'db.operation.name': 'INSERT',
        'db.collection.name': 'audit_events',
        'db.statement': 'INSERT INTO audit_events VALUES (1)',
      },
    })),
    'INSERT audit_events',
  );

  // Bare db.operation.name WITHOUT db.collection.name MUST fall through to sanitized db.statement!
  assertEquals(
    formatDbOperationLabel(span({
      name: 'pg.query',
      attributes: {
        'db.operation.name': 'SELECT',
        'db.statement':
          `SELECT "id" FROM "users" WHERE email = 'alice@example.com' AND age > 21 LIMIT 10`,
      },
    })),
    'SELECT "id" FROM "users" WHERE email = ? AND age > ? LIMIT ?',
  );

  // Bare db.operation.name WITHOUT db.collection.name OR db.statement MUST fall through to span.name!
  assertEquals(
    formatDbOperationLabel(span({
      name: 'drizzle.pg.custom_op',
      attributes: {
        'db.operation.name': 'SELECT',
      },
    })),
    'drizzle.pg.custom_op',
  );

  // 4. Trivial SELECT 1 preserved.
  assertEquals(
    formatDbOperationLabel(span({
      name: 'health',
      attributes: { 'db.statement': ' SELECT   1 ' },
    })),
    'SELECT 1',
  );
});

Deno.test('aggregateDbBottlenecks separates distinct queries across spaces and fires spans-only detectors', () => {
  const nPlusOneSpans = Array.from({ length: 12 }, (_, i) =>
    span({
      traceId: 'trace-burst',
      spanId: `burst-${i}`,
      name: 'db.query',
      startTimeUnixMs: 1_000 + i * 10,
      endTimeUnixMs: 1_000 + i * 10 + 5,
      attributes: {
        'netscript.db.space': 'orders',
        'db.query.summary': 'SELECT line_items BY order_id',
        'db.operation.name': 'SELECT',
      },
    }));

  const slowRqbSpan = span({
    traceId: 'trace-rqb',
    spanId: 'rqb-1',
    name: 'db.query.orders.findMany',
    startTimeUnixMs: 2_000,
    endTimeUnixMs: 2_180,
    attributes: {
      'netscript.db.space': 'orders',
      'netscript.db.query_mode': 'rqb',
      'db.query.summary': 'db.query.orders with: lineItems',
      'db.operation.name': 'SELECT',
    },
  });

  const poolErrSpan = span({
    traceId: 'trace-err',
    spanId: 'err-pool',
    name: 'db.query',
    startTimeUnixMs: 3_000,
    endTimeUnixMs: 3_050,
    statusCode: 2,
    attributes: {
      'netscript.db.space': 'auth',
      'db.query.summary': 'SELECT sessions BY token',
      'error.type': 'db.connection.timeout',
    },
  });

  const lockErrSpan = span({
    traceId: 'trace-err',
    spanId: 'err-lock',
    name: 'db.query',
    startTimeUnixMs: 3_100,
    endTimeUnixMs: 3_140,
    statusCode: 2,
    attributes: {
      'netscript.db.space': 'ledger',
      'db.query.summary': 'UPDATE accounts SET balance',
      'error.type': 'db.tx.deadlock_detected',
    },
  });

  const summary = aggregateDbBottlenecks(
    [...nPlusOneSpans, slowRqbSpan, poolErrSpan, lockErrSpan],
    { sinceUnixMs: 0 },
  );

  // Distinct grouping preserved (zero collapse into a single "SELECT" bucket).
  assertEquals(summary.operations.length, 4);
  assertEquals(summary.metrics, undefined); // No fabricated zeros when no meter samples exist.

  const kinds = new Set((summary.recommendations ?? []).map((r) => r.kind));
  assert(kinds.has('n_plus_one_burst'));
  assert(kinds.has('slow_rqb_fanout'));
  assert(kinds.has('pool_exhaustion'));
  assert(kinds.has('lock_wait'));
  assertFalse(kinds.has('cdc_wal_lag'));

  const burstRec = summary.recommendations?.find((r) => r.kind === 'n_plus_one_burst');
  assertStringIncludes(burstRec?.advice ?? '', 'db.batch()');
  const rqbRec = summary.recommendations?.find((r) => r.kind === 'slow_rqb_fanout');
  assertStringIncludes(rqbRec?.advice ?? '', 'db.select');

  validateSchema(TOOL_OUTPUT_SCHEMAS.analyze_db_bottlenecks, {
    ...summary,
    provenance: emptyTelemetryProvenance({ sinceUnixMs: 0, untilUnixMs: 10_000 }, 'fixture'),
  });
});

Deno.test('analyze_db_bottlenecks ingests OTel meter samples (converting s -> ms) even when spans are empty', async () => {
  const emptySpans = new FakeTelemetryQuery();
  const metricsPort: DbMetricsSnapshotPort = {
    getDbMetrics: () =>
      Promise.resolve([
        { name: 'db.client.connection.count', value: 18, unit: '1', service: 'api' },
        { name: 'db.client.connection.pending_requests', value: 4, unit: '1', service: 'api' },
        { name: 'db.client.connection.use_time', value: 0.75, unit: 's', service: 'api' },
        { name: 'netscript.db.cdc.lag_ms', value: 2_400, unit: 'ms', service: 'api' },
        { name: 'netscript.db.lock.wait_ms', value: 250, unit: 'ms', service: 'api' },
        { name: 'netscript.db.batch.size', value: 50, unit: '1', service: 'api' },
      ]),
  };

  const flow = createAnalyzeDbBottlenecksFlow(emptySpans, () => 10_000, metricsPort);
  const res = await flow({ service: 'api', sinceUnixMs: 0 });
  assert(res.ok);

  const val = res.value as {
    sampleCount: number;
    operations: unknown[];
    metrics: {
      sampleCount: number;
      poolConnectionsMax: number;
      poolPendingMax: number;
      poolUseTimeMsP95: number;
      cdcWalLagMsP95: number;
      cdcWalLagMsMax: number;
      lockWaitMsMax: number;
      batchSizeMax: number;
    };
    recommendations: Array<{ kind: string; signalSource: string; advice: string }>;
  };
  assertEquals(val.sampleCount, 0);
  assertEquals(val.operations.length, 0);
  assertEquals(val.metrics.poolConnectionsMax, 18);
  assertEquals(val.metrics.poolPendingMax, 4);
  assertEquals(val.metrics.poolUseTimeMsP95, 750); // 0.75s -> 750ms
  assertEquals(val.metrics.cdcWalLagMsP95, 2_400);
  assertEquals(val.metrics.cdcWalLagMsMax, 2_400);
  assertEquals(val.metrics.lockWaitMsMax, 250);
  assertEquals(val.metrics.batchSizeMax, 50);

  const recKinds = new Set(val.recommendations.map((r) => r.kind));
  assert(recKinds.has('pool_exhaustion'));
  assert(recKinds.has('lock_wait'));
  assert(recKinds.has('cdc_wal_lag'));
  const cdcRec = val.recommendations.find((r) => r.kind === 'cdc_wal_lag');
  assertEquals(cdcRec?.signalSource, 'metrics');
  assertStringIncludes(cdcRec?.advice ?? '', 'netscript db doctor');

  validateSchema(TOOL_OUTPUT_SCHEMAS.analyze_db_bottlenecks, val);
});

Deno.test('summarizeDbRuntimeMetrics handles 200k samples stack-safely and pool exhaustion omits absent metrics', async () => {
  const emptySpans = new FakeTelemetryQuery();
  const largeSamples = Array.from({ length: 200_000 }, (_, i) => ({
    name: 'db.client.connection.count',
    value: i + 1,
    unit: '1' as const,
    service: 'api',
  }));
  const waitOnlySamples = [
    ...largeSamples,
    { name: 'db.client.connection.wait_time', value: 0.08, unit: 's' as const, service: 'api' },
  ];
  const flow = createAnalyzeDbBottlenecksFlow(emptySpans, () => 10_000, {
    getDbMetrics: () => Promise.resolve(waitOnlySamples),
  });
  const res = await flow({ service: 'api', sinceUnixMs: 0 });
  assert(res.ok);
  const val = res.value as {
    metrics: { poolConnectionsMax: number; poolWaitMsP95: number };
    recommendations: Array<{ kind: string; summary: string }>;
  };
  assertEquals(val.metrics.poolConnectionsMax, 200_000);
  assertEquals(val.metrics.poolWaitMsP95, 80);
  const poolRec = val.recommendations.find((r) => r.kind === 'pool_exhaustion');
  assert(poolRec !== undefined);
  assertStringIncludes(poolRec.summary, 'wait_time p95=80 ms');
  assertFalse(poolRec.summary.includes('pending max=0'));
  assertFalse(poolRec.summary.includes('use_time p95=0'));
});

Deno.test('aggregateDbBottlenecks does not report pool_exhaustion for db.query.invalid_input or db.query.failed spans', () => {
  const nonOutageSummary = aggregateDbBottlenecks(
    [
      span({
        traceId: 'trace-data-1',
        spanId: 'span-data-1',
        name: 'SELECT members',
        startTimeUnixMs: 1_000,
        endTimeUnixMs: 1_004,
        statusCode: 2,
        attributes: {
          'db.system.name': 'postgresql',
          'db.operation.name': 'SELECT',
          'db.query.summary': 'SELECT members',
          'error.type': 'db.query.invalid_input',
        },
      }),
      span({
        traceId: 'trace-data-2',
        spanId: 'span-data-2',
        name: 'SELECT missing',
        startTimeUnixMs: 2_000,
        endTimeUnixMs: 2_003,
        statusCode: 2,
        attributes: {
          'db.system.name': 'postgresql',
          'db.operation.name': 'SELECT',
          'db.query.summary': 'SELECT missing',
          'error.type': 'db.query.failed',
        },
      }),
    ],
    { sinceUnixMs: 0 },
  );
  assertEquals(nonOutageSummary.sampleCount, 2);
  assertFalse((nonOutageSummary.recommendations ?? []).some((r) => r.kind === 'pool_exhaustion'));

  const outageSummary = aggregateDbBottlenecks(
    [
      span({
        traceId: 'trace-outage-1',
        spanId: 'span-outage-1',
        name: 'SELECT members',
        startTimeUnixMs: 3_000,
        endTimeUnixMs: 3_010,
        statusCode: 2,
        attributes: {
          'db.system.name': 'postgresql',
          'db.operation.name': 'SELECT',
          'db.query.summary': 'SELECT members',
          'error.type': 'db.connection.unavailable',
        },
      }),
    ],
    { sinceUnixMs: 0 },
  );
  assertEquals(outageSummary.sampleCount, 1);
  assert((outageSummary.recommendations ?? []).some((r) => r.kind === 'pool_exhaustion'));
});
