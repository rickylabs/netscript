/**
 * Live PostgreSQL 18 concurrent SQL span attribution proof (`#3057`).
 *
 * Spawns 50 simultaneous HTTP requests synchronized on a barrier against a
 * contended `max: 4` pool, exercising `space.execute`, `db.transaction`, and
 * `db.withSpaces` under both `verbose` (per-query registered operations +
 * structured completion log) and `compact` (`defaultOperation` only) tracing
 * configurations. Proves 50/50 request traces own strictly their own single
 * `SpanKind.CLIENT` SQL span with zero cross-trace contamination and zero raw
 * SQL or parameter sentinel leakage.
 *
 * A second test proves the spans that a generated project has in production.
 *
 * Active whenever `DRIZZLE_POSTGRES_URL` or `NETSCRIPT_TEST_POSTGRES_URL` is set
 * (ignored only in offline unit-only shards without PostgreSQL).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import {
  type Context,
  context,
  type ContextManager,
  ROOT_CONTEXT,
  type Span,
  type SpanContext,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import { assert, assertEquals, assertFalse, assertRejects } from '@std/assert';
import {
  databaseTelemetry,
  type DbQueryRecord,
  instrument,
} from '@netscript/database-drizzle/telemetry';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { sql } from 'drizzle-orm';
import { pgSchema, text } from 'drizzle-orm/pg-core';
import { defineDatabase, defineDbSpace, postgres, unwrapDrizzle } from '../mod.ts';
import { createTestDatabase } from '../src/testing/mod.ts';

const REQUESTS = 50;
const SENTINEL = 'SENTINEL_ATTRIBUTION_SECRET_99';

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ||
  '';
const enabled = adminUrl.length > 0;

interface RecordedSqlSpan {
  readonly name: string;
  readonly kind: SpanKind;
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly attributes: Record<string, string | boolean | number>;
  readonly exceptions: { name: string; message: string }[];
  status?: { code: SpanStatusCode };
  ended: boolean;
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

function createFakeRequestSpan(): Span {
  const spanContext: SpanContext = {
    traceId: randomHex(16),
    spanId: randomHex(8),
    traceFlags: 1,
  };
  let recording = true;
  const span: Span = {
    spanContext: () => spanContext,
    setAttribute: () => span,
    setAttributes: () => span,
    addEvent: () => span,
    addLink: () => span,
    addLinks: () => span,
    setStatus: () => span,
    updateName: () => span,
    end: () => {
      recording = false;
    },
    isRecording: () => recording,
    recordException: () => {},
  };
  return span;
}

function installAlsContextManager(): AsyncLocalStorage<Context> {
  const als = new AsyncLocalStorage<Context>();
  const manager: ContextManager = {
    active: () => als.getStore() ?? ROOT_CONTEXT,
    with: <A extends unknown[], F extends (...args: A) => ReturnType<F>>(
      ctx: Context,
      fn: F,
      thisArg?: ThisParameterType<F>,
      ...args: A
    ): ReturnType<F> => als.run(ctx, () => fn.apply(thisArg, args)),
    bind: <T>(_ctx: Context, target: T): T => target,
    enable() {
      return this;
    },
    disable() {
      return this;
    },
  };
  context.disable();
  context.setGlobalContextManager(manager);
  return als;
}

type QueryMode = 'execute' | 'transaction' | 'withSpaces';
type TraceMode = 'verbose' | 'compact';

const attributionSpace = defineDbSpace('attribution', { schema: {} });

Deno.test({
  name:
    '#3057: 50 concurrent HTTP requests keep their own SQL span on Drizzle PG 18 (verbose & compact)',
  ignore: !enabled,
  async fn() {
    installAlsContextManager();
    const testDb = await createTestDatabase({ adminUrl });
    try {
      for (const traceMode of ['verbose', 'compact'] as const satisfies readonly TraceMode[]) {
        const finishedSpans: RecordedSqlSpan[] = [];
        const logs: DbQueryRecord[] = [];
        const hookObservations: { traceId?: string; spanId?: string; space: string }[] = [];

        const telemetry = instrument({
          target: 'main',
          database: testDb.databaseName,
          operations: [
            {
              name: 'query',
              space: 'attribution',
              namespace: 'attribution',
              operation: 'SELECT',
              collection: 'items',
            },
            {
              name: 'attribution.execute',
              space: 'attribution',
              namespace: 'attribution',
              operation: 'SELECT',
              collection: 'items',
            },
            {
              name: 'attribution.transaction',
              space: 'attribution',
              namespace: 'attribution',
              operation: 'SELECT',
              collection: 'items',
            },
            {
              name: 'attribution.with_spaces',
              space: 'attribution',
              namespace: 'attribution',
              operation: 'SELECT',
              collection: 'items',
            },
          ],
          meter: {
            getMeter: () =>
              ({
                createCounter: () => ({ add: () => {} }),
                createHistogram: () => ({ record: () => {} }),
                createUpDownCounter: () => ({ add: () => {} }),
                createObservableGauge: () => ({ addCallback: () => {}, removeCallback: () => {} }),
              }) as unknown as ReturnType<
                ReturnType<
                  (typeof import('@netscript/telemetry/otel'))['createOtelDenoMeter']
                >['getMeter']
              >,
            forceFlush: () => {},
          },
          tracer: {
            startSpan(name, opts, parent) {
              const parentSpan = trace.getSpan(parent);
              const parentCtx = parentSpan?.spanContext();
              const rec: RecordedSqlSpan = {
                name,
                kind: opts.kind,
                traceId: parentCtx?.traceId ?? randomHex(16),
                spanId: randomHex(8),
                parentSpanId: parentCtx?.spanId,
                attributes: { ...opts.attributes },
                exceptions: [],
                ended: false,
              };
              return {
                setAttribute: (k, v) => {
                  rec.attributes[k] = v;
                },
                recordException: (ex) => {
                  rec.exceptions.push(ex);
                },
                setStatus: (st) => {
                  rec.status = st;
                },
                end: () => {
                  rec.ended = true;
                  finishedSpans.push(rec);
                },
              };
            },
          },
          ...(traceMode === 'verbose' ? { log: (record) => logs.push(record) } : {}),
        });

        const hooks = createDbHooks([
          {
            name: 'attribution-observer',
            query: {
              beforeQuery: (ctx) => {
                const active = trace.getActiveSpan()?.spanContext();
                hookObservations.push({
                  traceId: active?.traceId,
                  spanId: active?.spanId,
                  space: ctx.space,
                });
              },
            },
          },
        ]);

        const db = await defineDatabase({
          targets: {
            main: postgres({
              connection: testDb.url,
              max: 4,
              hooks,
              telemetry,
              defaultOperation: 'query',
            }),
          },
          spaces: { main: [attributionSpace] },
        }).connect();

        try {
          for (
            const queryMode of [
              'execute',
              'transaction',
              'withSpaces',
            ] as const satisfies readonly QueryMode[]
          ) {
            finishedSpans.length = 0;
            logs.length = 0;
            hookObservations.length = 0;

            const ready = Promise.withResolvers<void>();
            let waiting = 0;

            const server = Deno.serve(
              { port: 0, hostname: '127.0.0.1', onListen() {} },
              (request) => {
                const reqId = new URL(request.url).pathname.slice(1);
                const reqSpan = createFakeRequestSpan();
                const reqCtx = trace.setSpan(ROOT_CONTEXT, reqSpan);

                return context.with(reqCtx, async () => {
                  try {
                    if (++waiting === REQUESTS) ready.resolve();
                    await ready.promise;

                    const opName = traceMode === 'verbose'
                      ? (queryMode === 'execute'
                        ? 'attribution.execute'
                        : queryMode === 'transaction'
                        ? 'attribution.transaction'
                        : 'attribution.with_spaces')
                      : undefined;

                    let returnedId = '';
                    if (queryMode === 'execute') {
                      const res = await db.spaces.attribution.execute(
                        (d) =>
                          d.execute(
                            sql`SELECT ${reqId}::text AS req_id, ${SENTINEL}::text AS hidden_tag`,
                          ),
                        opName ? { operationName: opName } : undefined,
                      );
                      returnedId = String(
                        (res as { rows?: readonly { req_id?: unknown }[] }).rows?.[0]?.req_id ?? '',
                      );
                    } else if (queryMode === 'transaction') {
                      const res = await db.transaction(async (tx) => {
                        const d = unwrapDrizzle(
                          db,
                          attributionSpace,
                          tx,
                          opName ? { operationName: opName } : undefined,
                        );
                        return await d.execute(
                          sql`SELECT ${reqId}::text AS req_id, ${SENTINEL}::text AS hidden_tag`,
                        );
                      });
                      returnedId = String(
                        (res as { rows?: readonly { req_id?: unknown }[] }).rows?.[0]?.req_id ?? '',
                      );
                    } else {
                      const res = await db.withSpaces(
                        [attributionSpace],
                        (handles) =>
                          handles.attribution.execute(
                            sql`SELECT ${reqId}::text AS req_id, ${SENTINEL}::text AS hidden_tag`,
                          ),
                        opName ? { operationName: opName } : undefined,
                      );
                      returnedId = String(
                        (res as { rows?: readonly { req_id?: unknown }[] }).rows?.[0]?.req_id ?? '',
                      );
                    }

                    return Response.json({
                      reqId,
                      returnedId,
                      traceId: reqSpan.spanContext().traceId,
                      spanId: reqSpan.spanContext().spanId,
                    });
                  } finally {
                    reqSpan.end();
                  }
                });
              },
            );

            try {
              const results = await Promise.all(
                Array.from({ length: REQUESTS }, async (_, index) => {
                  const id = `request-${index}`;
                  const response = await fetch(`http://127.0.0.1:${server.addr.port}/${id}`, {
                    signal: AbortSignal.timeout(15_000),
                  });
                  assertEquals(response.status, 200);
                  return (await response.json()) as {
                    reqId: string;
                    returnedId: string;
                    traceId: string;
                    spanId: string;
                  };
                }),
              );

              const traceIds = new Set(results.map((r) => r.traceId));
              assertEquals(
                traceIds.size,
                REQUESTS,
                `${traceMode}/${queryMode}: expected ${REQUESTS} distinct traceIds`,
              );

              const clientSpans = finishedSpans.filter((s) => s.kind === SpanKind.CLIENT);
              assertEquals(
                clientSpans.length,
                REQUESTS,
                `${traceMode}/${queryMode}: expected exactly ${REQUESTS} SQL client spans`,
              );
              assert(
                clientSpans.every((s) => traceIds.has(s.traceId)),
                `${traceMode}/${queryMode}: SQL span recorded outside every request trace`,
              );

              for (const req of results) {
                assertEquals(req.returnedId, req.reqId);
                const own = clientSpans.filter((s) => s.traceId === req.traceId);
                assertEquals(
                  own.length,
                  1,
                  `${traceMode}/${queryMode}: request ${req.reqId} had ${own.length} SQL spans`,
                );
                assertEquals(own[0]!.parentSpanId, req.spanId);
                assertEquals(own[0]!.ended, true);
                assertEquals(own[0]!.attributes['db.query.summary'], 'SELECT items');
              }

              const hookTraceIds = new Set(hookObservations.map((h) => h.traceId));
              assertEquals(
                hookTraceIds.size,
                REQUESTS,
                `${traceMode}/${queryMode}: beforeQuery hook missed trace attribution`,
              );
              for (const traceId of traceIds) {
                assert(hookTraceIds.has(traceId));
              }

              if (traceMode === 'verbose') {
                assertEquals(logs.length, REQUESTS);
              } else {
                assertEquals(logs.length, 0);
              }

              const serialized = JSON.stringify({ clientSpans, logs });
              assertFalse(
                serialized.includes(SENTINEL),
                `${traceMode}/${queryMode}: leaked SQL parameter sentinel`,
              );
              assertFalse(
                serialized.includes('hidden_tag'),
                `${traceMode}/${queryMode}: leaked raw SQL column alias`,
              );
              assertFalse(
                serialized.includes('::text'),
                `${traceMode}/${queryMode}: leaked raw SQL text`,
              );
            } finally {
              ready.resolve();
              await server.shutdown();
            }
          }
        } finally {
          await db.close();
          await telemetry.shutdown();
        }
      }
    } finally {
      await testDb.drop();
      context.disable();
    }
  },
});

const people = pgSchema('attribution').table('people', { name: text('name').primaryKey() });
const peopleSpace = defineDbSpace('attribution', { schema: { people } });

Deno.test({
  name: 'in production each query has one span with its error code and without a value',
  ignore: !enabled,
  async fn() {
    const spans: { name: string; attributes: Record<string, unknown>; events: unknown[] }[] = [];
    trace.disable();
    trace.setGlobalTracerProvider({
      getTracer: () => ({
        startSpan(name: string, options: { attributes: Record<string, unknown> }) {
          const { attributes } = options;
          const events: unknown[] = [];
          spans.push({ name, attributes, events });
          return {
            setAttribute: (key: string, value: unknown) => events.push([key, value]),
            recordException: (exception: unknown) => events.push(exception),
            setStatus: (status: unknown) => events.push(status),
            end: () => events.push('end'),
          };
        },
      }),
    } as never);
    const before = Deno.env.get('NETSCRIPT_ENV');
    Deno.env.set('NETSCRIPT_ENV', 'production');
    const telemetry = databaseTelemetry({ target: 'main', spaces: [peopleSpace] })!;
    if (before === undefined) Deno.env.delete('NETSCRIPT_ENV');
    else Deno.env.set('NETSCRIPT_ENV', before);

    const testDb = await createTestDatabase({ adminUrl });
    try {
      const db = await defineDatabase({
        targets: {
          main: postgres({
            connection: testDb.url,
            max: 2,
            telemetry: {
              ...telemetry,
              connection: () => {
                throw new Error('The driver does not have to time a query a second time.');
              },
            },
          }),
        },
        spaces: { main: [peopleSpace] },
      }).connect();
      try {
        const named = { operationName: 'people.add' };
        const add = () =>
          db.spaces.attribution.execute(
            (d) => d.insert(people).values({ name: SENTINEL }),
            named,
          );
        await db.spaces.attribution.execute(async (d) => {
          await d.execute(sql`create schema attribution`);
          await d.execute(sql`create table attribution.people (name text primary key)`);
        });
        spans.length = 0;
        await add();
        // The message and the detail of this error have the value of the key.
        await assertRejects(add);
        await db.transaction((tx) => unwrapDrizzle(db, peopleSpace, tx).select().from(people));
        await assertRejects(() =>
          db.spaces.attribution.execute((d) =>
            d.execute(sql`select ${SENTINEL}::int from attribution.people`)
          )
        );
        await assertRejects(() =>
          db.spaces.attribution.execute((d) =>
            d.execute(sql`select * from attribution.missing_people`)
          )
        );
      } finally {
        await db.close();
      }

      const failed = (code: string) => [
        ['error.type', code],
        { name: code, message: code },
        { code: SpanStatusCode.ERROR },
        'end',
      ];
      assertEquals(spans.map(({ name, events }) => [name, events]), [
        ['INSERT people', ['end']],
        ['INSERT people', failed('db.constraint.unique')],
        ['SELECT people', ['end']],
        ['SELECT people', failed('db.query.invalid_input')],
        ['SELECT attribution', failed('db.query.failed')],
      ]);
      assertEquals(spans[1].attributes, {
        'db.system.name': 'postgresql',
        'netscript.db.target': 'main',
        'netscript.db.space': 'attribution',
        'db.operation.name': 'INSERT',
        'db.namespace': 'main.attribution',
        'db.collection.name': 'people',
        'db.query.summary': 'INSERT people',
        'netscript.db.rls_active': false,
        'netscript.db.tx_depth': 0,
      });
      const serialized = JSON.stringify(spans);
      for (const part of [SENTINEL, 'db.query.text', '::int']) {
        assertFalse(serialized.includes(part), part);
      }
    } finally {
      trace.disable();
      await testDb.drop();
    }
  },
});

Deno.test({
  name:
    '#3367: live PG 18 verifies 25P04 timeout, 0A000 RevalidateCachedQuery 503, 22012 server division-by-zero 500, and raw instrument() SQLSTATE classification',
  ignore: !enabled,
  async fn() {
    const { DbError } = await import('@netscript/database/contracts');
    const testDb = await createTestDatabase({ adminUrl });
    const logs: DbQueryRecord[] = [];
    const telemetry = instrument({
      target: 'main',
      database: testDb.databaseName,
      operations: [
        {
          name: 'query',
          space: 'attribution',
          namespace: 'attribution',
          operation: 'SELECT',
          collection: 'items',
        },
      ],
      meter: {
        getMeter: () => ({
          createHistogram: () => ({ record() {} }),
          createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
        }),
        forceFlush: () => {},
      } as never,
      tracer: {
        startSpan: () => ({
          setAttribute() {},
          recordException() {},
          setStatus() {},
          end() {},
        }),
      },
      log: (rec) => logs.push(rec),
    });

    try {
      const db = await defineDatabase({
        targets: {
          main: postgres({
            connection: testDb.url,
            max: 2,
            telemetry,
            defaultOperation: 'query',
          }),
        },
        spaces: { main: [attributionSpace] },
      }).connect();
      try {
        await db.spaces.attribution.execute(async (d) => {
          await d.execute(sql`CREATE SCHEMA attribution`);
          await d.execute(sql`CREATE TABLE attribution.div_zero (x INT DEFAULT (1 / 0))`);
          await d.execute(sql`CREATE TABLE attribution.cached_plan (id INT PRIMARY KEY)`);
        });

        // 1. 25P04 transaction_timeout -> 504 db.connection.timeout (retryable: true)
        const txTimeoutErr = await assertRejects(
          () =>
            db.transaction(async (tx) => {
              const d = unwrapDrizzle(db, attributionSpace, tx);
              await d.execute(sql`SET LOCAL transaction_timeout = '90ms'`);
              await d.execute(sql`SELECT pg_sleep(0.35)`);
            }),
          DbError,
        );
        assertEquals(txTimeoutErr.code, 'db.connection.timeout');
        assertEquals(txTimeoutErr.status, 504);
        assertEquals(txTimeoutErr.retryable, true);

        // 2. 0A000 RevalidateCachedQuery (cached plan result type change) -> 503 db.connection.unavailable
        const cachedPlanErr = await assertRejects(
          () =>
            db.transaction(async (tx) => {
              const d = unwrapDrizzle(db, attributionSpace, tx);
              await d.execute(sql`PREPARE cached_q AS SELECT * FROM attribution.cached_plan`);
              await d.execute(sql`EXECUTE cached_q`);
              await d.execute(sql`ALTER TABLE attribution.cached_plan ADD COLUMN extra INT`);
              await d.execute(sql`EXECUTE cached_q`);
            }),
          DbError,
        );
        assertEquals(cachedPlanErr.code, 'db.connection.unavailable');
        assertEquals(cachedPlanErr.status, 503);
        assertEquals(cachedPlanErr.retryable, true);

        // 3. 22012 server division-by-zero -> 500 db.query.failed (never 400)
        const divZeroErr = await assertRejects(
          () =>
            db.spaces.attribution.execute((d) =>
              d.execute(sql`INSERT INTO attribution.div_zero DEFAULT VALUES`)
            ),
          DbError,
        );
        assertEquals(divZeroErr.code, 'db.query.failed');
        assertEquals(divZeroErr.status, 500);
        assertEquals(divZeroErr.retryable, false);

        // 4. Raw instrument() path records db.query.failed (not 'unknown') for live 42P01 and P0001
        logs.length = 0;
        const missingErr = await assertRejects(
          () =>
            db.spaces.attribution.execute((d) =>
              d.execute(sql`SELECT * FROM attribution.does_not_exist`)
            ),
          DbError,
        );
        assertEquals(missingErr.code, 'db.query.failed');
        const raisedErr = await assertRejects(
          () =>
            db.spaces.attribution.execute((d) =>
              d.execute(sql`DO $$ BEGIN RAISE EXCEPTION 'Cancellation timed out'; END $$`)
            ),
          DbError,
        );
        assertEquals(raisedErr.code, 'db.query.failed');
        assertEquals(logs.map((l) => l.errorType), ['db.query.failed', 'db.query.failed']);
      } finally {
        await db.close();
      }
    } finally {
      await telemetry.shutdown();
      await testDb.drop();
    }
  },
});
