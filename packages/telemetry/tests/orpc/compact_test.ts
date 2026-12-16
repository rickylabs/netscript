import { assertEquals, assertStrictEquals } from '@std/assert';
import { context, INVALID_SPAN_CONTEXT, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import { getGlobalOtelConfig, setGlobalOtelConfig } from '@orpc/shared';
import { TracingPlugin } from '../../orpc.ts';

Deno.test('mixed-mode oRPC bypass preserves explicit parents and never ends the caller', async () => {
  const previous = getGlobalOtelConfig();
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
    const handler = new TracingPlugin({
      traceDetail: 'compact',
      activeSpanProvider: () => undefined,
    }).init({});
    await context.with(local, () =>
      handler.rootInterceptors![0]!({
        next: async () => {
          const bypass = getGlobalOtelConfig()!.tracer;
          const active = trace.getActiveSpan()!;
          const explicit = trace.getSpan(other)!;
          assertEquals(bypass.startSpan('x', {}, other).spanContext(), explicit.spanContext());
          await bypass.startActiveSpan('x', {}, other, async (s) => {
            await Promise.resolve();
            assertStrictEquals(trace.getActiveSpan(), explicit);
            assertEquals(s.spanContext(), explicit.spanContext());
            assertStrictEquals(getGlobalOtelConfig()!.tracer, bypass);
          });
          assertStrictEquals(trace.getActiveSpan(), active);
          assertEquals(
            bypass.startSpan('root', { root: true }, other).spanContext(),
            INVALID_SPAN_CONTEXT,
          );
          bypass.startActiveSpan('root', { root: true }, other, (s) => {
            assertEquals(s.spanContext(), INVALID_SPAN_CONTEXT);
            assertEquals(trace.getActiveSpan(), undefined);
          });
          assertStrictEquals(trace.getActiveSpan(), active);
          bypass.startActiveSpan('x', (s) => assertEquals(s.spanContext(), active.spanContext()));
          bypass.startActiveSpan(
            'x',
            {},
            (s) => assertEquals(s.spanContext(), active.spanContext()),
          );
        },
      }));
  } finally {
    setGlobalOtelConfig(previous);
    context.disable();
    manager.disable();
  }
});
