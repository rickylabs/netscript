import { assertEquals, assertExists, assertRejects, assertStrictEquals } from '@std/assert';
import { getTracer, setTracer } from '@orpc/shared';
import { COMMON_ERROR_STATUSES, ORPCError } from '@orpc/client';
import { os } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { ORPCInstrumentation } from '@orpc/opentelemetry';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
import { clearProviderRegistration, isTelemetryEnabled } from '../../config.ts';
import {
  type ErrorContext,
  ErrorHandlingPlugin,
  type GenericHandlerOptions,
  registerORPCInstrumentation,
  TracingPlugin,
} from '../../orpc.ts';
import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import type {
  Attributes,
  Exception,
  Link,
  Span,
  SpanContext,
  SpanStatus,
  TimeInput,
} from '@opentelemetry/api';

type HandlerPlugin = import('@orpc/server/standard').StandardHandlerPlugin<object>;

class FakeInstrumentation {
  enabled = 0;

  enable(): void {
    this.enabled += 1;
  }
}

class ActiveSpanRecorder implements Span {
  readonly attributes: Attributes = {};
  readonly events: { readonly name: string; readonly attributes?: Attributes }[] = [];
  readonly exceptions: Exception[] = [];
  status: SpanStatus = { code: SpanStatusCode.UNSET };
  ended = false;
  name = 'orpc.middleware';

  spanContext(): SpanContext {
    return {
      traceId: '0af7651916cd43dd8448eb211c80319c',
      spanId: 'b7ad6b7169203331',
      traceFlags: 1,
    };
  }

  setAttribute(key: string, value: Attributes[string]): this {
    this.attributes[key] = value;
    return this;
  }

  setAttributes(attributes: Attributes): this {
    Object.assign(this.attributes, attributes);
    return this;
  }

  addEvent(name: string, attributesOrStartTime?: Attributes | TimeInput): this {
    const attributes = isAttributes(attributesOrStartTime) ? attributesOrStartTime : undefined;
    this.events.push({ name, attributes });
    return this;
  }

  addLink(_link: Link): this {
    return this;
  }

  addLinks(_links: Link[]): this {
    return this;
  }

  setStatus(status: SpanStatus): this {
    this.status = status;
    return this;
  }

  updateName(name: string): this {
    this.name = name;
    return this;
  }

  end(): void {
    this.ended = true;
  }

  isRecording(): boolean {
    return !this.ended;
  }

  recordException(exception: Exception): void {
    this.exceptions.push(exception);
  }
}

function isAttributes(value: unknown): value is Attributes {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    !(value instanceof Date);
}

async function invokeInterceptor(interceptor: unknown, options: unknown): Promise<unknown> {
  if (typeof interceptor !== 'function') {
    throw new TypeError('Expected the plugin to register an interceptor');
  }
  return await Reflect.apply(interceptor, undefined, [options]);
}

Deno.test('TracingPlugin registers upstream instrumentation and oRPC interceptors', () => {
  const handlerOptions: GenericHandlerOptions = {};
  const instrumentation = new FakeInstrumentation();
  const plugin = new TracingPlugin({ serviceName: 'users', instrumentation });

  const initialized = plugin.init(handlerOptions);

  assertEquals(plugin.name, 'netscript-tracing');
  assertEquals(initialized, handlerOptions);
  assertEquals(instrumentation.enabled, 1);
  assertEquals(handlerOptions.routingInterceptors?.length, 2);
  assertEquals(handlerOptions.clientInterceptors?.length, 1);
});

