import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { z } from 'zod';
import {
  FRONTEND_POINTER_INVALID,
  parsePluginManifest,
  PLUGIN_MANIFEST_SCHEMA_VERSION,
  validateFrontendPointerAtGenerateTime,
} from '../../src/protocol/mod.ts';

const shippedManifestPaths = [
  '../../../../plugins/ai/scaffold.plugin.json',
  '../../../../plugins/auth/scaffold.plugin.json',
  '../../../../plugins/sagas/scaffold.plugin.json',
  '../../../../plugins/streams/scaffold.plugin.json',
  '../../../../plugins/triggers/scaffold.plugin.json',
  '../../../../plugins/workers/scaffold.plugin.json',
];

/** Top-level keys of the installer manifest as released in 0.0.10, before the `frontend` block. */
const RELEASED_TOP_LEVEL_KEYS = [
  'name',
  'version',
  'displayName',
  'description',
  'peerDependencies',
  'capabilities',
  'scaffolder',
  'postScripts',
  'provider',
  'officialSource',
  'linking',
  'databaseRequirement',
] as const;

function releasedTopLevelShape(): Record<string, z.ZodType> {
  return {
    schemaVersion: z.literal(1),
    ...Object.fromEntries(RELEASED_TOP_LEVEL_KEYS.map((key) => [key, z.unknown().optional()])),
  };
}

/**
 * Top-level behavior of the 0.0.10 installer schema, which ended in `.strict()`.
 *
 * Inner blocks are `unknown` because only the top-level unknown-key policy is under test.
 */
const releasedStrictParser = z.object(releasedTopLevelShape()).strict();

/** A host that ships the forward-compatible schema but predates the `frontend` block. */
const olderForwardCompatibleParser = z.object(releasedTopLevelShape()).passthrough();

function baseManifest(): Record<string, unknown> {
  return {
    schemaVersion: PLUGIN_MANIFEST_SCHEMA_VERSION,
    name: '@acme/plugin-crons',
    version: '1.0.0',
    displayName: 'Crons',
    description: 'Fixture plugin used by manifest forward-compatibility tests.',
    peerDependencies: { '@netscript/plugin': '0.0.10' },
    capabilities: {
      hasDatabaseMigrations: false,
      hasRoutes: true,
      hasBackgroundWorkers: false,
    },
    scaffolder: {
      export: './scaffold',
      requiredPermissions: { net: [], read: ['<workspaceRoot>'], write: ['<workspaceRoot>'] },
    },
  };
}

function withFrontendBlock(): Record<string, unknown> {
  return { ...baseManifest(), frontend: { export: './frontend', framework: 'fresh' } };
}

Deno.test('manifest schemaVersion stays 1 for additive top-level blocks', () => {
  assertEquals(PLUGIN_MANIFEST_SCHEMA_VERSION, 1);
  const result = parsePluginManifest({ ...withFrontendBlock(), schemaVersion: 2 });
  assertEquals(result.ok, false);
});

Deno.test('shipped plugin manifests round-trip unchanged through the forward-compatible schema', async () => {
  for (const path of shippedManifestPaths) {
    const raw: unknown = JSON.parse(await Deno.readTextFile(new URL(path, import.meta.url)));
    const first = parsePluginManifest(raw);
    assert(first.ok, `${path} must stay valid`);
    const second = parsePluginManifest(JSON.parse(JSON.stringify(first.manifest)));
    assert(second.ok, `${path} must stay valid after a round trip`);
    assertEquals(second.manifest, first.manifest, `${path} changed during a round trip`);
    for (const key of Object.keys(raw as Record<string, unknown>)) {
      assert(key in first.manifest, `${path} lost top-level key "${key}"`);
    }
  }
});

Deno.test('regression guard: the released .strict() schema rejects an unknown top-level block', () => {
  const result = releasedStrictParser.safeParse(withFrontendBlock());
  assertEquals(result.success, false);
  if (result.success) return;
  const issue = result.error.issues[0];
  assertEquals(issue?.code, 'unrecognized_keys');
  assertEquals(issue && 'keys' in issue ? issue.keys : [], ['frontend']);
});

Deno.test('an unknown top-level block survives parsing instead of rejecting the manifest', () => {
  const devtools = { export: './devtools', framework: 'fresh' };
  const futureBlock = { nested: { anything: [1, 2, 3] } };
  const result = parsePluginManifest({ ...withFrontendBlock(), devtools, futureBlock });

  assert(result.ok, 'unknown top-level blocks must not reject the manifest');
  assertEquals(result.manifest.frontend, { export: './frontend', framework: 'fresh' });
  assertEquals(Reflect.get(result.manifest, 'devtools'), devtools);
  assertEquals(Reflect.get(result.manifest, 'futureBlock'), futureBlock);
});

