import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { createPool } from 'drizzle-orm/postgres';
import {
  ROOT_CONTEXT,
  SpanKind,
  type SpanOptions,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import type { DbTelemetryPort } from '@netscript/database/ports';
import {
  type Attributes,
  getTracer,
  type MeterPort,
  type ObservableCallback,
} from '@netscript/telemetry';
import {
  type DbOperation,
  type DbQueryRecord,
  type DbTelemetryOptions,
  instrument,
  type InstrumentedConnection,
} from '../src/telemetry/mod.ts';

const marker = 'forbidden_private_payload';
const fault = Object.assign(new Error('DETAIL: Key (email)=(' + marker + ')'), {
  code: '23505',
  constraint: marker,
  detail: marker,
});
const info = {
  sql: marker + ' SELECT $1',
  host: marker,
  database: 'postgres://user:' + marker + '@host/db',
  statementName: marker,
  prepared: true,
  paramCount: 1,
};
const measurement = {
  unit: 'us',
  total: 1500,
  queueWait: 200,
  write: 220,
  ttfb: 900,
  download: 180,
  decode: 10,
  bytesSent: 1,
  bytesReceived: 2,
  rowCount: 1,
  columnCount: 1,
  command: marker,
  prepared: true,
  statementName: marker,
  error: fault,
} as const;
const key = Symbol('request');
const scope = { rlsActive: true, txDepth: 2, tenant_id: marker, actor_id: marker, label: marker };
const read: DbOperation = {
  name: 'orders.read',
  operation: 'SELECT',
  space: 'sales',
  namespace: 'sales',
  collection: 'orders',
};
const write: DbOperation = {
  name: 'orders.add',
  operation: 'INSERT',
  space: 'writes',
  namespace: 'public',
  collection: 'invoices',
};

function recording(flush = () => Promise.resolve()) {
  const spans: Array<{ name: string; options?: SpanOptions; parent: unknown; events: unknown[] }> =
    [];
  const logs: DbQueryRecord[] = [];
  const samples: Array<{ name: string; value: number; attrs?: Attributes }> = [];
  const gauges = new Map<string, ObservableCallback>();
  const units = new Map<string, string | undefined>();
  let flushes = 0;
  const meter: MeterPort = {
    getMeter() {
      return {
        createCounter() {
          throw new Error('Unexpected counter');
        },
        createHistogram(name, options) {
          units.set(name, options?.unit);
          return {
            record(value, attrs) {
              samples.push({ name, value, attrs });
            },
          };
        },
        createObservableGauge(name, options) {
          units.set(name, options?.unit);
          return {
            addCallback(f) {
              gauges.set(name, f);
            },
            removeCallback(f) {
              if (gauges.get(name) === f) gauges.delete(name);
            },
          };
        },
      };
    },
    async forceFlush() {
      flushes++;
      for (const [name, callback] of gauges) {
        await callback({
          observe(value, attrs) {
            samples.push({ name, value, attrs });
          },
        });
      }
      await flush();
    },
  };
  const tracer: DbTelemetryOptions['tracer'] = {
    startSpan(name, options, parent) {
      const events: unknown[] = [];
      spans.push({ name, options, parent: parent?.getValue(key), events });
      return {
        setAttributes: (attrs: Attributes) => events.push(attrs),
        setAttribute: (name, value) => events.push([name, value]),
        recordException: (exception) => events.push(exception),
        setStatus: (status) => events.push(status),
        end: () => events.push('end'),
      };
    },
  };
  const options: DbTelemetryOptions = {
    target: 'primary',
    database: 'app',
    operations: [read, write],
    meter,
    tracer,
    log(event) {
      logs.push(event);
    },
  };
  return {
    options,
    spans,
    logs,
    samples,
    units,
    gauges,
    get flushes() {
      return flushes;
    },
  };
}

function start(c: InstrumentedConnection) {
  return c.plugin.onQueryStart!(info);
}

Deno.test('overlapping reservations preserve parents and filter actual Drizzle success and error paths', async () => {
  const out = recording();
  const db = instrument(out.options);
  const kernel: DbTelemetryPort = db;
  const a = db.connection(), b = db.connection();
  const pause = Promise.withResolvers<void>();
  const first = a.run(
    read.name,
    { ...scope, parent: ROOT_CONTEXT.setValue(key, 'A') },
    async () => {
      const token = start(a);
      await pause.promise;
      a.plugin.onQueryEnd!(token, info, measurement);
      a.plugin.onQueryError!(token, info, fault, measurement);
      return 42;
    },
  );
  await b.run(write.name, {
    ...scope,
    rlsActive: false,
    txDepth: 0,
    parent: ROOT_CONTEXT.setValue(key, 'B'),
  }, () => {
    const token = start(b);
    a.plugin.onQueryEnd!(token, info, measurement);
    b.plugin.onQueryEnd!({ ...Object(token) }, info, measurement);
    assertEquals(kernel.snapshotMetrics(), { queries: 2, inFlight: 2, failures: 0, durationMs: 0 });
    b.plugin.onQueryError!(token, info, fault, { ...measurement, unit: 'ms', total: 3 });
    return Promise.resolve();
  });
  assertEquals(kernel.snapshotMetrics(), { queries: 2, inFlight: 1, failures: 1, durationMs: 3 });
  pause.resolve();
  assertEquals(await first, 42);
  assertEquals(kernel.snapshotMetrics(), { queries: 2, inFlight: 0, failures: 1, durationMs: 4.5 });
  assert(Object.isFrozen(kernel.snapshotMetrics()));
  const code = 'db.constraint.unique';
  assertEquals(out.spans, [
    {
      name: 'SELECT orders',
      parent: 'A',
      options: {
        kind: SpanKind.CLIENT,
        attributes: {
          'db.system.name': 'postgresql',
          'netscript.db.target': 'primary',
          'netscript.db.space': 'sales',
          'db.operation.name': 'SELECT',
          'db.namespace': 'app.sales',
          'db.collection.name': 'orders',
          'db.query.summary': 'SELECT orders',
          'netscript.db.rls_active': true,
          'netscript.db.tx_depth': 2,
        },
      },
      events: ['end'],
    },
    {
      name: 'INSERT invoices',
      parent: 'B',
      options: {
        kind: SpanKind.CLIENT,
        attributes: {
          'db.system.name': 'postgresql',
          'netscript.db.target': 'primary',
          'netscript.db.space': 'writes',
          'db.operation.name': 'INSERT',
          'db.namespace': 'app.public',
          'db.collection.name': 'invoices',
          'db.query.summary': 'INSERT invoices',
          'netscript.db.rls_active': false,
          'netscript.db.tx_depth': 0,
        },
      },
      events: [
        ['error.type', code],
        { name: code, message: code },
        { code: SpanStatusCode.ERROR },
        'end',
      ],
    },
  ]);
  assertEquals(out.logs, [
    {
      target: 'primary',
      space: 'writes',
      summary: 'INSERT invoices',
      durationMs: 3,
      errorType: code,
    },
    {
      target: 'primary',
      space: 'sales',
      summary: 'SELECT orders',
      durationMs: 1.5,
      errorType: undefined,
    },
  ]);
  assert(out.logs.every(Object.isFrozen));
  assertEquals(out.samples.map((s) => s.value), [0.003, 0.0015]);
  assertEquals(out.samples[0].attrs, {
    'db.system.name': 'postgresql',
    'netscript.db.target': 'primary',
    'netscript.db.space': 'writes',
    'db.operation.name': 'INSERT',
    'error.type': code,
  });
  assert(
    !JSON.stringify([out.logs, out.spans, out.samples, kernel.snapshotMetrics()]).includes(marker),
  );
  await db.shutdown();
});

Deno.test('capture one registered snapshot and classify errors without reading raw messages or getters', async () => {
  const out = recording();
  const mutable = { ...read, tenant_id: marker };
  const db = instrument({ ...out.options, operations: [mutable] });
  mutable.collection = marker;
  const c = db.connection();
  let reads = 0;
  const inaccessible = Object.defineProperties(new Error(), {
    message: {
      get() {
        reads++;
        throw new Error(marker);
      },
    },
    code: {
      get() {
        reads++;
        return marker;
      },
    },
  });
  const errors = [
    inaccessible,
    ...[
      '23503',
      '23514',
      '23P01',
      '23001',
      '23000',
      '22003',
      '22P02',
      '40001',
      '40P01',
      '42501',
      '28P01',
      'QUERY_TIMEOUT',
      '55P03',
      '25P03',
      '08006',
      '08004',
      '53300',
      '57P05',
      '58030',
      '3D000',
      marker,
      'toString',
      '23502',
      '57014',
      '57P01',
      'db.rls.denied',
      'db.rls.snapshot_filtered',
      'db.query.invalid_input',
      'db.query.failed',
      'db.' + marker,
      'db.tx.unknown_commit_outcome',
      '25P04',
      '25006',
      '26000',
      '58P01',
      '22012',
      'P0001',
      '42P01',
      '0A000',
      '22009',
      '22030',
      'EPERM',
      'EINTR',
      'ESRCH',
      'ERROR',
      'EPIPE',
    ]
      .map(
        (code) => Object.assign(new Error(marker), { code }),
      ),
    Object.assign(new Error(marker), { code: '0A000', routine: 'RevalidateCachedQuery' }),
    Object.assign(new Error(marker), {
      code: '0A000',
      cause: Object.assign(new Error(marker), { routine: 'RevalidateCachedQuery' }),
    }),
    Object.assign(new Error(marker), {
      code: 'EINTR',
      cause: Object.assign(new Error(marker), { code: '08006' }),
    }),
    Object.assign(new Error(marker), {
      code: 'ERROR',
      cause: Object.assign(new Error(marker), { code: 'ECONNRESET' }),
    }),
  ];
  await c.run(read.name, scope, () => {
    for (const error of errors) c.plugin.onQueryError!(start(c), info, error, measurement);
    return Promise.resolve();
  });
  assertEquals(reads, 0);
  assertEquals(out.logs.map((s) => s.errorType), [
    'unknown',
    'db.constraint.foreign_key',
    'db.constraint.check',
    'db.constraint.unique',
    'db.constraint.foreign_key',
    'db.constraint.check',
    'db.query.invalid_input',
    'db.query.invalid_input',
    'db.tx.serialization_failure',
    'db.tx.deadlock_detected',
    'db.policy.denied',
    'db.policy.denied',
    'db.connection.timeout',
    'db.connection.timeout',
    'db.connection.timeout',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'unknown',
    'unknown',
    'db.constraint.check',
    'db.connection.timeout',
    'db.connection.unavailable',
    'db.rls.denied',
    'db.rls.snapshot_filtered',
    'db.query.invalid_input',
    'db.query.failed',
    'unknown',
    'db.tx.unknown_commit_outcome',
    'db.connection.timeout',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'db.query.failed',
    'db.query.failed',
    'db.query.failed',
    'db.query.failed',
    'db.query.failed',
    'db.query.invalid_input',
    'db.query.invalid_input',
    'unknown',
    'unknown',
    'unknown',
    'unknown',
    'db.connection.unavailable',
    'db.connection.unavailable',
    'db.query.failed',
    'db.connection.unavailable',
    'db.connection.unavailable',
  ]);
  assert(!JSON.stringify([out.spans, out.logs, out.samples]).includes(marker));
  assertEquals(db.snapshotMetrics().failures, errors.length);
  await db.shutdown();
});

Deno.test('fixed registry refuses unregistered labels and concurrent reuse of a reservation', async () => {
  const out = recording();
  for (
    const override of [
      { target: info.database },
      { database: info.database },
      { operations: [read, read] },
      { operations: [{ ...read, collection: info.sql }] },
      { operations: [{ ...read, collection: 'Customer' }] },
      { operations: [{ ...read, operation: info.sql }] },
    ]
  ) {
    assertThrows(() => instrument(Object.assign({}, out.options, override)), TypeError);
  }
  const adopted = { ...read, namespace: 'public', collection: 'Customer' };
  instrument({ ...out.options, operations: [adopted] });
  const db = instrument(out.options);
  const c = db.connection();
  const calls: string[] = [];
  const blocked = () => {
    calls.push('ran');
    return Promise.resolve();
  };
  assertEquals(start(c), undefined);
  await assertRejects(() => c.run(marker, scope, blocked), TypeError);
  await assertRejects(() => c.run(read.name, { ...scope, txDepth: Infinity }, blocked), TypeError);
  await c.run(
    read.name,
    scope,
    () => assertRejects(() => c.run(write.name, scope, blocked), TypeError),
  );
  await assertRejects(() => c.run(write.name, scope, () => Promise.reject(fault)), Error, marker);
  await c.run(write.name, scope, () => Promise.resolve());
  for (
    const call of [
      () => db.batch(marker, 1),
      () => db.batch(read.name, 1.1),
      () => db.pool(2, -1),
      () => db.cdcLag(NaN),
      () => db.useTime(-1),
    ]
  ) {
    assertThrows(call, TypeError);
  }
  assertEquals([calls, out.spans, out.logs, out.samples], [[], [], [], []]);
  await db.shutdown();
});

Deno.test('all six instruments use bounded labels and keep gauges live through one awaited flush', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const out = recording(() => {
    entered.resolve();
    return release.promise;
  });
  const db = instrument(out.options);
  const c = db.connection();
  const pause = Promise.withResolvers<void>();
  const work = c.run(read.name, scope, async () => {
    const token = start(c);
    await pause.promise;
    c.plugin.onQueryEnd!(token, info, measurement);
  });
  db.pool(2, 4);
  db.pool(3, 1);
  db.useTime(250);
  db.batch(read.name, 5);
  db.cdcLag(12.5);
  const closing = db.shutdown();
  assertStrictEquals(closing, db.shutdown());
  await Promise.resolve();
  assertEquals(out.flushes, 0);
  pause.resolve();
  await work;
  await entered.promise;
  assertEquals(out.gauges.size, 3);
  let settled = false;
  const observed = closing.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert(!settled);
  release.resolve();
  await observed;
  assertEquals(out.gauges.size, 0);
  assertEquals(out.flushes, 1);
  assertEquals(out.samples.map((s) => [s.name, s.value, out.units.get(s.name)]), [
    ['db.client.connection.use_time', 0.25, 's'],
    ['netscript.db.batch.size', 5, '{query}'],
    ['db.client.operation.duration', 0.0015, 's'],
    ['db.client.connection.count', 3, '{connection}'],
    ['db.client.connection.pending_requests', 1, '{request}'],
    ['netscript.db.cdc.lag_ms', 12.5, 'ms'],
  ]);
  const allowed = new Set([
    'db.system.name',
    'netscript.db.target',
    'netscript.db.space',
    'db.operation.name',
    'error.type',
  ]);
  for (const { attrs } of out.samples) assert(Object.keys(attrs!).every((k) => allowed.has(k)));
  await assertRejects(() => c.run(read.name, scope, () => Promise.resolve()), TypeError);
  assertThrows(() => db.cdcLag(2), TypeError);
});

