import { assert, assertEquals } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import { getRootContext, isActiveContextRoot, withContext } from '../../context.ts';

Deno.test('getRootContext and isActiveContextRoot distinguish clean root, active spans, and non-span values', () => {
  context.disable();
  const manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);

  try {
    assertEquals(getRootContext(), ROOT_CONTEXT);
    assertEquals(isActiveContextRoot(), true);

    // Non-span context value (e.g. baggage or custom symbol key) must report non-root.
    const nonSpanKey = Symbol('telemetry-root-check-non-span');
    const nonSpanContext = getRootContext().setValue(nonSpanKey, 'ambient-value');
    withContext(nonSpanContext, () => {
      assertEquals(trace.getActiveSpan(), undefined);
      assertEquals(isActiveContextRoot(), false);

      // Re-entering getRootContext() restores clean root detection.
      withContext(getRootContext(), () => {
        assertEquals(isActiveContextRoot(), true);
      });
    });

    // Active span context must also report non-root.
    const spanContext = trace.setSpanContext(ROOT_CONTEXT, {
      traceId: '11111111111111111111111111111111',
      spanId: '2222222222222222',
      traceFlags: 1,
    });
    withContext(spanContext, () => {
      assertEquals(isActiveContextRoot(), false);
    });

    assertEquals(isActiveContextRoot(), true);
  } finally {
    context.disable();
    manager.disable();
  }
});

Deno.test('isActiveContextRoot is false for a value when the context manager ignores undefined', () => {
  context.disable();
  const manager = new AsyncLocalStorageContextManager().enable();
  const enter = manager.with.bind(manager);
  manager.with = (next, ...rest) => enter(next ?? manager.active(), ...rest);
  context.setGlobalContextManager(manager);

  try {
    withContext(getRootContext().setValue(Symbol('value'), 1), () => {
      assertEquals(isActiveContextRoot(), false);
    });
    assertEquals(isActiveContextRoot(), true);
  } finally {
    context.disable();
    manager.disable();
  }
});

Deno.test('isActiveContextRoot knows the empty context of the telemetry built into Deno', async () => {
  const { success, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--allow-all', fromFileUrl(new URL('./deno-root-context.ts', import.meta.url))],
    env: { OTEL_DENO: 'true', OTEL_EXPORTER_OTLP_PROTOCOL: 'console' },
    stdout: 'null',
    stderr: 'piped',
  }).output();
  assert(success, new TextDecoder().decode(stderr));
});
