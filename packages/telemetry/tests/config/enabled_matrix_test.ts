import { assertEquals } from '@std/assert';
import { readRuntimeEnv, readRuntimeEnvObject } from '../../src/config/runtime-env.ts';
import { extractJobTraceContext } from '../../context.ts';
import { createJobSubprocessEnv } from '../../instrumentation.ts';
import {
  clearProviderRegistration,
  getTelemetryConfig,
  isProviderRegistered,
  isTelemetryEnabled,
  markProviderRegistered,
  resetConfig,
} from '../../config.ts';

const ENABLE_VARS = [
  'OTEL_DENO',
  'NETSCRIPT_TELEMETRY_ENABLED',
  'NETSCRIPT_TELEMETRY_PROVIDER',
] as const;

function clearEnv(): void {
  for (const name of ENABLE_VARS) {
    Deno.env.delete(name);
  }
}

Deno.test('runtime configuration reads native Node and avoids browser and Deno shims', () => {
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  const replace = (key: string, value: unknown) =>
    Object.defineProperty(globalThis, key, { configurable: true, value });
  try {
    Reflect.deleteProperty(globalThis, 'Deno');
    let reads = 0;
    Object.defineProperty(globalThis, 'process', {
      configurable: true,
      get() {
        reads++;
        throw new TypeError('Deno shim unavailable');
      },
    });
    assertEquals(readRuntimeEnv('DENO_ENV'), undefined);
    assertEquals(reads, 0);
    replace('navigator', { userAgent: 'Node.js/24' });
    const node = { versions: { node: '24' }, env: { DENO_ENV: 'production' } };
    replace('process', node);
    assertEquals(readRuntimeEnv('DENO_ENV'), 'production');
    assertEquals(readRuntimeEnvObject(), { DENO_ENV: 'production' });
    replace('navigator', { userAgent: 'Bun/1.5.0' });
    replace('process', {
      versions: { bun: '1.5.0' },
      env: {
        DENO_ENV: 'production',
        TRACEPARENT: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      },
    });
    assertEquals(readRuntimeEnv('DENO_ENV'), 'production');
    assertEquals(extractJobTraceContext() !== null, true);
    assertEquals(createJobSubprocessEnv().DENO_ENV, 'production');
    replace('window', {});
    assertEquals(readRuntimeEnv('DENO_ENV'), undefined);
    assertEquals(readRuntimeEnvObject(), {});
    Reflect.deleteProperty(globalThis, 'window');
    replace('process', { ...node, versions: { node: '24', deno: '2' } });
    assertEquals(readRuntimeEnv('DENO_ENV'), undefined);
  } finally {
    for (const key of ['Deno', 'process', 'navigator', 'window'] as const) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

function reset(): void {
  clearEnv();
  clearProviderRegistration();
  resetConfig();
}

Deno.test('telemetry is disabled when no signal is present', () => {
  reset();
  try {
    assertEquals(isTelemetryEnabled(), false);
    assertEquals(getTelemetryConfig().enabled, false);
  } finally {
    reset();
  }
});

Deno.test('OTEL_DENO=true still enables telemetry', () => {
  reset();
  Deno.env.set('OTEL_DENO', 'true');
  try {
    resetConfig();
    assertEquals(isTelemetryEnabled(), true);
    assertEquals(getTelemetryConfig().enabled, true);
  } finally {
    reset();
  }
});

Deno.test('NETSCRIPT_TELEMETRY_ENABLED enables telemetry without OTEL_DENO', () => {
  reset();
  Deno.env.set('NETSCRIPT_TELEMETRY_ENABLED', 'true');
  try {
    resetConfig();
    assertEquals(Deno.env.get('OTEL_DENO'), undefined);
    assertEquals(isTelemetryEnabled(), true);
    assertEquals(getTelemetryConfig().enabled, true);
  } finally {
    reset();
  }
});

Deno.test('a registered provider enables telemetry without OTEL_DENO', () => {
  reset();
  try {
    assertEquals(isTelemetryEnabled(), false);

    markProviderRegistered();
    resetConfig();
    assertEquals(isProviderRegistered(), true);
    assertEquals(Deno.env.get('OTEL_DENO'), undefined);
    assertEquals(isTelemetryEnabled(), true);
    assertEquals(getTelemetryConfig().enabled, true);

    clearProviderRegistration();
    resetConfig();
    assertEquals(isTelemetryEnabled(), false);
  } finally {
    reset();
  }
});

Deno.test('provider selection reads NETSCRIPT_TELEMETRY_PROVIDER', () => {
  reset();
  try {
    resetConfig();
    assertEquals(getTelemetryConfig().provider, 'otel-deno');

    Deno.env.set('NETSCRIPT_TELEMETRY_PROVIDER', 'otel-sdk');
    resetConfig();
    assertEquals(getTelemetryConfig().provider, 'otel-sdk');

    Deno.env.set('NETSCRIPT_TELEMETRY_PROVIDER', 'bogus');
    resetConfig();
    assertEquals(getTelemetryConfig().provider, 'otel-deno');
  } finally {
    reset();
  }
});