Deno.test('telemetry failures preserve execution results and flush rejection still releases every gauge', async () => {
  const out = recording(() => Promise.reject(new Error('flush failed')));
  const fail = () => {
    throw new Error(marker);
  };
  const db = instrument({ ...out.options, tracer: { startSpan: fail }, log: fail });
  const c = db.connection();
  const result = await c.run(read.name, scope, () => {
    c.plugin.onQueryError!(start(c), info, fault, measurement);
    return Promise.resolve(false);
  });
  assertEquals(result, false);
  assertEquals(db.snapshotMetrics().failures, 1);
  await assertRejects(() => db.shutdown(), Error, 'flush failed');
  await assertRejects(() => db.shutdown(), Error, 'flush failed');
  assertEquals(out.flushes, 1);
  assertEquals(out.gauges.size, 0);
});

Deno.test('NetScript and upstream tracers both accept sanitized exceptions', async () => {
  for (const tracer of [getTracer('database'), trace.getTracer('database')]) {
    const out = recording();
    let drained = false;
    const log = (record: DbQueryRecord) => ({
      then(_resolve: unknown, reject: (error: Error) => void) {
        drained = true;
        out.logs.push(record);
        reject(fault);
      },
    });
    const db = instrument({ ...out.options, tracer, log });
    const c = db.connection();
    await c.run(read.name, scope, () => {
      c.plugin.onQueryError!(start(c), info, fault, measurement);
      return Promise.resolve();
    });
    assertEquals(db.snapshotMetrics().failures, 1);
    assert(drained);
    assertEquals(out.logs[0].errorType, 'db.constraint.unique');
    await db.shutdown();
  }
});

