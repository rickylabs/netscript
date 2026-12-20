// Isolated experiment. No application Redis namespace or published adapter involved.
import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { TextLineStream } from 'jsr:@std/streams@1/text-line-stream';
import { Redis } from 'npm:ioredis@^5.11.1';
import { cpuUsage } from 'node:process';

const url = Deno.env.get('NETSCRIPT_TEST_REDIS_URL');
assert(url && Deno.env.get('DISPOSABLE_REDIS_FIXTURE') === '1');
const client = new Redis(url, {
  lazyConnect: true,
  enableOfflineQueue: false,
  autoResendUnfulfilledCommands: false,
  maxRetriesPerRequest: 0,
  retryStrategy: () => null,
});
const duration = 60000;
const script = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local limit, deadline, duration = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
if now >= deadline or now < deadline - duration then return redis.error_reply('window mismatch') end
local raw = redis.call('GET', KEYS[1])
if raw and (#raw > 16 or not string.match(raw, '^[1-9]%d*$') or tonumber(raw) > 9007199254740991
    or redis.call('PEXPIRETIME', KEYS[1]) ~= deadline) then
  return redis.error_reply('invalid counter')
end
local count = raw and tonumber(raw) or 0
if count >= limit then return 0 end
redis.call('SET', KEYS[1], string.format('%.0f', count + 1), 'PXAT', ARGV[2])
return 1`;

const encoder = new TextEncoder();
function key(prefix: string, end: number, subject: string, tenant?: string) {
  function field(value: string) {
    const n = encoder.encode(value).length;
    if (!value.isWellFormed() || !n || n > 256) throw new TypeError('invalid identity');
    return n + ':' + value;
  }
  return prefix + ':quota-v2:' + end + ':' + (tenant === undefined ? '0' : '1' + field(tenant)) +
    field(subject);
}
async function reserve(k: string, limit: number, end: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  assert(Number.isSafeInteger(limit) && limit > 0);
  assert(Number.isSafeInteger(end) && end > 0 && end % duration === 0);
  const decision = await client.eval(script, 1, k, limit, end, duration);
  assert(decision === 0 || decision === 1);
  return decision === 1;
}
function lines(source: ReadableStream<Uint8Array<ArrayBuffer>>) {
  return source.pipeThrough(new TextDecoderStream()).pipeThrough(new TextLineStream());
}
async function worker() {
  console.log('ready');
  for await (const line of lines(Deno.stdin.readable)) {
    const { k, limit, end } = JSON.parse(line);
    const start = cpuUsage();
    const decisions = await Promise.all(Array.from({ length: 64 }, async () => {
      const begin = performance.now();
      const admitted = await reserve(k, limit, end);
      return { admitted, ms: performance.now() - begin };
    }));
    const cpu = cpuUsage(start);
    console.log(JSON.stringify({ decisions, cpuUs: cpu.user + cpu.system }));
  }
}
function spawn() {
  const child = new Deno.Command(Deno.execPath(), {
    args: ['run', '--cached-only', '--frozen', '-A', import.meta.url, '--child'],
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'inherit',
  }).spawn();
  const requests = child.stdin.getWriter(), responses = lines(child.stdout).getReader();
  return { child, requests, responses };
}
async function stats() {
  const info = await client.info('commandstats');
  const count = (name: string) =>
    Number(info.match(new RegExp('cmdstat_' + name + ':calls=([0-9]+)'))?.[1] ?? 0);
  return { eval: count('eval'), publish: count('publish') };
}
async function main() {
  const children = Array.from({ length: 4 }, spawn);
  const prefix = crypto.randomUUID();
  try {
    await Promise.all(
      children.map(async (p) => assertEquals((await p.responses.read()).value, 'ready')),
    );
    const [sec, usec] = await client.time();
    const now = Number(sec) * 1000 + Math.floor(Number(usec) / 1000);
    const end = (Math.floor(now / duration) + 1) * duration;
    assert(end - now > 3000, 'retry in next window');
    for (const limit of [1_000_000, 100]) {
      const k = key(prefix, end, crypto.randomUUID());
      const request = encoder.encode(JSON.stringify({ k, limit, end }) + '\n');
      const before = await stats();
      const start = performance.now();
      const results = await Promise.all(children.map(async (p) => {
        await p.requests.write(request);
        const result = await p.responses.read();
        assert(!result.done);
        return JSON.parse(result.value) as {
          decisions: { admitted: boolean; ms: number }[];
          cpuUs: number;
        };
      }));
      const elapsedMs = performance.now() - start;
      const after = await stats();
      const decisions = results.flatMap((r) => r.decisions).sort((a, b) => a.ms - b.ms);
      const allowed = decisions.filter((d) => d.admitted).length;
      assertEquals(decisions.length, 256);
      assertEquals(allowed, Math.min(limit, 256));
      assertEquals(await client.get(k), String(allowed));
      assertEquals(await client.call('PEXPIRETIME', k), end);
      assertEquals(after.eval - before.eval, 256);
      assertEquals(after.publish - before.publish, 0);
      console.log(
        JSON.stringify({
          limit,
          allowed,
          quota: 256 - allowed,
          calls: after.eval - before.eval,
          publish: after.publish - before.publish,
          elapsedMs,
          p99Ms: decisions[Math.ceil(256 * 0.99) - 1].ms,
          cpuUs: results.reduce((n, r) => n + r.cpuUs, 0),
        }),
      );
    }
    const k = key(prefix, end, 'a:b', 'c');
    assert(k !== key(prefix, end, 'b', 'c:a'));
    assert(key(prefix, end, 'b') !== key(prefix, end, 'b', '0'));
    assertThrows(() => key(prefix, end, '🚲'.repeat(65)));
    assertThrows(() => key(prefix, end, '\ud800'));
    for (
      const [limit, expected] of [[3, true], [1, false], [2, true], [2, false], [3, true]] as const
    ) {
      assertEquals(await reserve(k, limit, end), expected);
    }
    assertEquals(await client.get(k), '3');
    assertEquals(await client.call('PEXPIRETIME', k), end);
    await assertRejects(() => reserve(k, 4, end, AbortSignal.abort()));
    await assertRejects(() => reserve(k, 4, end - duration), Error, 'window mismatch');
    await assertRejects(() => reserve(k, 4, end + duration), Error, 'window mismatch');
    assertEquals(await client.get(k), '3');
    for (const invalid of ['0', '01', '-1', '1.2', '1e2', 'broken', '9007199254740992']) {
      await client.set(k, invalid, 'PXAT', end);
      await assertRejects(() => reserve(k, 100, end), Error, 'invalid counter');
      assertEquals(await client.get(k), invalid);
    }
    await client.set(k, '1', 'PXAT', end + 1000);
    await assertRejects(() => reserve(k, 100, end), Error, 'invalid counter');
    await client.set(k, String(Number.MAX_SAFE_INTEGER - 1), 'PXAT', end);
    assert(await reserve(k, Number.MAX_SAFE_INTEGER, end));
    assertEquals(await client.get(k), String(Number.MAX_SAFE_INTEGER));
    assertEquals(await reserve(k, Number.MAX_SAFE_INTEGER, end), false);
  } finally {
    await Promise.allSettled(children.map((p) => p.requests.close()));
    for (const { child } of children) assert((await child.status).success);
  }
}
try {
  await client.connect();
  if (Deno.args.includes('--child')) await worker();
  else await main();
} finally {
  client.disconnect();
}