Deno.test('TracingPlugin decorates the active upstream oRPC SERVER span', async () => {
  const handlerOptions: GenericHandlerOptions = {};
  const span = new ActiveSpanRecorder();

  new TracingPlugin({
    serviceName: 'users',
    instrumentation: new FakeInstrumentation(),
    activeSpanProvider: () => span,
  }).init(handlerOptions);

  await invokeInterceptor(handlerOptions.routingInterceptors?.[1], {
    next: () => Promise.resolve({ matched: true }),
  });
  await invokeInterceptor(handlerOptions.clientInterceptors?.[0], {
    path: ['v1', 'users', 'list'],
    input: { id: '123', expand: true },
    next: () => Promise.resolve({ id: '123' }),
  });

  assertEquals(span.attributes['rpc.system'], 'orpc');
  assertEquals(span.attributes['rpc.service'], 'users');
  assertEquals(span.attributes['netscript.rpc.transport'], 'orpc');
  assertEquals(span.attributes['rpc.method'], 'v1.users.list');
  assertEquals(span.attributes['netscript.rpc.procedure'], 'v1.users.list');
  assertEquals(span.attributes['rpc.input_keys'], 'id,expand');
  assertEquals(span.status.code, SpanStatusCode.OK);
  assertEquals(span.events.map((event) => event.name), [
    'rpc.procedure.start',
    'rpc.procedure.success',
  ]);
});

Deno.test('TracingPlugin records oRPC errors on the active upstream span', async () => {
  const handlerOptions: GenericHandlerOptions = {};
  const span = new ActiveSpanRecorder();
  const error = new Error('broken');

  new TracingPlugin({
    serviceName: 'users',
    instrumentation: new FakeInstrumentation(),
    activeSpanProvider: () => span,
  }).init(handlerOptions);

  try {
    await invokeInterceptor(handlerOptions.clientInterceptors?.[0], {
      path: ['v1', 'users', 'get'],
      next: () => Promise.reject(error),
    });
  } catch {
    // Expected: the interceptor annotates the active span and rethrows.
  }

  assertEquals(span.status.code, SpanStatusCode.ERROR);
  assertEquals(span.status.message, 'broken');
  assertEquals(span.attributes['rpc.error.code'], 'UNKNOWN');
  assertEquals(span.attributes['rpc.error.message'], 'broken');
  assertEquals(span.exceptions.length, 1);
  assertEquals(span.events.map((event) => event.name), [
    'rpc.procedure.start',
    'rpc.procedure.error',
  ]);
});

Deno.test('ErrorHandlingPlugin registers a client interceptor', () => {
  const handlerOptions: GenericHandlerOptions = {};
  const plugin = new ErrorHandlingPlugin({ serviceName: 'users' });

  const initialized = plugin.init(handlerOptions);

  assertEquals(plugin.name, 'netscript-error-handling');
  assertEquals(initialized, handlerOptions);
  assertEquals(handlerOptions.clientInterceptors?.length, 1);
});

Deno.test('TracingPlugin runs root and procedure interceptors once inside a real RPCHandler', async () => {
  const span = new ActiveSpanRecorder();
  const instrumentation = new FakeInstrumentation();
  let rootCalls = 0;

  const router = {
    v1: {
      users: {
        list: os.handler(({ input }) => ({ count: Object.keys(input as object).length })),
      },
    },
  };

  const plugin: HandlerPlugin = new TracingPlugin({
    serviceName: 'users',
    instrumentation,
    activeSpanProvider: () => {
      rootCalls += 1;
      return span;
    },
  });

  const handler = new RPCHandler(router, { plugins: [plugin] });
  const request = new Request('http://localhost/rpc/v1/users/list', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ json: { id: '123', expand: true } }),
  });

  const result = await handler.handle(request, { prefix: '/rpc', context: {} });

  assertEquals(result.matched, true);
  assertEquals(result.response?.status, 200);
  assertEquals(await result.response?.json(), { json: { count: 2 } });
  assertEquals(instrumentation.enabled, 1);
  // activeSpanProvider is queried once in root interceptor and once in procedure interceptor.
  assertEquals(rootCalls, 2);
  assertEquals(span.attributes['rpc.system'], 'orpc');
  assertEquals(span.attributes['rpc.service'], 'users');
  assertEquals(span.attributes['netscript.rpc.transport'], 'orpc');
  assertEquals(span.attributes['rpc.method'], 'v1.users.list');
  assertEquals(span.attributes['netscript.rpc.procedure'], 'v1.users.list');
  assertEquals(span.attributes['rpc.input_keys'], 'id,expand');
  assertEquals(span.status.code, SpanStatusCode.OK);
  assertEquals(span.events.map((event) => event.name), [
    'rpc.procedure.start',
    'rpc.procedure.success',
  ]);
});

