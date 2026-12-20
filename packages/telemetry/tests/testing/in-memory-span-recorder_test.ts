import { assertEquals } from '@std/assert';
import { createInMemorySpanRecorder } from '../../src/testing/mod.ts';
import { withSpan, withSpanSync } from '../../mod.ts';
import { SpanStatusCode } from '../../src/domain/types.ts';

Deno.test('in-memory recorder captures span name, attributes, and default status', async () => {
  const recorder = createInMemorySpanRecorder();

  await withSpan(recorder, 'unit.work', (span) => {
    span.setAttribute('netscript.unit', 'recorder');
    span.addEvent('progress', { pct: 50 });
  });

  const [snapshot] = recorder.snapshots();
  assertEquals(recorder.size, 1);
  assertEquals(snapshot?.name, 'unit.work');
  assertEquals(snapshot?.attributes['netscript.unit'], 'recorder');
  assertEquals(snapshot?.events[0]?.name, 'progress');
  assertEquals(snapshot?.status.code, SpanStatusCode.UNSET);
  assertEquals(snapshot?.ended, true);
});

Deno.test('in-memory recorder records exception and error status on throw', async () => {
  const recorder = createInMemorySpanRecorder();

  await withSpan(recorder, 'unit.fail', () => {
    throw new Error('boom');
  }).catch(() => {});

  const [snapshot] = recorder.snapshots();
  assertEquals(snapshot?.status.code, SpanStatusCode.ERROR);
  assertEquals(snapshot?.exceptions.length, 1);
});

Deno.test('in-memory recorder reset clears captured spans', () => {
  const recorder = createInMemorySpanRecorder();
  recorder.startSpan('a');
  recorder.startSpan('b');
  assertEquals(recorder.size, 2);
  recorder.reset();
  assertEquals(recorder.size, 0);
});

Deno.test('span helpers preserve handled errors and explicit success on return', async () => {
  const recorder = createInMemorySpanRecorder();
  const status = { code: SpanStatusCode.ERROR, message: 'invalid_arguments' };
  const response = await withSpan(recorder, 'async', async (span) => {
    await Promise.resolve();
    span.setStatus(status);
    return { isError: true };
  });
  assertEquals(response, { isError: true });
  assertEquals(
    withSpanSync(recorder, 'sync', (span) => {
      span.setStatus(status);
      return 422;
    }),
    422,
  );
  withSpanSync(recorder, 'default', () => undefined);
  withSpanSync(recorder, 'explicit', (span) => span.setStatus({ code: SpanStatusCode.OK }));
  assertEquals(recorder.snapshots().map((span) => span.status), [
    status,
    status,
    { code: SpanStatusCode.UNSET },
    { code: SpanStatusCode.OK },
  ]);
  assertEquals(recorder.snapshots().every((span) => span.ended && !span.exceptions.length), true);
});
