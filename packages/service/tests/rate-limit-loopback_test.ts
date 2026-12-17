import { assertEquals } from '@std/assert';
import { DenoKvAdapter } from '@netscript/kv';
import { createService } from '../mod.ts';
import { createKvRateLimitStore } from '../src/rate-limit/mod.ts';

Deno.test('loopback HTTP quota is exact for concurrent independent requests', async () => {
  for (const kind of ['fixed-window', 'gcra'] as const) {
    for (const limit of [1_000_000, 100]) {
      await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
      const store = createKvRateLimitStore(kv, {
        prefix: ['group'],
        policy: { kind },
      });
      const service = await createService({}, { name: 'quota-check' })
        .withRateLimit({
          routes: ['/a'],
          limit,
          windowMs: 60000,
          now: () => 1000,
          key: () => 'one',
          store,
        })
        .route('get', '/a', (c) => c.text('ok'))
        .serve({ hostname: '127.0.0.1', port: 0, handleSignals: false });
      try {
        const statuses = await Promise.all(
          Array.from({ length: 256 }, async () => {
            const r = await fetch('http://127.0.0.1:' + service.addr.port + '/a');
            await r.arrayBuffer();
            return r.status;
          }),
        );
        assertEquals(statuses.filter((x) => x === 200).length, Math.min(limit, 256), kind);
        assertEquals(statuses.filter((x) => x === 429).length, Math.max(256 - limit, 0), kind);
      } finally {
        await service.stop();
      }
    }
  }
});