Deno.test('TracingPlugin and ErrorHandlingPlugin resolve HTTP status via errorStatusMap and standard fallback inside a real RPCHandler', async () => {
  const createCodedError = (code: string, message: string): Error =>
    Object.assign(new Error(message), { code });

  const router = {
    v1: {
      orders: {
        locked: os.handler(() => {
          throw createCodedError('ORDER_LOCKED', 'Order is locked');
        }),
        lockedZeroStatus: os.handler(() => {
          throw Object.assign(new Error('Order is locked'), { code: 'ORDER_LOCKED', status: 0 });
        }),
        lockedOrpc: os.handler(() => {
          throw new ORPCError('ORDER_LOCKED', { message: 'Order is locked' });
        }),
        lengthRequired: os.handler(() => {
          throw createCodedError('LENGTH_REQUIRED', 'Content-Length required');
        }),
        preconditionRequired: os.handler(() => {
          throw createCodedError('PRECONDITION_REQUIRED', 'If-Match header required');
        }),
        tooLarge: os.handler(() => {
          throw createCodedError('PAYLOAD_TOO_LARGE', 'Payload exceeds limit');
        }),
        tooMany: os.handler(() => {
          throw createCodedError('TOO_MANY_REQUESTS', 'Rate limit hit');
        }),
        unknownCustom: os.handler(() => {
          throw createCodedError('CUSTOM_INFRA_FAILURE', 'Upstream storage error');
        }),
        notFound: os.handler(() => {
          throw new ORPCError('NOT_FOUND', { message: 'Missing order' });
        }),
      },
    },
  };

  const runCase = async (
    procedure: string,
    errorStatusMap: Readonly<Record<string, number>> | undefined,
    warnOnlyCodes: string[],
  ) => {
    const span = new ActiveSpanRecorder();
    const warnings: ErrorContext[] = [];
    const errors: ErrorContext[] = [];
    const plugins: HandlerPlugin[] = [
      new TracingPlugin({
        serviceName: 'orders',
        instrumentation: new FakeInstrumentation(),
        activeSpanProvider: () => span,
        errorStatusMap,
      }),
      new ErrorHandlingPlugin({
        serviceName: 'orders',
        exposeInternalErrors: false,
        warnOnlyCodes,
        errorStatusMap,
        logger: {
          warn: (ctx) => warnings.push(ctx),
          error: (ctx) => errors.push(ctx),
        },
      }),
    ];
    const handler = new RPCHandler(router, {
      plugins,
      errorStatuses: {
        ...COMMON_ERROR_STATUSES,
        ORDER_LOCKED: errorStatusMap?.ORDER_LOCKED === 409 ? 409 : 500,
        CUSTOM_INFRA_FAILURE: 500,
      },
    });

    const result = await handler.handle(
      new Request(`http://localhost/rpc/v1/orders/${procedure}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: {} }),
      }),
      { prefix: '/rpc', context: {} },
    );

    assertEquals(result.matched, true);
    await result.response?.body?.cancel();
    return { status: result.response?.status, span, warnings, errors };
  };

  const locked = await runCase('locked', { ORDER_LOCKED: 409 }, ['ORDER_LOCKED']);
  assertEquals(locked.status, 409);
  assertEquals(locked.span.attributes['rpc.error.status'], 409);
  assertEquals(locked.warnings.length, 1);
  assertEquals(locked.warnings[0]?.status, 409);
  assertEquals(locked.errors.length, 0);

  // Out-of-range errorStatusMap entries are ignored and fall back safely to 500 without RangeError.
  const invalidMapped = await runCase('locked', { ORDER_LOCKED: 700 }, ['ORDER_LOCKED']);
  assertEquals(invalidMapped.status, 500);
  assertEquals(invalidMapped.span.attributes['rpc.error.status'], 500);
  assertEquals(invalidMapped.errors.length, 1);
  assertEquals(invalidMapped.errors[0]?.status, 500);

  // Out-of-range explicit error.status (0) falls through to a valid errorStatusMap entry (409).
  const invalidExplicit = await runCase('lockedZeroStatus', { ORDER_LOCKED: 409 }, [
    'ORDER_LOCKED',
  ]);
  assertEquals(invalidExplicit.status, 409);
  assertEquals(invalidExplicit.span.attributes['rpc.error.status'], 409);
  assertEquals(invalidExplicit.warnings.length, 1);
  assertEquals(invalidExplicit.warnings[0]?.status, 409);

  // A statusless oRPC error uses the declared status map.
  const invalidOrpcExplicit = await runCase('lockedOrpc', { ORDER_LOCKED: 409 }, [
    'ORDER_LOCKED',
  ]);
  assertEquals(invalidOrpcExplicit.status, 409);
  assertEquals(invalidOrpcExplicit.span.attributes['rpc.error.status'], 409);
  assertEquals(invalidOrpcExplicit.warnings.length, 1);

  const lengthRequired = await runCase('lengthRequired', {}, ['LENGTH_REQUIRED']);
  assertEquals(lengthRequired.status, 411);
  assertEquals(lengthRequired.span.attributes['rpc.error.status'], 411);
  assertEquals(lengthRequired.warnings.length, 1);
  assertEquals(lengthRequired.warnings[0]?.status, 411);

  const preconditionRequired = await runCase('preconditionRequired', {}, ['PRECONDITION_REQUIRED']);
  assertEquals(preconditionRequired.status, 428);
  assertEquals(preconditionRequired.span.attributes['rpc.error.status'], 428);
  assertEquals(preconditionRequired.warnings.length, 1);
  assertEquals(preconditionRequired.warnings[0]?.status, 428);

  const tooLarge = await runCase('tooLarge', {}, ['PAYLOAD_TOO_LARGE']);
  assertEquals(tooLarge.status, 413);
  assertEquals(tooLarge.span.attributes['rpc.error.status'], 413);
  assertEquals(tooLarge.warnings.length, 1);
  assertEquals(tooLarge.warnings[0]?.status, 413);

  const tooMany = await runCase('tooMany', {}, ['TOO_MANY_REQUESTS']);
  assertEquals(tooMany.status, 429);
  assertEquals(tooMany.span.attributes['rpc.error.status'], 429);
  assertEquals(tooMany.warnings.length, 1);

  const unknownCustom = await runCase('unknownCustom', {}, ['NOT_FOUND']);
  assertEquals(unknownCustom.status, 500);
  assertEquals(unknownCustom.span.attributes['rpc.error.status'], 500);
  assertEquals(unknownCustom.errors.length, 1);
  assertEquals(unknownCustom.errors[0]?.status, 500);

  const notFound = await runCase('notFound', {}, ['NOT_FOUND']);
  assertEquals(notFound.status, 404);
  assertEquals(notFound.span.attributes['rpc.error.status'], 404);
  assertEquals(notFound.warnings.length, 1);
});

Deno.test('TracingPlugin stays dormant at init when telemetry is disabled and activates dynamically on late global TracerProvider', async () => {
  clearProviderRegistration();
  trace.disable();
  const prevOtelDeno = Deno.env.get('OTEL_DENO');
  const prevTelemetry = Deno.env.get('NETSCRIPT_TELEMETRY_ENABLED');
  Deno.env.delete('OTEL_DENO');
  Deno.env.delete('NETSCRIPT_TELEMETRY_ENABLED');

  context.disable();
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  new ORPCInstrumentation().disable();
  const instrumentation = new FakeInstrumentation();
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });

  try {
    assertEquals(isTelemetryEnabled(), false);

    // 1. Without explicit instrumentation/activeSpanProvider, init() leaves upstream dormant
    //    until a global TracerProvider or telemetry flag activates later.
    const handlerOptions: GenericHandlerOptions = {};
    const dormantPlugin = new TracingPlugin({ serviceName: 'users' });
    dormantPlugin.init(handlerOptions);
    assertEquals(handlerOptions.routingInterceptors?.length, 2);
    assertEquals(handlerOptions.clientInterceptors?.length, 1);

    const rootInterceptor = handlerOptions.routingInterceptors?.[1];
    assertExists(rootInterceptor);
    const nextSentinel = Promise.resolve('fast-ok');
    const rootFastReturn = rootInterceptor({ next: () => nextSentinel });
    assertEquals(rootFastReturn === nextSentinel, true);

    // 2. Wire a real RPCHandler while dormant, then register global TracerProvider *after* wireRpc().
    const router = {
      v1: {
        users: {
          late: os.handler(({ input }) => ({ echo: input })),
        },
      },
    };
    const latePlugin: HandlerPlugin = new TracingPlugin({ serviceName: 'users' });
    const handler = new RPCHandler(router, { plugins: [latePlugin] });

    // Invoke before registering global provider -> zero spans recorded
    const earlyRes = await handler.handle(
      new Request('http://localhost/rpc/v1/users/late', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: { id: 'pre' } }),
      }),
      { prefix: '/rpc', context: {} },
    );
    assertEquals(earlyRes.response?.status, 200);
    assertEquals(exporter.getFinishedSpans().length, 0);

    // Register global TracerProvider *after* RPCHandler construction
    trace.setGlobalTracerProvider(provider);

    await provider.getTracer('late-test').startActiveSpan('op', async (opSpan) => {
      try {
        await invokeInterceptor(rootInterceptor, {
          next: () => Promise.resolve({ ok: true }),
        });
        await invokeInterceptor(handlerOptions.clientInterceptors?.[0], {
          path: ['v1', 'users', 'late'],
          input: { id: 'u1' },
          next: () => Promise.resolve({ id: 'u1' }),
        });
      } finally {
        opSpan.end();
      }
    });

    const lateRpcRes = await handler.handle(
      new Request('http://localhost/rpc/v1/users/late', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ json: { id: 'post' } }),
      }),
      { prefix: '/rpc', context: {} },
    );
    assertEquals(lateRpcRes.response?.status, 200);

    await provider.forceFlush();
    const recorded = exporter.getFinishedSpans();
    assertEquals(
      recorded.some((s) =>
        s.name === 'op' &&
        s.attributes['rpc.system'] === 'orpc' &&
        s.attributes['rpc.service'] === 'users' &&
        s.attributes['rpc.method'] === 'v1.users.late'
      ),
      true,
    );
    assertEquals(
      recorded.some((s) =>
        s.name === 'call_procedure' &&
        s.attributes['rpc.method'] === 'v1.users.late' &&
        s.attributes['netscript.rpc.procedure'] === 'v1.users.late'
      ),
      true,
    );

    // Explicit mock instrumentation still enables immediately for test harnesses.
    const explicitOpts: GenericHandlerOptions = {};
    new TracingPlugin({ serviceName: 'users', instrumentation }).init(explicitOpts);
    assertEquals(instrumentation.enabled, 1);
  } finally {
    new ORPCInstrumentation().disable();
    await provider.shutdown();
    clearProviderRegistration();
    trace.disable();
    context.disable();
    contextManager.disable();
    if (prevOtelDeno !== undefined) Deno.env.set('OTEL_DENO', prevOtelDeno);
    if (prevTelemetry !== undefined) Deno.env.set('NETSCRIPT_TELEMETRY_ENABLED', prevTelemetry);
  }
});

Deno.test('verbose instrumentation configures trace injection and extraction independently', () => {
  const previous = getTracer();
  try {
    new TracingPlugin({ traceDetail: 'compact', activeSpanProvider: () => undefined }).init({});
    for (const extract of [true, false]) {
      for (const inject of [false, true]) {
        new TracingPlugin({ propagation: { extract, inject }, activeSpanProvider: () => undefined })
          .init({});
        const tracer = getTracer();
        assertExists(tracer);
        assertEquals(typeof tracer.inject === 'function', inject);
        assertEquals(typeof tracer.extract === 'function', extract);
      }
    }
  } finally {
    new TracingPlugin({
      propagation: { inject: true, extract: true },
      activeSpanProvider: () => undefined,
    }).init({});
    setTracer(previous);
  }
});

Deno.test('verbose exception recording retains the original ORPCError and its cause', async () => {
  const options: GenericHandlerOptions = {};
  const span = new ActiveSpanRecorder();
  const cause = new Error('internal failure');
  const error = new ORPCError('SERVICE_UNAVAILABLE', { cause });
  new TracingPlugin({ instrumentation: new FakeInstrumentation(), activeSpanProvider: () => span })
    .init(options);
  const thrown = await assertRejects(() =>
    invokeInterceptor(options.clientInterceptors?.[0], {
      path: ['get'],
      next: () => Promise.reject(error),
    })
  );
  assertStrictEquals(thrown, error);
  assertStrictEquals(span.exceptions[0], error);
  assertStrictEquals(error.cause, cause);
});

Deno.test('registerORPCInstrumentation and TracingPlugin accept structural config and span shapes', async () => {
  const previous = getTracer();
  const handle = registerORPCInstrumentation({
    enabled: true,
    propagation: { extract: true, inject: false },
  });
  try {
    assertEquals(typeof handle.enable, 'function');
    assertEquals(typeof handle.disable, 'function');
    assertEquals(typeof handle.isEnabled, 'function');
    assertEquals(handle.isEnabled(), true);

    const recordedAttrs: Record<string, unknown> = {};
    const recordedEvents: string[] = [];
    const recordedExceptions: Error[] = [];
    let recordedStatus: { code: 0 | 1 | 2; message?: string } | undefined;

    const options: GenericHandlerOptions = {};
    new TracingPlugin({
      serviceName: 'billing',
      instrumentation: { enable: () => {} },
      instrumentationConfig: { enabled: true, propagation: { extract: true, inject: false } },
      activeSpanProvider: () => ({
        setAttribute: (key, value) => {
          recordedAttrs[key] = value;
        },
        setAttributes: (attrs) => {
          Object.assign(recordedAttrs, attrs);
        },
        setStatus: (status) => {
          recordedStatus = status;
        },
        addEvent: (name) => {
          recordedEvents.push(name);
        },
        recordException: (exception) => {
          recordedExceptions.push(exception);
        },
      }),
    }).init(options);

    await invokeInterceptor(options.routingInterceptors?.[1], {
      next: () => Promise.resolve({ matched: true }),
    });
    await invokeInterceptor(options.clientInterceptors?.[0], {
      path: ['v1', 'billing', 'charge'],
      input: { invoiceId: 'inv-1' },
      next: () => Promise.resolve({ ok: true }),
    });

    assertEquals(recordedAttrs['rpc.service'], 'billing');
    assertEquals(recordedAttrs['rpc.method'], 'v1.billing.charge');
    assertEquals(recordedAttrs['rpc.input_keys'], 'invoiceId');
    assertEquals(recordedStatus?.code, SpanStatusCode.OK);
    assertEquals(recordedEvents, ['rpc.procedure.start', 'rpc.procedure.success']);
    assertEquals(recordedExceptions.length, 0);
  } finally {
    handle.disable();
    new TracingPlugin({
      propagation: { inject: true, extract: true },
      activeSpanProvider: () => undefined,
    }).init({});
    setTracer(previous);
  }
});