Deno.test('an older forward-compatible parser ignores a newer frontend block', () => {
  const manifest = withFrontendBlock();
  const result = olderForwardCompatibleParser.safeParse(manifest);
  assertEquals(result.success, true);

  const live = parsePluginManifest(manifest);
  assert(live.ok);
  assertEquals(live.manifest.scaffolder.export, './scaffold');
});

Deno.test('a malformed frontend block is a generate-time error, not a manifest parse failure', () => {
  const manifest = {
    ...baseManifest(),
    frontend: { export: '../escape', framework: 'react', family: 'app' },
  };
  const parsed = parsePluginManifest(manifest);
  assert(parsed.ok, 'a malformed pointer must not take the whole manifest down');

  const pointer = validateFrontendPointerAtGenerateTime(parsed.manifest, parsed.manifest.name);
  assertEquals(pointer.ok, false);
  if (pointer.ok) return;
  assertEquals(pointer.error.code, FRONTEND_POINTER_INVALID);
  assertEquals(pointer.error.pluginName, '@acme/plugin-crons');
  assertStringIncludes(pointer.error.message, '@acme/plugin-crons');
  const paths = pointer.error.issues.map((issue) => issue.path).sort();
  assertEquals(paths, ['frontend', 'frontend.export', 'frontend.framework']);
});

Deno.test('a manifest without a frontend block reports no pointer', () => {
  const parsed = parsePluginManifest(baseManifest());
  assert(parsed.ok);
  assertEquals(validateFrontendPointerAtGenerateTime(parsed.manifest, parsed.manifest.name), {
    ok: true,
    pointer: null,
  });
});

const innerStrictnessCases: readonly {
  readonly name: string;
  readonly patch: (manifest: Record<string, unknown>) => Record<string, unknown>;
  readonly path: string;
}[] = [
  {
    name: 'capabilities',
    path: 'capabilities',
    patch: (manifest) => ({
      ...manifest,
      capabilities: { ...(manifest.capabilities as object), hasFrontend: true },
    }),
  },
  {
    name: 'scaffolder',
    path: 'scaffolder',
    patch: (manifest) => ({
      ...manifest,
      scaffolder: { ...(manifest.scaffolder as object), entry: './x' },
    }),
  },
  {
    name: 'scaffolder.requiredPermissions',
    path: 'scaffolder.requiredPermissions',
    patch: (manifest) => ({
      ...manifest,
      scaffolder: {
        export: './scaffold',
        requiredPermissions: { net: [], read: [], write: [], run: ['git'] },
      },
    }),
  },
  {
    name: 'postScripts entries',
    path: 'postScripts.0',
    patch: (manifest) => ({ ...manifest, postScripts: [{ export: './post', shell: true }] }),
  },
  {
    name: 'linking',
    path: 'linking',
    patch: (manifest) => ({
      ...manifest,
      linking: {
        canonicalName: 'crons',
        resourceConfigKey: 'crons',
        consumers: {},
        aliases: ['cron'],
      },
    }),
  },
  {
    name: 'linking.consumers',
    path: 'linking.consumers',
    patch: (manifest) => ({
      ...manifest,
      linking: { canonicalName: 'crons', resourceConfigKey: 'crons', consumers: { jobs: [] } },
    }),
  },
  {
    name: 'officialSource',
    path: 'officialSource',
    patch: (manifest) => ({
      ...manifest,
      officialSource: { canonicalName: 'crons', mirror: true },
    }),
  },
  {
    name: 'databaseRequirement',
    path: 'databaseRequirement',
    patch: (manifest) => ({
      ...manifest,
      databaseRequirement: {
        environmentVariable: 'CRONS_DB',
        defaultValue: 'kv',
        appsettingsPaths: [],
        values: { kv: false },
        fallback: 'kv',
      },
    }),
  },
];

for (const testCase of innerStrictnessCases) {
  Deno.test(`inner block ${testCase.name} still rejects unknown keys`, () => {
    const result = parsePluginManifest(testCase.patch(withFrontendBlock()));
    assertEquals(result.ok, false, `${testCase.name} must stay strict`);
    if (result.ok) return;
    assert(
      result.error.issues.some((issue) => issue.path === testCase.path),
      `expected an issue at ${testCase.path}, got ${JSON.stringify(result.error.issues)}`,
    );
  });
}

Deno.test('a known top-level field keeps its type checks under the forward-compatible schema', () => {
  const result = parsePluginManifest({ ...withFrontendBlock(), displayName: 42 });
  assertEquals(result.ok, false);
  if (result.ok) return;
  assertEquals(result.error.issues.some((issue) => issue.path === 'displayName'), true);
});
