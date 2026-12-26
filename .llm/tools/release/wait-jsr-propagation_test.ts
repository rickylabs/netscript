import { assertEquals, assertRejects } from '@std/assert';
import { waitForJsrPropagation } from './wait-jsr-propagation.ts';

Deno.test('waitForJsrPropagation polls every package meta.json until all advertise the published version', async () => {
  const packages = ['@netscript/a', '@netscript/b', '@netscript/c', '@netscript/d'];
  const calls = new Map<string, number>();
  let inflight = 0;
  let maxInflight = 0;
  const sleeps: number[] = [];

  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    const pkg = packages.find((name) => url === `https://jsr.io/${name}/meta.json`);
    if (!pkg) return new Response('not found', { status: 404 });

    inflight++;
    maxInflight = Math.max(maxInflight, inflight);
    const attempt = (calls.get(pkg) ?? 0) + 1;
    calls.set(pkg, attempt);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inflight--;

    // `@netscript/a` & `@netscript/b` appear on attempt 1; `@netscript/c` on 2; `@netscript/d` on 3.
    const readyOn = pkg === '@netscript/d' ? 3 : pkg === '@netscript/c' ? 2 : 1;
    const versions = attempt >= readyOn
      ? { '0.0.12': {}, '0.0.13-canary.1': {} }
      : { '0.0.12': {} };
    return Response.json({ versions });
  };

  const result = await waitForJsrPropagation({
    packageNames: packages,
    version: '0.0.13-canary.1',
    timeoutMs: 60_000,
    intervalMs: 50,
    settleMs: 100,
    concurrency: 2,
    fetcher,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    log: () => {},
  });

  assertEquals(result.attempts, 3);
  assertEquals(result.totalPackages, 4);
  assertEquals(calls.get('@netscript/a'), 1);
  assertEquals(calls.get('@netscript/b'), 1);
  assertEquals(calls.get('@netscript/c'), 2);
  assertEquals(calls.get('@netscript/d'), 3);
  assertEquals(sleeps, [50, 50, 100]);
  assertEquals(maxInflight <= 2, true);
});

Deno.test('waitForJsrPropagation fails closed on timeout and names missing packages', async () => {
  let clock = 0;
  const fetcher: typeof fetch = (input) => {
    const url = String(input);
    if (url === 'https://jsr.io/@netscript/ready/meta.json') {
      return Promise.resolve(Response.json({ versions: { '0.1.0': {} } }));
    }
    return Promise.resolve(Response.json({ versions: { '0.0.9': {} } }));
  };

  await assertRejects(
    async () =>
      await waitForJsrPropagation({
        packageNames: ['@netscript/ready', '@netscript/stale'],
        version: '0.1.0',
        timeoutMs: 100,
        intervalMs: 60,
        settleMs: 10,
        fetcher,
        now: () => clock,
        sleep: (ms) => {
          clock += ms;
          return Promise.resolve();
        },
        log: () => {},
      }),
    Error,
    '@netscript/stale',
  );
});
