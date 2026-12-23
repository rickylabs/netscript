import { assertEquals, assertRejects } from '@std/assert';
import type { DbHealthPort } from '@netscript/database/ports';
import { createDatabaseConnectivityStartupHook } from '../src/diagnostics/database-connectivity.ts';

Deno.test('createDatabaseConnectivityStartupHook verifies healthy DbHealthPort on first attempt', async () => {
  const timeouts: Array<number | undefined> = [];
  const database: DbHealthPort = {
    checkHealth(options) {
      timeouts.push(options?.timeoutMs);
      return Promise.resolve({ target: 'primary', healthy: true, durationMs: 2 });
    },
  };

  await createDatabaseConnectivityStartupHook({
    serviceName: 'orders',
    database,
    timeoutMs: 1500,
    retryDelayMs: 0,
  })();

  assertEquals(timeouts, [1500]);
});

Deno.test('createDatabaseConnectivityStartupHook retries unhealthy probes and recovers', async () => {
  let attempts = 0;
  const database: DbHealthPort = {
    checkHealth() {
      attempts += 1;
      return Promise.resolve(
        attempts < 3
          ? { target: 'primary', healthy: false, code: 'db.connection.unavailable', durationMs: 4 }
          : { target: 'primary', healthy: true, durationMs: 1 },
      );
    },
  };

  await createDatabaseConnectivityStartupHook({
    serviceName: 'orders',
    database,
    maxRetries: 3,
    retryDelayMs: 0,
  })();

  assertEquals(attempts, 3);
});

Deno.test('createDatabaseConnectivityStartupHook throws after exhausting retries', async () => {
  let attempts = 0;
  const database: DbHealthPort = {
    checkHealth() {
      attempts += 1;
      return Promise.resolve({
        target: 'primary',
        healthy: false,
        code: 'db.connection.timeout',
        durationMs: 10,
      });
    },
  };

  await assertRejects(
    () =>
      createDatabaseConnectivityStartupHook({
        serviceName: 'orders',
        database,
        maxRetries: 3,
        retryDelayMs: 0,
      })(),
    Error,
    'Database connectivity check failed (db.connection.timeout)',
  );
  assertEquals(attempts, 3);
});