Deno.test('partial gauge setup detaches earlier callbacks if a later instrument fails', () => {
  const out = recording();
  const meter = out.options.meter.getMeter('test');
  const delegate = meter.createObservableGauge;
  meter.createObservableGauge = (name, options) => {
    if (name === 'netscript.db.cdc.lag_ms') throw new Error('gauge setup');
    return delegate(name, options);
  };
  assertThrows(
    () => instrument({ ...out.options, meter: { getMeter: () => meter, forceFlush() {} } }),
    Error,
    'gauge setup',
  );
  assertEquals(out.gauges.size, 0);
});

Deno.test('a lazy native PoolQuery keeps its inferred result and propagates rejection', async () => {
  const pool = createPool({ max: 1 });
  const query = pool.query('select 1');
  await pool.end();
  const db = instrument(recording().options);
  const c = db.connection();
  const result: Promise<Awaited<typeof query>> = c.run(read.name, scope, () => query);
  await assertRejects(() => result, Error, 'pool is closed');
  assertEquals(db.snapshotMetrics().queries, 0);
  await db.shutdown();
});

Deno.test('instrument() sets db.system.name from dialect on spans and metrics and defaults to postgresql', async () => {
  const cases = [
    [undefined, 'postgresql'],
    ['postgres', 'postgresql'],
    ['mysql', 'mysql'],
    ['mssql', 'microsoft.sql_server'],
    ['sqlite', 'sqlite'],
    ['turso', 'sqlite'],
  ] as const;

  for (const [dialect, expectedSystem] of cases) {
    const out = recording();
    const db = instrument({
      ...out.options,
      ...(dialect !== undefined ? { dialect } : {}),
    });
    await db.observe(read.name, { rlsActive: false, txDepth: 0 }, () => Promise.resolve(1));
    db.useTime(12);
    db.batch(read.name, 3);
    db.pool(2, 0);
    db.cdcLag(5);
    await db.shutdown();

    assertEquals(out.spans.length, 1, `dialect=${dialect}`);
    assertEquals(
      out.spans[0]!.options?.attributes?.['db.system.name'],
      expectedSystem,
      `span db.system.name for dialect=${dialect}`,
    );
    assert(out.samples.length >= 6, `metrics recorded for dialect=${dialect}`);
    for (const sample of out.samples) {
      assertEquals(
        sample.attrs?.['db.system.name'],
        expectedSystem,
        `metric ${sample.name} db.system.name for dialect=${dialect}`,
      );
    }
  }

  for (const invalid of ['oracle', 'mongodb', '__proto__', '']) {
    assertThrows(
      () =>
        instrument({ ...recording().options, dialect: invalid as DbTelemetryOptions['dialect'] }),
      TypeError,
    );
  }
});
