import { assertEquals } from '@std/assert';
import { getTracer, setTracer } from '@orpc/shared';
import { SpanStatusCode } from '@opentelemetry/api';
import {
  type GenericHandlerOptions,
  registerORPCInstrumentation,
  TracingPlugin,
} from '../../orpc.ts';

async function invokeInterceptor(interceptor: unknown, options: unknown): Promise<unknown> {
  if (typeof interceptor !== 'function') {
    throw new TypeError('Expected the plugin to register an interceptor');
  }
  return await Reflect.apply(interceptor, undefined, [options]);
}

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
    new TracingPlugin({
      propagation: { inject: true, extract: true },
      activeSpanProvider: () => undefined,
    }).init({});
    handle.disable();
    setTracer(previous);
  }
});
