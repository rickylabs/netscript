import { assertEquals, assertStrictEquals } from '@std/assert';
import { context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
import { getTracer, setTracer } from '@orpc/shared';
import type { GenericHandlerOptions } from '../../src/orpc/_types.ts';
import { TracingPlugin } from '../../orpc.ts';

Deno.test('mixed-mode oRPC bypass preserves explicit parents and never ends the caller', async () => {
  const previous = getTracer();
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  const other = trace.setSpanContext(ROOT_CONTEXT, {
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
    traceFlags: 0,
    isRemote: true,
  });
  const local = trace.setSpanContext(ROOT_CONTEXT, {
    traceId: 'c'.repeat(32),
    spanId: 'd'.repeat(16),
    traceFlags: 1,
  });
  try {
    new TracingPlugin({ activeSpanProvider: () => undefined }).init({});
    const parent = context.with(other, () => getTracer()!.getActiveSpan());
    const handler: GenericHandlerOptions = {};
    new TracingPlugin({
      traceDetail: 'compact',
      activeSpanProvider: () => undefined,
    }).init(handler);
    await context.with(local, () =>
      handler.routingInterceptors![0]!({
        next: async () => {
          const bypass = getTracer()!;
          const active = trace.getActiveSpan()!;
          assertEquals(bypass.getActiveSpan(), undefined);
          const ignored = bypass.startSpan('x');
          ignored.updateName('ignored');
          ignored.end();
          await bypass.startActiveSpan('x', parent, async (span) => {
            await Promise.resolve();
            assertStrictEquals(trace.getActiveSpan(), trace.getSpan(other));
            assertStrictEquals(span, ignored);
            assertEquals(getTracer()!.getActiveSpan(), undefined);
          });
          assertStrictEquals(trace.getActiveSpan(), active);
          await bypass.startActiveSpan('y', undefined, async (span) => {
            await Promise.resolve();
            assertStrictEquals(trace.getActiveSpan(), active);
            assertStrictEquals(span, ignored);
          });
        },
      }));
  } finally {
    setTracer(previous);
    context.disable();
    manager.disable();
  }
});
