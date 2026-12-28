/** Ordering and isolation of StreamDB status notifications. @module */

import { assertEquals } from '@std/assert';
import { createStreamDBStatusTracker } from './stream-db-status.ts';

const offline = { error: new TypeError('offline'), restartable: true };

function silenced(action: (errors: unknown[]) => void | Promise<void>): Promise<void> {
  const original = console.error;
  const errors: unknown[] = [];
  console.error = (...args: unknown[]) => errors.push(args.at(-1));
  return Promise.resolve(action(errors)).finally(() => {
    console.error = original;
  });
}

Deno.test('status listeners receive each change once and never during subscribe', () => {
  const tracker = createStreamDBStatusTracker();
  const seen: string[] = [];
  tracker.set('connecting');
  const unsubscribe = tracker.subscribe((status) => seen.push(status));
  assertEquals(seen, []);
  tracker.set('connecting');
  tracker.set('live');
  tracker.set('live');
  tracker.set('retrying');
  unsubscribe();
  unsubscribe();
  tracker.set('live');
  assertEquals(seen, ['live', 'retrying']);
});

Deno.test('the same status listener can hold two independent subscriptions', () => {
  const tracker = createStreamDBStatusTracker();
  const seen: string[] = [];
  const listener = (status: string) => seen.push(status);
  const first = tracker.subscribe(listener);
  tracker.subscribe(listener);
  first();
  tracker.set('connecting');
  assertEquals(seen, ['connecting']);
});

Deno.test('a change made inside a status listener reaches every listener in order', () => {
  const tracker = createStreamDBStatusTracker();
  const first: string[] = [];
  const second: string[] = [];
  const late: string[] = [];
  tracker.subscribe((status) => {
    first.push(status);
    if (status !== 'failed') return;
    tracker.subscribe((status) => late.push(status));
    tracker.set('connecting');
  });
  tracker.subscribe((status) => second.push(status));
  tracker.fail(offline);
  assertEquals(first, ['failed', 'connecting']);
  assertEquals(second, ['failed', 'connecting']);
  assertEquals(late, ['connecting']);
});

Deno.test('closing inside a status listener leaves only stopped for the others', () => {
  const tracker = createStreamDBStatusTracker();
  const first: string[] = [];
  const second: string[] = [];
  tracker.subscribe((status) => {
    first.push(status);
    if (status === 'failed') tracker.close();
  });
  tracker.subscribe((status) => second.push(status));
  tracker.fail(offline);
  tracker.set('live');
  tracker.close();
  assertEquals(first, ['failed', 'stopped']);
  assertEquals(second, ['stopped']);
  assertEquals(tracker.current, 'stopped');
  tracker.subscribe((status) => second.push(status));
  assertEquals(second, ['stopped']);
});

Deno.test('a status listener that throws or rejects harms nobody else', async () => {
  await silenced(async (errors) => {
    const tracker = createStreamDBStatusTracker();
    const seen: string[] = [];
    const thrown = new Error('thrown');
    const rejected = new Error('rejected');
    tracker.subscribe(() => {
      throw thrown;
    });
    tracker.subscribe(() => Promise.reject(rejected));
    tracker.subscribe((status) => seen.push(status));
    tracker.set('connecting');
    tracker.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(seen, ['connecting', 'stopped']);
    assertEquals(errors, [thrown, thrown, rejected, rejected]);
  });
});

Deno.test('only a failed notification carries the failure, also when it waited in the queue', () => {
  const tracker = createStreamDBStatusTracker();
  const calls: unknown[][] = [];
  tracker.subscribe((status) => {
    if (status !== 'retrying') return;
    tracker.fail(offline);
    tracker.set('connecting');
  });
  tracker.subscribe((...call) => calls.push(call));
  tracker.set('retrying');
  assertEquals(calls, [['retrying'], ['failed', offline], ['connecting']]);
});
