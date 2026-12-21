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

Deno.test('defaultSdkLoader wires OpenTelemetry JS SDK 3.x modules and rejects removed SDK 2.x shapes', async () => {
  const temp = await Deno.makeTempDir({ prefix: 'netscript-otel-sdk3-' });
  const otelModUrl = new URL('../../src/adapters/otel/mod.ts', import.meta.url).href;
  const otelApiUrl = import.meta.resolve('@opentelemetry/api');
  try {
    await Deno.writeTextFile(
      `${temp}/state.ts`,
      'export const calls: Array<readonly [string, unknown]> = [];\n',
    );
    await Deno.writeTextFile(
      `${temp}/sdk-trace.ts`,
      `import { calls } from './state.ts';
export class BatchSpanProcessor {
  readonly options: unknown;
  constructor(options: unknown) {
    this.options = options;
    calls.push(['BatchSpanProcessor', options]);
  }
}
export class TracerProvider {
  readonly options: unknown;
  constructor(options: unknown) {
    this.options = options;
    calls.push(['TracerProvider', options]);
  }
  getTracer(name: string) {
    calls.push(['TracerProvider.getTracer', name]);
    return { startSpan() { return {}; } };
  }
  forceFlush() {
    calls.push(['TracerProvider.forceFlush', null]);
    return Promise.resolve();
  }
  shutdown() {
    calls.push(['TracerProvider.shutdown', null]);
    return Promise.resolve();
  }
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/resources.ts`,
      `import { calls } from './state.ts';
export function resourceFromAttributes(attributes: Record<string, string>) {
  calls.push(['resourceFromAttributes', attributes]);
  return { attributes };
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/exporter-trace-otlp-http.ts`,
      `import { calls } from './state.ts';
export class OTLPTraceExporter {
  readonly config: unknown;
  constructor(config: unknown) {
    this.config = config;
    calls.push(['OTLPTraceExporter', config]);
  }
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/exporter-metrics-otlp-http.ts`,
      `import { calls } from './state.ts';
export class OTLPMetricExporter {
  readonly config: unknown;
  constructor(config: unknown) {
    this.config = config;
    calls.push(['OTLPMetricExporter', config]);
  }
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/sdk-metrics.ts`,
      `import { calls } from './state.ts';
export class PeriodicExportingMetricReader {
  readonly options: unknown;
  constructor(options: unknown) {
    this.options = options;
    calls.push(['PeriodicExportingMetricReader', options]);
  }
}
export class MeterProvider {
  readonly options: unknown;
  constructor(options: unknown) {
    this.options = options;
    calls.push(['MeterProvider', options]);
  }
  getMeter(name: string) {
    calls.push(['MeterProvider.getMeter', name]);
    return {};
  }
  forceFlush() {
    calls.push(['MeterProvider.forceFlush', null]);
    return Promise.resolve();
  }
  shutdown() {
    calls.push(['MeterProvider.shutdown', null]);
    return Promise.resolve();
  }
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/core.ts`,
      `import { calls } from './state.ts';
export class W3CTraceContextPropagator { readonly kind = 'tracecontext'; }
export class W3CBaggagePropagator { readonly kind = 'baggage'; }
export class CompositePropagator {
  readonly config: unknown;
  constructor(config: unknown) {
    this.config = config;
    calls.push(['CompositePropagator', config]);
  }
  inject() {}
  extract(ctx: unknown) { return ctx; }
  fields() { return ['traceparent', 'tracestate', 'baggage']; }
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/context-async-hooks.ts`,
      `import { calls } from './state.ts';
export class AsyncLocalStorageContextManager {
  active() { return {}; }
  with(_ctx: unknown, fn: (...args: unknown[]) => unknown, thisArg?: unknown, ...args: unknown[]) {
    return fn.apply(thisArg, args);
  }
  bind(_ctx: unknown, target: unknown) { return target; }
  enable() { calls.push(['ContextManager.enable', null]); return this; }
  disable() { calls.push(['ContextManager.disable', null]); return this; }
}
`,
    );
    await Deno.writeTextFile(
      `${temp}/deno.json`,
      JSON.stringify({
        imports: {
          '@opentelemetry/api': otelApiUrl,
          '@opentelemetry/sdk-trace': './sdk-trace.ts',
          '@opentelemetry/resources': './resources.ts',
          '@opentelemetry/exporter-trace-otlp-http': './exporter-trace-otlp-http.ts',
          '@opentelemetry/exporter-metrics-otlp-http': './exporter-metrics-otlp-http.ts',
          '@opentelemetry/sdk-metrics': './sdk-metrics.ts',
          '@opentelemetry/core': './core.ts',
          '@opentelemetry/context-async-hooks': './context-async-hooks.ts',
        },
      }),
    );
    await Deno.writeTextFile(
      `${temp}/verify.ts`,
      `import { assert, assertEquals } from ${JSON.stringify(import.meta.resolve('@std/assert'))};
import { context, metrics, propagation, trace } from '@opentelemetry/api';
import { createOtelSdkProvider, defaultSdkLoader } from ${JSON.stringify(otelModUrl)};
import { calls } from './state.ts';

context.disable();
metrics.disable();
propagation.disable();
trace.disable();

const provider = createOtelSdkProvider({
  endpoint: 'http://127.0.0.1:4318/',
  serviceName: 'orders',
  serviceVersion: '1.2.3',
  resourceAttributes: { 'deployment.environment.name': 'test' },
});
await provider.register();
assertEquals(propagation.fields(), ['traceparent', 'tracestate', 'baggage']);
trace.getTracer('probe');
metrics.getMeter('probe');
await provider.forceFlush();
await provider.shutdown();
assertEquals(propagation.fields(), []);

// Re-registering after shutdown cleanly installs globals again, and repeated raw register() is idempotent.
const rawBinding = await defaultSdkLoader({ endpoint: 'http://127.0.0.1:4318' });
rawBinding.tracerProvider.register();
rawBinding.tracerProvider.register();
assertEquals(propagation.fields(), ['traceparent', 'tracestate', 'baggage']);
assertEquals(calls.filter(([name]) => name === 'ContextManager.disable').length, 1);
await rawBinding.tracerProvider.shutdown();
await rawBinding.meterProvider.shutdown();
assertEquals(propagation.fields(), []);

const byName = new Map(calls);
assertEquals(byName.get('resourceFromAttributes'), {
  'service.name': 'unknown-service',
});
assertEquals(calls.find(([name]) => name === 'resourceFromAttributes')?.[1], {
  'deployment.environment.name': 'test',
  'service.name': 'orders',
  'service.version': '1.2.3',
});
assertEquals(byName.get('OTLPTraceExporter'), { url: 'http://127.0.0.1:4318/v1/traces' });
assertEquals(byName.get('OTLPMetricExporter'), { url: 'http://127.0.0.1:4318/v1/metrics' });
const bspOptions = byName.get('BatchSpanProcessor') as { exporter?: { config?: { url?: string } } };
assertEquals(bspOptions.exporter?.config?.url, 'http://127.0.0.1:4318/v1/traces');
assert(calls.some(([name]) => name === 'TracerProvider.getTracer'));
assert(calls.some(([name]) => name === 'MeterProvider.getMeter'));
assert(calls.some(([name]) => name === 'TracerProvider.forceFlush'));
assert(calls.some(([name]) => name === 'MeterProvider.forceFlush'));
assert(calls.some(([name]) => name === 'TracerProvider.shutdown'));
assert(calls.some(([name]) => name === 'MeterProvider.shutdown'));
assertEquals(calls.filter(([name]) => name === 'ContextManager.enable').length, 2);
assertEquals(calls.filter(([name]) => name === 'ContextManager.disable').length, 2);
`,
    );

    const positive = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--config',
        `${temp}/deno.json`,
        `${temp}/verify.ts`,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(positive.code, 0, new TextDecoder().decode(positive.stderr));

    // Negative control: SDK 2.x-only shape (NodeTracerProvider without TracerProvider) is rejected.
    await Deno.writeTextFile(
      `${temp}/sdk-trace-v2.ts`,
      `export class BatchSpanProcessor {}
export class NodeTracerProvider {}
`,
    );
    await Deno.writeTextFile(
      `${temp}/deno-v2.json`,
      JSON.stringify({
        imports: {
          '@opentelemetry/api': otelApiUrl,
          '@opentelemetry/sdk-trace': './sdk-trace-v2.ts',
          '@opentelemetry/resources': './resources.ts',
          '@opentelemetry/exporter-trace-otlp-http': './exporter-trace-otlp-http.ts',
          '@opentelemetry/exporter-metrics-otlp-http': './exporter-metrics-otlp-http.ts',
          '@opentelemetry/sdk-metrics': './sdk-metrics.ts',
          '@opentelemetry/core': './core.ts',
          '@opentelemetry/context-async-hooks': './context-async-hooks.ts',
        },
      }),
    );
    await Deno.writeTextFile(
      `${temp}/verify-v2.ts`,
      `import { assertRejects } from ${JSON.stringify(import.meta.resolve('@std/assert'))};
import { defaultSdkLoader } from ${JSON.stringify(otelModUrl)};

await assertRejects(
  () => defaultSdkLoader({}),
  TypeError,
  'OpenTelemetry trace SDK module has an incompatible shape',
);
`,
    );
    const negative = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--config',
        `${temp}/deno-v2.json`,
        `${temp}/verify-v2.ts`,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(negative.code, 0, new TextDecoder().decode(negative.stderr));
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});
