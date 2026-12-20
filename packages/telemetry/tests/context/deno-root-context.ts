import { assertEquals } from '@std/assert';
import { context, trace } from '@opentelemetry/api';
import { isActiveContextRoot, withContext } from '../../context.ts';

// root-context_test.ts runs this file with Deno's own telemetry switched on.
assertEquals(isActiveContextRoot(), true);
withContext(context.active().setValue(Symbol('value'), 1), () => {
  assertEquals(isActiveContextRoot(), false);
});
trace.getTracer('root-context').startActiveSpan('work', (span) => {
  assertEquals(isActiveContextRoot(), false);
  span.end();
});
await Promise.resolve();
assertEquals(isActiveContextRoot(), true);
