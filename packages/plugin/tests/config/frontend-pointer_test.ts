import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import {
  CONTRIBUTION_AXES,
  definePlugin,
  isContributionAxis,
  mergeContributions,
  PluginValidationError,
  validatePluginComposition,
} from '../../src/config/mod.ts';
import type { PluginManifest } from '../../src/config/mod.ts';
import {
  parsePluginManifest,
  PLUGIN_MANIFEST_SCHEMA_VERSION,
  validateFrontendPointerAtGenerateTime,
} from '../../src/protocol/mod.ts';
import { parseFrontendContributionPointer } from '../../src/protocol/frontend-pointer.ts';

const POINTER = { export: './frontend', framework: 'fresh' } as const;

Deno.test('withFrontend records a frozen pointer on the frontend contribution axis', () => {
  const plugin = definePlugin('@acme/plugin-crons', '1.0.0').withFrontend(POINTER).build();

  assertEquals(plugin.contributions.frontend, POINTER);
  assert(Object.isFrozen(plugin.contributions.frontend));
  assert(CONTRIBUTION_AXES.includes('frontend'));
  assertEquals(isContributionAxis('frontend'), true);
});

Deno.test('withFrontend accepts a dependency-context callback', () => {
  const ui = definePlugin('@acme/ui', '1.0.0').build();
  const plugin = definePlugin('@acme/plugin-crons', '1.0.0')
    .withDependencies({ ui })
    .withFrontend(({ deps }) => ({
      export: deps.ui.name === '@acme/ui' ? './frontend' : './other',
      framework: 'fresh',
    }))
    .build();

  assertEquals(plugin.contributions.frontend?.export, './frontend');
});

const rejectedPointers: readonly { readonly name: string; readonly value: unknown }[] = [
  { name: 'an extra key', value: { ...POINTER, family: 'app' } },
  { name: 'a duplicated handshake', value: { ...POINTER, major: 1 } },
  { name: 'an unsupported framework', value: { export: './frontend', framework: 'react' } },
  { name: 'a missing framework', value: { export: './frontend' } },
  { name: 'a bare export', value: { export: 'frontend', framework: 'fresh' } },
  { name: 'an absolute export', value: { export: '/etc/frontend', framework: 'fresh' } },
  { name: 'a Windows drive export', value: { export: 'C:\\frontend', framework: 'fresh' } },
  { name: 'a UNC export', value: { export: '\\\\server\\share', framework: 'fresh' } },
  { name: 'a parent escape', value: { export: '../frontend', framework: 'fresh' } },
  { name: 'an inner escape', value: { export: './a/../../frontend', framework: 'fresh' } },
  { name: 'a backslash separator', value: { export: './a\\frontend', framework: 'fresh' } },
  { name: 'a NUL byte', value: { export: './front\0end', framework: 'fresh' } },
  { name: 'an encoded dot segment', value: { export: './%2e%2e/frontend', framework: 'fresh' } },
  { name: 'an encoded slash', value: { export: './a%2Ffrontend', framework: 'fresh' } },
  { name: 'a trailing slash', value: { export: './frontend/', framework: 'fresh' } },
  { name: 'a non-object value', value: './frontend' },
];

for (const testCase of rejectedPointers) {
  Deno.test(`withFrontend rejects ${testCase.name}`, () => {
    const error = assertThrows(
      () =>
        definePlugin('@acme/plugin-crons', '1.0.0').withFrontend(
          testCase.value as typeof POINTER,
        ),
      PluginValidationError,
    );
    assertStringIncludes(error.message, '@acme/plugin-crons');
    assert(error.issues.length > 0);
    assert(error.issues.every((issue) => issue.startsWith('frontend')));
  });

  Deno.test(`generate-time validation rejects ${testCase.name}`, () => {
    const result = validateFrontendPointerAtGenerateTime(
      { frontend: testCase.value },
      '@acme/plugin-crons',
    );
    assertEquals(result.ok, false);
  });
}

Deno.test('generate-time validation names unknown pointer keys', () => {
  const result = parseFrontendContributionPointer({ ...POINTER, family: 'app' }, '@acme/x');
  assertEquals(result.ok, false);
  if (result.ok) return;
  assertEquals(result.error.issues, [{
    path: 'frontend',
    message: 'Unknown frontend pointer key(s): family.',
  }]);
});

Deno.test('a builder pointer round-trips through an installer manifest frontend block', () => {
  const plugin = definePlugin('@acme/plugin-crons', '1.0.0').withFrontend(POINTER).build();
  const installerManifest = JSON.parse(JSON.stringify({
    schemaVersion: PLUGIN_MANIFEST_SCHEMA_VERSION,
    name: plugin.name,
    version: plugin.version,
    displayName: 'Crons',
    description: 'Fixture plugin for the frontend pointer round trip.',
    peerDependencies: {},
    capabilities: { hasDatabaseMigrations: false, hasRoutes: true, hasBackgroundWorkers: false },
    scaffolder: {
      export: './scaffold',
      requiredPermissions: { net: [], read: [], write: [] },
    },
    frontend: plugin.contributions.frontend,
  }));

  const parsed = parsePluginManifest(installerManifest);
  assert(parsed.ok);
  const pointer = validateFrontendPointerAtGenerateTime(parsed.manifest, parsed.manifest.name);
  assertEquals(pointer, { ok: true, pointer: POINTER });
});

Deno.test('composition treats the frontend pointer as one value per plugin', () => {
  const result = validatePluginComposition([
    definePlugin('@acme/plugin-a', '1.0.0').withFrontend(POINTER).build(),
    definePlugin('@acme/plugin-b', '1.0.0').withFrontend(POINTER).build(),
  ]);
  assertEquals(result.ok, true);
  if (!result.ok) return;
  assertEquals('frontend' in result.composition.contributions, false);
  assertEquals(result.composition.plugins.map((plugin) => plugin.contributions.frontend), [
    POINTER,
    POINTER,
  ]);
});

Deno.test('composition reports a malformed frontend contribution', () => {
  const malformed = {
    name: '@acme/plugin-bad',
    version: '1.0.0',
    contributions: { frontend: { export: '../escape', framework: 'fresh' } },
  } as unknown as PluginManifest;
  const result = validatePluginComposition([malformed]);
  assertEquals(result.ok, false);
  if (result.ok) return;
  assertEquals(result.diagnostics.map((diagnostic) => diagnostic.code), ['invalid-contribution']);
  assertEquals(result.diagnostics[0]?.axis, 'frontend');
});

Deno.test('merging two frontend pointers is a single-valued collision naming both exports', () => {
  const error = assertThrows(
    () =>
      mergeContributions(
        { frontend: POINTER },
        { frontend: { export: './ui', framework: 'fresh' } },
      ),
    PluginValidationError,
  );
  assertStringIncludes(error.issues[0] ?? '', '"./frontend" with "./ui"');
  assertEquals(mergeContributions({ frontend: POINTER }, {}).frontend, POINTER);
});
