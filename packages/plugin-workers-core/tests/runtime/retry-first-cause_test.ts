import { assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { executeJobWithRetry, resolveJobRetryPolicy } from '../../src/runtime/mod.ts';

for (
  const cause of [
    new Error('Handler failure.'),
    new DOMException('Deadline first.', 'TimeoutError'),
  ]
) {
  Deno.test(`retry retains ${cause.name} when shutdown races the rejected attempt`, async () => {
    const controller = new AbortController();
    const result = await executeJobWithRetry(
      () => {
        controller.abort(new DOMException('Later shutdown.', 'ShutdownError'));
        return Promise.reject(cause);
      },
      resolveJobRetryPolicy({ id: 'first-cause', maxRetries: 0 }),
      { signal: controller.signal },
    )
      .catch((error: unknown) => error);
    assertStrictEquals(result, cause);
  });
}

Deno.test('executeJobWithRetry bounds data errors at maxRetries and gives outages and unknown DbErrors all attempts', async () => {
  const immediateClock = {
    now: () => 0,
    schedule(_ms: number, run: () => void) {
      queueMicrotask(run);
      return () => {};
    },
  };
  const policy = resolveJobRetryPolicy({ id: 'db-retry', maxRetries: 2, retryDelay: 1 });
  const signal = new AbortController().signal;

  let outageAttempts = 0;
  const recovered = await executeJobWithRetry(
    () => {
      outageAttempts += 1;
      if (outageAttempts < 3) {
        return Promise.reject(
          Object.assign(new Error('db.connection.unavailable'), {
            name: 'DbError',
            code: 'db.connection.unavailable',
            retryable: true,
          }),
        );
      }
      return Promise.resolve({ success: true });
    },
    policy,
    { signal, clock: immediateClock },
  );
  assertEquals(recovered, { success: true, attempts: 3 });

  let unknownAttempts = 0;
  const recoveredUnknown = await executeJobWithRetry(
    () => {
      unknownAttempts += 1;
      if (unknownAttempts < 3) {
        return Promise.reject(
          Object.assign(new Error('db.query.failed'), {
            name: 'DbError',
            code: 'db.query.failed',
            retryable: false,
          }),
        );
      }
      return Promise.resolve({ success: true });
    },
    policy,
    { signal, clock: immediateClock },
  );
  assertEquals(recoveredUnknown, { success: true, attempts: 3 });

  let dataAttempts = 0;
  const badInput = Object.assign(new Error('db.query.invalid_input'), {
    name: 'DbError',
    code: 'db.query.invalid_input',
    retryable: false,
  });
  const caught = await assertRejects(
    () =>
      executeJobWithRetry(
        () => {
          dataAttempts += 1;
          return Promise.reject(badInput);
        },
        policy,
        { signal, clock: immediateClock },
      ),
    Error,
  );
  assertStrictEquals(caught, badInput);
  assertEquals(dataAttempts, 3);
});
