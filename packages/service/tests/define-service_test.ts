import { assertEquals } from '@std/assert';
import type { DbHealthPort } from '@netscript/database/ports';
import { defineService } from '../mod.ts';

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    Deno.env.delete(name);
    return;
  }
  Deno.env.set(name, value);
}

Deno.test('defineService leaves database cleanup to the host on manual stop', async () => {
  let checkCount = 0;
  let closeCount = 0;
  let closed = false;
  const db: DbHealthPort & { close(): Promise<void> } = {
    checkHealth() {
      if (closed) throw new Error('Host database was closed prematurely');
      checkCount += 1;
      return Promise.resolve({ target: 'primary', healthy: true, durationMs: 1 });
    },
    close(): Promise<void> {
      closeCount += 1;
      closed = true;
      return Promise.resolve();
    },
  };

  const running = await defineService({}, {
    auth: { public: true, reason: 'Public fixture for behavior unrelated to authentication' },
    name: 'define-service-close',
    port: 0,
    db,
  });
  await running.stop();
  await running.stop();

  assertEquals(checkCount, 1);
  assertEquals(closeCount, 0);
  assertEquals((await db.checkHealth()).healthy, true);
  assertEquals(checkCount, 2);
  await db.close();
  assertEquals(closeCount, 1);
});

Deno.test('defineService exposes a friendly service landing response', async () => {
  const running = await defineService({}, {
    auth: { public: true, reason: 'Public fixture for behavior unrelated to authentication' },
    name: 'define-service-landing',
    port: 0,
  });

  try {
    const response = await running.app.request('/');
    const body = await response.json();

    assertEquals(response.status, 200);
    assertEquals(body.service, 'define-service-landing');
    assertEquals(
      body.message,
      'NetScript service is running. Open /api/docs for the oRPC playground.',
    );
    assertEquals(body.endpoints.playground, '/api/docs');
  } finally {
    await running.stop();
  }
});

Deno.test('defineService aggregate health selects sqlite and excludes unused mysql', async () => {
  const previousProvider = Deno.env.get('DB_PROVIDER');
  Deno.env.set('DB_PROVIDER', 'sqlite');
  let mysqlChecks = 0;
  let sqliteChecks = 0;

  const running = await defineService({}, {
    auth: { public: true, reason: 'Public fixture for behavior unrelated to authentication' },
    name: 'define-service-provider-health',
    port: 0,
    db: {
      mysql: {
        checkHealth() {
          mysqlChecks += 1;
          return Promise.reject(new Error('unused mysql queried'));
        },
      } satisfies DbHealthPort,
      sqlite: {
        checkHealth() {
          sqliteChecks += 1;
          return Promise.resolve({ target: 'sqlite', healthy: true, durationMs: 1 });
        },
      } satisfies DbHealthPort,
    },
  });

  try {
    const response = await running.app.request('/health');
    const body = await response.json();

    assertEquals(response.status, 200);
    assertEquals(body.status, 'healthy');
    assertEquals(body.checks.map((check: { name: string }) => check.name), ['database:sqlite']);
    assertEquals(mysqlChecks, 0);
    // 1 during startup connectivity hook + 1 during /health
    assertEquals(sqliteChecks, 2);
  } finally {
    await running.stop();
    restoreEnv('DB_PROVIDER', previousProvider);
  }
});

Deno.test('defineService preserves readiness for the configured database', async () => {
  const previousProvider = Deno.env.get('DB_PROVIDER');
  Deno.env.set('DB_PROVIDER', 'sqlite');
  let healthy = true;

  const running = await defineService({}, {
    auth: { public: true, reason: 'Public fixture for behavior unrelated to authentication' },
    name: 'define-service-provider-readiness',
    port: 0,
    db: {
      mysql: {
        checkHealth() {
          return Promise.reject(new Error('unused mysql queried'));
        },
      } satisfies DbHealthPort,
      sqlite: {
        checkHealth() {
          return Promise.resolve(
            healthy ? { target: 'sqlite', healthy: true, durationMs: 1 } : {
              target: 'sqlite',
              healthy: false,
              code: 'db.connection.unavailable',
              durationMs: 1,
            },
          );
        },
      } satisfies DbHealthPort,
    },
  });

  try {
    const readyResponse = await running.app.request('/health/ready');
    assertEquals(readyResponse.status, 200);
    assertEquals(await readyResponse.json(), { ready: true });

    healthy = false;
    const notReadyResponse = await running.app.request('/health/ready');
    assertEquals(notReadyResponse.status, 503);
    assertEquals(await notReadyResponse.json(), { ready: false });
  } finally {
    await running.stop();
    restoreEnv('DB_PROVIDER', previousProvider);
  }
});

Deno.test('defineService skips close hook for non-closeable DbHealthPort client', async () => {
  let checkCount = 0;
  const db: DbHealthPort = {
    checkHealth() {
      checkCount += 1;
      return Promise.resolve({ target: 'primary', healthy: true, durationMs: 1 });
    },
  };

  const running = await defineService({}, {
    auth: { public: true, reason: 'Public fixture for behavior unrelated to authentication' },
    name: 'define-service-no-close',
    port: 0,
    db,
  });
  await running.stop();

  assertEquals(checkCount, 1);
});
