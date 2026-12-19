import { assertEquals, assertExists, assertStrictEquals } from '@std/assert';
import { Hono } from 'jsr:@hono/hono@4.13.23';
import { Hono as Hono5 } from 'jsr:@hono/hono@5.0.3';
import {
  context,
  type Counter,
  type Gauge,
  type Histogram,
  type Meter,
  type MeterProvider,
  metrics,
  type ObservableCounter,
  type ObservableGauge,
  type ObservableUpDownCounter,
  propagation,
  SpanKind,
  trace,
  type UpDownCounter,
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from 'npm:@opentelemetry/core@^2.5.0';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import {
  clearProviderRegistration,
  isTelemetryEnabled,
  markProviderRegistered,
} from '../../config.ts';
import { createHonoTracingMiddleware } from '../../hono.ts';

const INBOUND_TRACE_ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const INBOUND_PARENT_ID = 'bbbbbbbbbbbbbbbb';

Deno.test('createHonoTracingMiddleware preserves route-shaped Hono span and downstream parenting', async () => {
  await withRecordingProvider(async ({ exporter, provider }) => {
    const app = new Hono();
    app.use('*', createHonoTracingMiddleware({ serviceName: 'users', tracerProvider: provider }));
    app.get('/users/:id', (c) => {
      provider.getTracer('telemetry-test').startActiveSpan('orpc.users.show', (span) => {
        span.end();
      });
      return c.text(c.req.param('id'));
    });

    const response = await app.request('/users/123', {
      headers: {
        traceparent: `00-${INBOUND_TRACE_ID}-${INBOUND_PARENT_ID}-01`,
      },
    });

    assertEquals(response.status, 200);
    assertEquals(await response.text(), '123');

    await provider.forceFlush();
    const spans = exporter.getFinishedSpans();
    const honoSpan = findSpan(spans, 'GET /users/:id');
    const childSpan = findSpan(spans, 'orpc.users.show');

    assertEquals(honoSpan.kind, SpanKind.SERVER);
    assertEquals(honoSpan.spanContext().traceId, INBOUND_TRACE_ID);
    assertEquals(honoSpan.parentSpanContext?.spanId, INBOUND_PARENT_ID);
    assertEquals(honoSpan.attributes['http.route'], '/users/:id');
    assertEquals(honoSpan.attributes['netscript.http.service'], 'users');
    assertEquals(honoSpan.attributes['netscript.http.method'], 'GET');
    assertEquals(honoSpan.attributes['netscript.http.status_code'], 200);
    assertEquals(honoSpan.attributes['rpc.service'], 'users');

    assertEquals(childSpan.spanContext().traceId, INBOUND_TRACE_ID);
    assertEquals(childSpan.parentSpanContext?.spanId, honoSpan.spanContext().spanId);
  });
});

Deno.test('createHonoTracingMiddleware traces parameterized and mounted routes on Hono 5', async () => {
  await withRecordingProvider(async ({ exporter, provider }) => {
    const app = new Hono5();
    app.use(
      '*',
      createHonoTracingMiddleware({ serviceName: 'users-v5', tracerProvider: provider }),
    );
    app.get('/users/:id', (c) => {
      provider.getTracer('telemetry-test').startActiveSpan('orpc.users.show', (span) => {
        span.end();
      });
      return c.text(c.req.param('id') ?? '');
    });
    const mounted = new Hono5();
    mounted.get('/items/:itemId', (c) => c.text('mounted:' + (c.req.param('itemId') ?? '')));
    app.route('/v1', mounted);

    const usersResponse = await app.request('/users/123', {
      headers: {
        traceparent: `00-${INBOUND_TRACE_ID}-${INBOUND_PARENT_ID}-01`,
      },
    });
    assertEquals(usersResponse.status, 200);
    assertEquals(await usersResponse.text(), '123');

    const mountedTraceId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const mountedResponse = await app.request('/v1/items/7', {
      headers: {
        traceparent: `00-${mountedTraceId}-${INBOUND_PARENT_ID}-01`,
      },
    });
    assertEquals(mountedResponse.status, 200);
    assertEquals(await mountedResponse.text(), 'mounted:7');

    await provider.forceFlush();
    const spans = exporter.getFinishedSpans();
    const honoSpan = findSpan(spans, 'GET /users/:id');
    const childSpan = findSpan(spans, 'orpc.users.show');
    assertEquals(honoSpan.kind, SpanKind.SERVER);
    assertEquals(honoSpan.spanContext().traceId, INBOUND_TRACE_ID);
    assertEquals(honoSpan.parentSpanContext?.spanId, INBOUND_PARENT_ID);
    assertEquals(honoSpan.attributes['http.route'], '/users/:id');
    assertEquals(honoSpan.attributes['netscript.http.service'], 'users-v5');
    assertEquals(honoSpan.attributes['rpc.service'], 'users-v5');
    assertEquals(honoSpan.attributes['netscript.http.status_code'], 200);
    assertEquals(childSpan.spanContext().traceId, INBOUND_TRACE_ID);
    assertEquals(childSpan.parentSpanContext?.spanId, honoSpan.spanContext().spanId);

    const mountedSpan = findSpan(spans, 'GET /v1/items/:itemId');
    assertEquals(mountedSpan.kind, SpanKind.SERVER);
    assertEquals(mountedSpan.spanContext().traceId, mountedTraceId);
    assertEquals(mountedSpan.parentSpanContext?.spanId, INBOUND_PARENT_ID);
    assertEquals(mountedSpan.attributes['http.route'], '/v1/items/:itemId');
    assertEquals(mountedSpan.attributes['netscript.http.service'], 'users-v5');
    assertEquals(mountedSpan.attributes['netscript.http.status_code'], 200);
  });
});

Deno.test('createHonoTracingMiddleware keeps Hono 5 requests working when tracing is disabled', async () => {
  const app = new Hono5();
  app.use(
    '*',
    createHonoTracingMiddleware({ serviceName: 'disabled-v5', disableTracing: true }),
  );
  app.get('/health', (c) => {
    assertEquals(trace.getActiveSpan(), undefined);
    return c.text('ok');
  });
  const response = await app.request('/health');
  assertEquals(response.status, 200);
  assertEquals(await response.text(), 'ok');
});

Deno.test('createHonoTracingMiddleware is a no-op enrichment path without an active span', async () => {
  const app = new Hono();
  app.use('*', createHonoTracingMiddleware({ serviceName: 'disabled', disableTracing: true }));
  app.get('/health', (c) => {
    assertEquals(trace.getActiveSpan(), undefined);
    return c.text('ok');
  });

  const response = await app.request('/health');

  assertEquals(response.status, 200);
  assertEquals(await response.text(), 'ok');
});

Deno.test('createHonoTracingMiddleware short-circuits when telemetry is disabled and enables dynamically', async () => {
  clearProviderRegistration();
  trace.disable();
  const prevOtelDeno = Deno.env.get('OTEL_DENO');
  const prevTelemetry = Deno.env.get('NETSCRIPT_TELEMETRY_ENABLED');
  Deno.env.delete('OTEL_DENO');
  Deno.env.delete('NETSCRIPT_TELEMETRY_ENABLED');

  try {
    assertEquals(isTelemetryEnabled(), false);

    const app = new Hono();
    const middleware = createHonoTracingMiddleware({ serviceName: 'noop-test' });
    app.use('*', middleware);
    app.get('/ping', (c) => c.text('pong'));

    const nextSentinel = Promise.resolve();
    const nextSpy = () => nextSentinel;
    const directReturn = middleware({} as Parameters<typeof middleware>[0], nextSpy);
    assertStrictEquals(directReturn, nextSentinel);

    const skipped = await app.request('/ping');
    assertEquals(skipped.status, 200);
    assertEquals(await skipped.text(), 'pong');
    assertEquals(trace.getActiveSpan(), undefined);

    await withRecordingProvider(async ({ exporter, provider: activeProvider }) => {
      trace.setGlobalTracerProvider(activeProvider);
      markProviderRegistered();
      assertEquals(isTelemetryEnabled(), true);

      const traced = await app.request('/ping');
      assertEquals(traced.status, 200);
      await activeProvider.forceFlush();
      const spans = exporter.getFinishedSpans();
      assertEquals(spans.some((span) => span.attributes['rpc.service'] === 'noop-test'), true);
    });
  } finally {
    clearProviderRegistration();
    trace.disable();
    metrics.disable();
    if (prevOtelDeno !== undefined) Deno.env.set('OTEL_DENO', prevOtelDeno);
    if (prevTelemetry !== undefined) Deno.env.set('NETSCRIPT_TELEMETRY_ENABLED', prevTelemetry);
  }
});

function createRecordingMeterProvider(): {
  readonly provider: MeterProvider;
  readonly records: Array<{ readonly kind: string; readonly name: string; readonly value: number }>;
} {
  const records: Array<{ readonly kind: string; readonly name: string; readonly value: number }> =
    [];
  const noopObservable = { addCallback: () => {}, removeCallback: () => {} };
  const meter: Meter = {
    createHistogram: (name: string): Histogram => ({
      record: (value: number) => {
        records.push({ kind: 'histogram', name, value });
      },
    }),
    createUpDownCounter: (name: string): UpDownCounter => ({
      add: (value: number) => {
        records.push({ kind: 'updown', name, value });
      },
    }),
    createCounter: (name: string): Counter => ({
      add: (value: number) => {
        records.push({ kind: 'counter', name, value });
      },
    }),
    createGauge: (name: string): Gauge => ({
      record: (value: number) => {
        records.push({ kind: 'gauge', name, value });
      },
    }),
    createObservableGauge: () => noopObservable as ObservableGauge,
    createObservableCounter: () => noopObservable as ObservableCounter,
    createObservableUpDownCounter: () => noopObservable as ObservableUpDownCounter,
    addBatchObservableCallback: () => {},
    removeBatchObservableCallback: () => {},
  };
  return {
    provider: { getMeter: () => meter },
    records,
  };
}

Deno.test('createHonoTracingMiddleware preserves HTTP metrics with disableTracing and respects explicit tracer', async () => {
  clearProviderRegistration();
  trace.disable();
  metrics.disable();
  const prevOtelDeno = Deno.env.get('OTEL_DENO');
  const prevTelemetry = Deno.env.get('NETSCRIPT_TELEMETRY_ENABLED');
  Deno.env.delete('OTEL_DENO');
  Deno.env.delete('NETSCRIPT_TELEMETRY_ENABLED');

  try {
    assertEquals(isTelemetryEnabled(), false);

    // 1. Metric-only config with explicit meterProvider + disableTracing: true
    const explicitMeters = createRecordingMeterProvider();
    const appExplicitMeter = new Hono();
    appExplicitMeter.use(
      '*',
      createHonoTracingMiddleware({
        serviceName: 'metrics-explicit',
        disableTracing: true,
        meterProvider: explicitMeters.provider,
        captureActiveRequests: true,
      }),
    );
    appExplicitMeter.get('/m', (c) => {
      assertEquals(trace.getActiveSpan(), undefined);
      return c.text('ok');
    });
    const mRes1 = await appExplicitMeter.request('/m');
    assertEquals(mRes1.status, 200);
    assertEquals(
      explicitMeters.records.some((r) => r.name === 'http.server.request.duration'),
      true,
    );
    assertEquals(
      explicitMeters.records.some((r) => r.name === 'http.server.active_requests'),
      true,
    );

    // 2. Global MeterProvider + disableTracing: true
    const globalMeters = createRecordingMeterProvider();
    metrics.setGlobalMeterProvider(globalMeters.provider);
    const appGlobalMeter = new Hono();
    appGlobalMeter.use(
      '*',
      createHonoTracingMiddleware({
        serviceName: 'metrics-global',
        disableTracing: true,
      }),
    );
    appGlobalMeter.get('/mg', (c) => c.text('ok'));
    const mRes2 = await appGlobalMeter.request('/mg');
    assertEquals(mRes2.status, 200);
    assertEquals(
      globalMeters.records.some((r) => r.name === 'http.server.request.duration'),
      true,
    );
    metrics.disable();

    // 3. Explicit tracer option without tracerProvider or global registration
    await withRecordingProvider(async ({ exporter, provider }) => {
      const explicitTracer = provider.getTracer('explicit-tracer');
      const appTracer = new Hono();
      appTracer.use(
        '*',
        createHonoTracingMiddleware({
          serviceName: 'explicit-tracer-svc',
          tracer: explicitTracer,
        }),
      );
      appTracer.get('/t', (c) => c.text('traced'));
      const tRes = await appTracer.request('/t');
      assertEquals(tRes.status, 200);
      await provider.forceFlush();
      const spans = exporter.getFinishedSpans();
      const honoSpan = findSpan(spans, 'GET /t');
      assertEquals(honoSpan.attributes['rpc.service'], 'explicit-tracer-svc');
    });
  } finally {
    clearProviderRegistration();
    trace.disable();
    metrics.disable();
    if (prevOtelDeno !== undefined) Deno.env.set('OTEL_DENO', prevOtelDeno);
    if (prevTelemetry !== undefined) Deno.env.set('NETSCRIPT_TELEMETRY_ENABLED', prevTelemetry);
  }
});

interface RecordingProviderFixture {
  readonly exporter: InMemorySpanExporter;
  readonly provider: BasicTracerProvider;
}

async function withRecordingProvider(
  run: (fixture: RecordingProviderFixture) => Promise<void>,
): Promise<void> {
  context.disable();
  propagation.disable();
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());

  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });

  try {
    await run({ exporter, provider });
  } finally {
    await provider.shutdown();
    context.disable();
    propagation.disable();
    contextManager.disable();
  }
}

