import { assertEquals, assertStringIncludes, assertThrows } from 'jsr:@std/assert@^1';
import {
  assertCoherentNetScriptWebRuntimeImports,
  NETSCRIPT_WEB_RUNTIME_EXPORTS,
  netScriptWebRuntimeSpecifiers,
} from './netscript-web-runtime-closure.ts';
import { NETSCRIPT_RELEASE_VERSION } from '../../constants/jsr-specifiers.ts';

const CANARY_VERSION = '0.0.6-canary.3';

function jsr(packageName: string, version: string, subpath = ''): string {
  return `jsr:@netscript/${packageName}@${version}${subpath}`;
}

Deno.test('accepts coherent exact stable and canary closures', () => {
  for (const version of [NETSCRIPT_RELEASE_VERSION, CANARY_VERSION]) {
    assertCoherentNetScriptWebRuntimeImports({
      '@netscript/fresh': jsr('fresh', version),
      '@netscript/fresh/defer/island': jsr('fresh', version, '/defer/island'),
      '@netscript/sdk': jsr('sdk', version),
      '@netscript/sdk/query': jsr('sdk', version, '/query'),
      '@netscript/telemetry': jsr('telemetry', version),
    });
  }
});

Deno.test('rejects a split root and subpath with every involved version', () => {
  const error = assertThrows(
    () =>
      assertCoherentNetScriptWebRuntimeImports({
        '@netscript/fresh': jsr('fresh', NETSCRIPT_RELEASE_VERSION),
        '@netscript/fresh/defer/island': jsr('fresh', CANARY_VERSION, '/defer/island'),
        '@netscript/sdk': jsr('sdk', NETSCRIPT_RELEASE_VERSION),
      }),
    Error,
    'NetScript dependency closure is incoherent.',
  );
  assertStringIncludes(error.message, `@netscript/fresh@${NETSCRIPT_RELEASE_VERSION}`);
  assertStringIncludes(error.message, '@netscript/fresh@0.0.6-canary.3/defer/island');
  assertStringIncludes(
    error.message,
    `different exact versions: ${NETSCRIPT_RELEASE_VERSION}, ${CANARY_VERSION}`,
  );
});

Deno.test('fails closed on a non-exact closure member', () => {
  const error = assertThrows(
    () =>
      assertCoherentNetScriptWebRuntimeImports({
        '@netscript/fresh': jsr('fresh', `^${NETSCRIPT_RELEASE_VERSION}`),
        '@netscript/sdk': jsr('sdk', NETSCRIPT_RELEASE_VERSION),
      }),
    Error,
  );
  assertStringIncludes(
    error.message,
    `@netscript/fresh uses non-exact version "^${NETSCRIPT_RELEASE_VERSION}"`,
  );
  assertStringIncludes(error.message, 'pin this member exactly');
});

Deno.test('accepts a coherent local closure and rejects a mixed origin', () => {
  assertCoherentNetScriptWebRuntimeImports({
    '@netscript/fresh': '../../packages/fresh/mod.ts',
    '@netscript/fresh/defer/island': '../../packages/fresh/src/application/defer/island.ts',
    '@netscript/sdk': '../../packages/sdk/mod.ts',
  });
  const error = assertThrows(
    () =>
      assertCoherentNetScriptWebRuntimeImports({
        '@netscript/fresh': '../../packages/fresh/mod.ts',
        '@netscript/sdk': jsr('sdk', NETSCRIPT_RELEASE_VERSION),
      }),
    Error,
  );
  assertStringIncludes(error.message, 'mix local and JSR module identities');
});

Deno.test('closure export lists stay in parity with Fresh and SDK manifests', async () => {
  const fresh = JSON.parse(
    await Deno.readTextFile(new URL('../../../../../fresh/deno.json', import.meta.url)),
  );
  const sdk = JSON.parse(
    await Deno.readTextFile(new URL('../../../../../sdk/deno.json', import.meta.url)),
  );
  assertEquals(Object.keys(fresh.exports), [...NETSCRIPT_WEB_RUNTIME_EXPORTS['@netscript/fresh']]);
  assertEquals(Object.keys(sdk.exports), [...NETSCRIPT_WEB_RUNTIME_EXPORTS['@netscript/sdk']]);
});

Deno.test('fresh-ui is intentionally outside the cache-provider closure', () => {
  const specifiers = netScriptWebRuntimeSpecifiers();
  assertEquals(specifiers.some((specifier) => specifier.startsWith('@netscript/fresh-ui')), false);
});

Deno.test('Fresh runtime pins are checked separately from Fresh and Fresh UI', () => {
  const root = '@netscript/fresh-runtime';
  const version = NETSCRIPT_RELEASE_VERSION;
  assertEquals(netScriptWebRuntimeSpecifiers().filter((id) => id.startsWith(root)), [
    root,
    root + '/runtime',
    root + '/vite',
  ]);
  for (const suffix of ['', '/runtime', '/vite']) {
    const specifier = root + suffix;
    const fresh = { '@netscript/fresh': jsr('fresh', version) };
    assertCoherentNetScriptWebRuntimeImports({
      ...fresh,
      [specifier]: jsr('fresh-runtime', version, suffix),
      '@netscript/fresh-ui': jsr('fresh-ui', CANARY_VERSION),
    });
    for (
      const [target, reason] of [
        [jsr('fresh-runtime', CANARY_VERSION, suffix), 'different exact versions'],
        [jsr('fresh-runtime', '^' + version, suffix), 'non-exact version'],
        [jsr('fresh', version, suffix), 'expected @netscript/fresh-runtime'],
        ['../../packages/fresh-runtime/mod.ts', 'mix local and JSR'],
      ]
    ) {
      assertThrows(
        () =>
          assertCoherentNetScriptWebRuntimeImports({
            ...fresh,
            [specifier]: target,
          }),
        Error,
        reason,
      );
    }
  }
  assertThrows(
    () =>
      assertCoherentNetScriptWebRuntimeImports({
        [root]: '../../packages/fresh-runtime/mod.ts',
        [root + '/vite']: '../../other/packages/fresh-runtime/src/entrypoints/vite.ts',
      }),
    Error,
    'multiple package roots',
  );
});
