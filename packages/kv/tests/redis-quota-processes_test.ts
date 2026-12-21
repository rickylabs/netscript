/** Opt in with NETSCRIPT_TEST_REDIS_SERVER pointing to a native Redis 7+ executable. */
import { assert, assertEquals } from '@std/assert';
import { Redis } from 'ioredis';
import { deadline } from '@std/async';

const binary = Deno.env.get('NETSCRIPT_TEST_REDIS_SERVER');

async function ready(process: Deno.ChildProcess, pattern: RegExp) {
  const result = Promise.withResolvers<string>();
  // Keep draining structured service logs after the startup marker.
  let pending = '';
  const drain = process.stdout.pipeThrough(new TextDecoderStream()).pipeTo(
    new WritableStream({
      write(chunk) {
        pending = (pending + chunk).slice(-4096);
        const match = pattern.exec(pending);
        if (match) result.resolve(match[1] ?? '');
      },
      close() {
        result.reject(new Error('Process exited before readiness'));
      },
    }),
  );
  return { value: await deadline(result.promise, 30_000), drain };
}

function calls(stats: string, command: string) {
  return Number(new RegExp('cmdstat_' + command + ':calls=([0-9]+)').exec(stats)?.[1] ?? 0);
}

Deno.test({
  name:
    'four HTTP processes share exact Redis reservations, single EVAL, no watch traffic and 503 on outage',
  ignore: !binary,
  async fn() {
    assert(binary);
    const hostname = '127.0.0.1';
    const socket = Deno.listen({ hostname, port: 0 });
    const port = socket.addr.port;
    socket.close();
    const url = 'redis://' + hostname + ':' + port;
    const temp = await Deno.makeTempDir();
    try {
      await using redis = new Deno.Command(binary, {
        cwd: temp,
        args: ['--bind', hostname, '--port', String(port), '--save', '', '--appendonly', 'no'],
        stdout: 'piped',
      }).spawn();
      const server = await ready(redis, /Ready to accept connections/);
      const inspect = new Redis(url);
      await using children = new AsyncDisposableStack();
      try {
        const seconds = Number((await inspect.time())[0]);
        // Keep all comparisons in a single store window, even around midnight.
        const duration = seconds % 3600 < 3540 ? 3_600_000 : 3_600_001;
        const processes = Array.from(
          { length: 4 },
          (_, index) =>
            children.use(new Deno.Command(Deno.execPath(), {
              args: [
                'run',
                '--cached-only',
                '--frozen',
                '--unstable-kv',
                '-A',
                new URL('../../service/tests/_fixtures/variable-quota-service.ts', import.meta.url)
                  .href,
                url,
                index % 2 ? '59999' : '60001',
                String(duration),
              ],
              stdin: 'piped',
              stdout: 'piped',
              stderr: 'null',
            }).spawn()),
        );
        const hosts = await Promise.all(processes.map((child) => ready(child, /READY=(\d+)\n/)));
        const request = async (i: number, token: string) => {
          const target = 'http://127.0.0.1:' + hosts[i % 4].value + '/api/rpc/read';
          const response = await fetch(target, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-NetScript-RPC-Protocol': 'orpc-v2',
              authorization: 'Bearer ' + token,
            },
            body: '{"json":{}}',
          });
          const text = await response.text();
          if (response.status === 429) {
            const retry = Number(response.headers.get('retry-after'));
            assert(Number.isInteger(retry) && retry >= 1 && retry <= Math.ceil(duration / 1000));
          } else {
            assert(!response.headers.has('retry-after'));
          }
          if (response.status === 503) assert(!text.includes(url));
          return response.status;
        };
        for (const round of [0, 1, 2]) {
          for (const [index, limit] of [100, 1_000_000].entries()) {
            const token = 'client-' + (2 * round + index);
            const before = await inspect.info('commandstats');
            const statuses = await Promise.all(
              Array.from({ length: 256 }, (_, i) => request(i, token)),
            );
            const after = await inspect.info('commandstats');
            assertEquals(statuses.filter((s) => s === 200).length, Math.min(limit, 256));
            assertEquals(statuses.filter((s) => s === 429).length, Math.max(256 - limit, 0));
            assertEquals(calls(after, 'eval') - calls(before, 'eval'), 256);
            for (const command of ['publish', 'watch', 'multi', 'exec']) {
              assertEquals(calls(after, command) - calls(before, command), 0, command);
            }
          }
        }
        const counters = await inspect.keys('__netscript_quota_v1:*');
        assertEquals(counters.length, 6);
        assertEquals((await inspect.mget(...counters)).sort(), [
          '100',
          '100',
          '100',
          '256',
          '256',
          '256',
        ]);
        for (const counter of counters) {
          const expiry = Number(await inspect.call('PEXPIRETIME', counter));
          assert(expiry > seconds * 1000 && expiry % duration === 0);
        }
        // Three credential versions authorize one tenant-local subject.
        assertEquals(await request(0, 'standard'), 200);
        assertEquals(await request(1, 'standard'), 200);
        assertEquals(await request(2, 'reduced'), 429);
        assertEquals(await request(3, 'increased'), 200);
        assertEquals(await request(0, 'increased'), 429);
        inspect.disconnect();
        redis.kill('SIGTERM');
        await redis.status;
        await server.drain;
        assertEquals(await request(0, 'client-0'), 503);
        await Promise.all(processes.map((child) => child.stdin.close()));
        for (const child of processes) assert((await child.status).success);
        await Promise.all(hosts.map((host) => host.drain));
      } finally {
        inspect.disconnect();
      }
    } finally {
      await Deno.remove(temp, { recursive: true });
    }
  },
});