function findSpan(spans: readonly ReadableSpan[], name: string): ReadableSpan {
  const span = spans.find((candidate) => candidate.name === name);
  assertExists(span, `expected span ${name}`);
  return span;
}

Deno.test('compact HTTP distinguishes normal 4xx responses from server failures', async () => {
  await withRecordingProvider(async ({ exporter, provider }) => {
    const app = new Hono();
    app.use(
      '*',
      createHonoTracingMiddleware({
        serviceName: 'compact',
        traceDetail: 'compact',
        tracerProvider: provider,
      }),
    );
    app.get('/:code', (c) => new Response(null, { status: Number(c.req.param('code')) }));
    for (const status of [400, 401, 404, 422, 429, 499, 500, 503] as const) {
      const response = await app.request('/' + status);
      assertEquals(response.status, status);
      const spans = exporter.getFinishedSpans();
      assertEquals(spans.length, 1);
      assertExists(spans[0]);
      assertEquals(spans[0].status, { code: status >= 500 ? 2 : 0 });
      assertEquals(spans[0].attributes['netscript.http.status_code'], status);
      exporter.reset();
    }
  });
});

Deno.test('compact Hono preserves error responses and metrics without recording c.error', async () => {
  await withRecordingProvider(async ({ exporter, provider }) => {
    const meters = createRecordingMeterProvider();
    const reason = new Error('private Hono failure');
    const app = new Hono();
    app.use(
      '*',
      createHonoTracingMiddleware({
        serviceName: 'compact',
        traceDetail: 'compact',
        tracerProvider: provider,
        meterProvider: meters.provider,
      }),
    );
    app.onError((error, c) => {
      assertStrictEquals(error, reason);
      return c.text('unavailable', 503, { 'x-error-handler': 'handled' });
    });
    app.get('/boom', () => {
      throw reason;
    });
    const response = await app.request('/boom?token=private');
    assertEquals(response.status, 503);
    assertEquals(response.headers.get('x-error-handler'), 'handled');
    assertEquals(await response.text(), 'unavailable');
    const spans = exporter.getFinishedSpans();
    assertEquals(spans.length, 1);
    assertExists(spans[0]);
    assertEquals(spans[0].status, { code: 2 });
    assertEquals(spans[0].events, []);
    assertEquals(JSON.stringify(spans[0].attributes).includes('private'), false);
    assertEquals(meters.records.filter((r) => r.kind === 'updown').map((r) => r.value), [1, -1]);
    assertEquals(meters.records.filter((r) => r.name === 'http.server.request.duration').length, 1);
  });
});
