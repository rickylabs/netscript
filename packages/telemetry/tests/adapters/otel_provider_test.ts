import { assert, assertEquals } from '@std/assert';
import {
  createOtelDenoSpanLink,
  createOtelSdkProvider,
  createOtelSdkSpanLink,
  createTelemetryProvider,
  type SdkBinding,
  type SdkLoader,
} from '../../src/adapters/otel/mod.ts';

function createFakeSdk(): { calls: string[]; loadSdk: SdkLoader; loadCount: () => number } {
  const calls: string[] = [];
  let loads = 0;
  const binding: SdkBinding = {
    tracerProvider: {
      register: () => {
        calls.push('trace:register');
      },
      forceFlush: () => {
        calls.push('trace:forceFlush');
        return Promise.resolve();
      },
      shutdown: () => {
        calls.push('trace:shutdown');
        return Promise.resolve();
      },
    },
    meterProvider: {
      forceFlush: () => {
        calls.push('meter:forceFlush');
        return Promise.resolve();
      },
      shutdown: () => {
        calls.push('meter:shutdown');
        return Promise.resolve();
      },
    },
  };
  return {
    calls,
    loadCount: () => loads,
    loadSdk: () => {
      loads++;
      return Promise.resolve(binding);
    },
  };
}

Deno.test('createTelemetryProvider defaults to the zero-dependency Deno provider', () => {
  const provider = createTelemetryProvider();
  assertEquals(provider.descriptor.id, 'otel-deno');
  assertEquals(provider.descriptor.supportsLinkAttributes, false);
});

Deno.test('createTelemetryProvider selects the SDK provider by id', () => {
  const provider = createTelemetryProvider({ providerId: 'otel-sdk' });
  assertEquals(provider.descriptor.id, 'otel-sdk');
  assertEquals(provider.descriptor.supportsLinkAttributes, true);
});

Deno.test('SDK provider registers, flushes trace + meter, and shuts down', async () => {
  const fake = createFakeSdk();
  const provider = createOtelSdkProvider({ endpoint: 'http://localhost:4318' }, fake.loadSdk);

  try {
    await provider.register();
    assertEquals(fake.calls, ['trace:register']);

    await provider.forceFlush();
    assertEquals(fake.calls, ['trace:register', 'trace:forceFlush', 'meter:forceFlush']);
  } finally {
    await provider.shutdown();
  }

  assertEquals(fake.calls.slice(-2), ['trace:shutdown', 'meter:shutdown']);
});

Deno.test('SDK provider register is idempotent', async () => {
  const fake = createFakeSdk();
  const provider = createOtelSdkProvider({}, fake.loadSdk);

  try {
    await provider.register();
    await provider.register();
    assertEquals(fake.loadCount(), 1);
    assertEquals(fake.calls.filter((c) => c === 'trace:register').length, 1);
  } finally {
    await provider.shutdown();
  }
});

Deno.test('SDK provider forceFlush/shutdown are no-ops before register', async () => {
  const fake = createFakeSdk();
  const provider = createOtelSdkProvider({}, fake.loadSdk);

  await provider.forceFlush();
  await provider.shutdown();
  assertEquals(fake.calls, []);
});

Deno.test('SDK span links preserve attributes; Deno span links drop them', () => {
  const attributes = { 'netscript.link.reason': 'fan-in' } as const;

  const sdkLink = createOtelSdkSpanLink();
  assertEquals(sdkLink.supportsLinkAttributes, true);
  const preserved = sdkLink.createLink(
    { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 },
    attributes,
  );
  assertEquals(preserved.attributes?.['netscript.link.reason'], 'fan-in');
  assertEquals(preserved.droppedAttributesCount, undefined);

  const denoLink = createOtelDenoSpanLink();
  assertEquals(denoLink.supportsLinkAttributes, false);
  const dropped = denoLink.createLink(
    { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 },
    attributes,
  );
  assertEquals(dropped.attributes, undefined);
  assertEquals(dropped.droppedAttributesCount, 1);
  assert(dropped.context.traceId === 'a'.repeat(32));
});

