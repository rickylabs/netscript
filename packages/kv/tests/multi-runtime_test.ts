import { assertEquals, assertRejects } from '@std/assert';
import { autoDetectProvider, getRedisConnectionFromEnv } from '../application/auto-detect.ts';
import { getKv, KvConnectionError, resetKv } from '../mod.ts';

function withSimulatedRuntime<T>(
  userAgent: string,
  versions: Record<string, string | undefined>,
  env: Record<string, string | undefined>,
  fn: () => Promise<T> | T,
): Promise<T> {
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  const replace = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { configurable: true, value });

  return (async () => {
    try {
      Reflect.deleteProperty(globalThis, 'Deno');
      Reflect.deleteProperty(globalThis, 'window');
      replace('navigator', { userAgent });
      replace('process', { versions, env });
      return await fn();
    } finally {
      for (const key of ['Deno', 'process', 'navigator', 'window'] as const) {
        if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  })();
}

Deno.test('@netscript/kv auto-detects Redis/Garnet from process.env under Bun and Node without Deno', async () => {
  for (
    const host of [
      { userAgent: 'Bun/1.5.0', versions: { bun: '1.5.0' } },
      { userAgent: 'Node.js/24', versions: { node: '24.24.0' } },
    ]
  ) {
    await withSimulatedRuntime(
      host.userAgent,
      host.versions,
      {
        ConnectionStrings__garnet: 'garnet.internal:6379,password=secret,ssl=true',
      },
      () => {
        assertEquals(
          getRedisConnectionFromEnv(),
          'rediss://:secret@garnet.internal:6379',
        );
        assertEquals(autoDetectProvider(), {
          provider: 'redis',
          url: 'rediss://:secret@garnet.internal:6379',
        });
      },
    );
  }
});

Deno.test('@netscript/kv fails closed with KvConnectionError when Deno KV is unavailable on Node/Bun', async () => {
  await resetKv();
  try {
    await withSimulatedRuntime('Bun/1.5.0', { bun: '1.5.0' }, {}, async () => {
      await assertRejects(
        () => getKv(),
        KvConnectionError,
        'Deno KV is not available in this runtime',
      );
    });
  } finally {
    await resetKv();
  }
});