Deno.test({
  name: 'SDK signal flush leaves process termination and exit code to the runtime',
  ignore: Deno.build.os === 'windows',
  async fn() {
    const child = await new Deno.Command(Deno.execPath(), {
      args: [
        'eval',
        `
        import { createOtelSdkProvider } from ${
          JSON.stringify(new URL('../../src/adapters/otel/mod.ts', import.meta.url).href)
        };
        const sdk = {
          tracerProvider: { register() {}, async forceFlush() {}, async shutdown() {} },
          meterProvider: { async forceFlush() {}, async shutdown() {} },
        };
        const provider = createOtelSdkProvider({}, async () => sdk);
        await provider.register();
        Deno.addSignalListener('SIGTERM', () => {
          setTimeout(() => { console.log('OWNER_DRAINED'); Deno.exit(7); }, 100);
        });
        setTimeout(() => Deno.kill(Deno.pid, 'SIGTERM'), 0);
        await new Promise(() => {});
      `,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(child.code, 7, new TextDecoder().decode(child.stderr));
    assert(new TextDecoder().decode(child.stdout).includes('OWNER_DRAINED'));
  },
});

Deno.test('SDK provider binds and unbinds exit hooks cleanly on Node/Bun without Deno or globalThis.addEventListener', async () => {
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  const replace = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { configurable: true, value });

  const makeFakeProcess = () => {
    const listeners = new Map<string, Set<() => void>>();
    const kills: Array<[number, string | undefined]> = [];
    const proc = {
      pid: 4242,
      versions: { bun: '1.5.0', node: '24.0.0' },
      on(event: string, listener: () => void) {
        const set = listeners.get(event) ?? new Set();
        set.add(listener);
        listeners.set(event, set);
      },
      once(event: string, listener: () => void) {
        const set = listeners.get(event) ?? new Set();
        set.add(listener);
        listeners.set(event, set);
      },
      off(event: string, listener: () => void) {
        listeners.get(event)?.delete(listener);
      },
      listenerCount(event: string) {
        return listeners.get(event)?.size ?? 0;
      },
      kill(pid: number, signal?: string) {
        kills.push([pid, signal]);
      },
    };
    return { listeners, kills, proc };
  };

  try {
    Reflect.deleteProperty(globalThis, 'Deno');
    Reflect.deleteProperty(globalThis, 'window');
    replace('navigator', { userAgent: 'Bun/1.5.0' });
    replace('addEventListener', undefined);
    replace('removeEventListener', undefined);

    // Case 1: No host SIGTERM handler — beforeExit detaches on first fire, SIGTERM re-raises after drain.
    {
      const { listeners, kills, proc } = makeFakeProcess();
      replace('process', proc);
      const fake = createFakeSdk();
      const provider = createOtelSdkProvider({}, fake.loadSdk);

      await provider.register();
      assertEquals(listeners.get('beforeExit')?.size, 1);
      assertEquals(listeners.get('SIGTERM')?.size, 1);

      for (const fn of [...(listeners.get('beforeExit') ?? [])]) fn();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assertEquals(listeners.get('beforeExit')?.size, 0);
      assertEquals(fake.calls.filter((c) => c === 'trace:forceFlush').length, 1);

      for (const fn of [...(listeners.get('SIGTERM') ?? [])]) fn();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert(fake.calls.includes('trace:shutdown'));
      assert(fake.calls.includes('meter:shutdown'));
      assertEquals(listeners.get('SIGTERM')?.size, 0);
      assertEquals(kills, [[4242, 'SIGTERM']]);
    }

    // Case 2: Host owns a SIGTERM listener — provider drains and does not re-raise SIGTERM.
    {
      const { listeners, kills, proc } = makeFakeProcess();
      const hostHandler = () => {};
      proc.on('SIGTERM', hostHandler);
      replace('process', proc);
      const fake = createFakeSdk();
      const provider = createOtelSdkProvider({}, fake.loadSdk);

      await provider.register();
      assertEquals(listeners.get('SIGTERM')?.size, 2);

      for (const fn of [...(listeners.get('SIGTERM') ?? [])]) fn();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert(fake.calls.includes('trace:shutdown'));
      assertEquals(listeners.get('SIGTERM')?.size, 1);
      assertEquals(kills, []);
    }
  } finally {
    for (
      const key of [
        'Deno',
        'process',
        'navigator',
        'window',
        'addEventListener',
        'removeEventListener',
      ] as const
    ) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
