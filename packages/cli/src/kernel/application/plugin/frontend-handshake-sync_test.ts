import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import {
  type FrontendHandshakeDependencies,
  FrontendHandshakeGenerationError,
  type FrontendHandshakeProbeResult,
  type FrontendProbeResolution,
  inspectFrontendHandshakes,
  prepareFrontendHandshakes,
} from './frontend-handshake-sync.ts';
import {
  FRONTEND_HANDSHAKE_CACHE_PATH,
  type FrontendHandshakeCacheRead,
  type FrontendHandshakeCacheStore,
  FrontendHandshakeCacheUnsafeError,
  type InstalledInstallerManifest,
} from './frontend-handshake.ts';

const ROOT = '/workspace/app';

class MemoryCacheStore implements FrontendHandshakeCacheStore {
  text: string | undefined;
  unsafe: string | undefined;
  writes = 0;

  read(): Promise<FrontendHandshakeCacheRead> {
    if (this.unsafe) return Promise.resolve({ status: 'unsafe', reason: this.unsafe });
    return Promise.resolve(
      this.text === undefined ? { status: 'absent' } : { status: 'present', text: this.text },
    );
  }

  write(_root: string, content: string): Promise<void> {
    if (this.unsafe) {
      return Promise.reject(
        new FrontendHandshakeCacheUnsafeError(FRONTEND_HANDSHAKE_CACHE_PATH, this.unsafe),
      );
    }
    this.writes += 1;
    this.text = content;
    return Promise.resolve();
  }

  remove(): Promise<'removed' | 'absent'> {
    const existed = this.text !== undefined;
    this.text = undefined;
    return Promise.resolve(existed ? 'removed' : 'absent');
  }
}

function manifest(
  name: string,
  frontend?: unknown,
  installation = name.split('/').pop()!,
): InstalledInstallerManifest {
  return {
    path: join(ROOT, 'plugins', installation, 'scaffold.plugin.json'),
    installation,
    value: frontend === undefined ? { name } : { name, frontend },
    installationRecord: {
      installationId: installation,
      mountId: installation,
      packageName: name,
      version: '1.0.0',
      source: `jsr:${name}@1.0.0`,
    },
  };
}

function harness(
  manifests: readonly InstalledInstallerManifest[],
  probes: Readonly<Record<string, FrontendHandshakeProbeResult>>,
  cache = new MemoryCacheStore(),
): {
  readonly cache: MemoryCacheStore;
  readonly dependencies: FrontendHandshakeDependencies;
  readonly probed: [string, FrontendProbeResolution][];
} {
  const probed: [string, FrontendProbeResolution][] = [];
  return {
    cache,
    probed,
    dependencies: {
      cache,
      readInstalledManifests: () => Promise.resolve(manifests),
      resolveModule: (_root, declared) =>
        Promise.resolve({
          specifier: `${declared.packageName}${declared.pointer.export.slice(1)}`,
        }),
      probe: (_root, target, resolution) => {
        probed.push([target.specifier, resolution]);
        return Promise.resolve(
          probes[target.specifier] ??
            { status: 'failed', message: `unexpected probe ${target.specifier}` },
        );
      },
    },
  };
}

const POINTER = { export: './frontend', framework: 'fresh' };
const APP1 = {
  status: 'derived',
  handshakes: [{ family: 'app', major: 1 }],
  rejected: [],
} as const;
const APP2 = {
  status: 'derived',
  handshakes: [{ family: 'app', major: 2 }],
  rejected: [],
} as const;

async function generate(dependencies: FrontendHandshakeDependencies, dryRun = false) {
  return await (await prepareFrontendHandshakes(ROOT, dependencies)).commit(dryRun);
}

Deno.test('prepare reads handshakes with fetch resolution and writes only on commit', async () => {
  const { cache, dependencies, probed } = harness(
    [manifest('@acme/plugin-crons', POINTER), manifest('@acme/plugin-plain')],
    { '@acme/plugin-crons/frontend': APP1 },
  );

  const prepared = await prepareFrontendHandshakes(ROOT, dependencies);
  assertEquals(prepared.plugins, ['plugin-crons']);
  assertEquals(cache.writes, 0);
  assertEquals(probed, [['@acme/plugin-crons/frontend', 'fetch']]);

  assertEquals(await prepared.commit(false), {
    path: FRONTEND_HANDSHAKE_CACHE_PATH,
    plugins: ['plugin-crons'],
    outcome: 'written',
  });
  assertEquals(JSON.parse(cache.text!), {
    schemaVersion: 1,
    plugins: {
      'plugin-crons': {
        packageName: '@acme/plugin-crons',
        export: './frontend',
        framework: 'fresh',
        handshakes: [{ family: 'app', major: 1 }],
      },
    },
  });
  assertEquals((await generate(dependencies)).outcome, 'unchanged');
  assertEquals(cache.writes, 1);
});

Deno.test('commit dry-run reports without writing', async () => {
  const { cache, dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  assertEquals((await generate(dependencies, true)).outcome, 'dry-run');
  assertEquals(cache.text, undefined);
});

Deno.test('commit writes nothing when no plugin declares a frontend pointer', async () => {
  const { cache, dependencies, probed } = harness([manifest('@acme/plugin-plain')], {});
  assertEquals((await generate(dependencies)).outcome, 'absent');
  assertEquals(probed, []);
  assertEquals(cache.text, undefined);
});

Deno.test('commit removes a stale cache once the last frontend pointer is gone', async () => {
  const { cache, dependencies } = harness([manifest('@acme/plugin-plain')], {});
  cache.text = '{"schemaVersion":1,"plugins":{}}\n';
  assertEquals((await generate(dependencies)).outcome, 'removed');
  assertEquals(cache.text, undefined);
});

Deno.test('commit refuses an unsafe cache path', async () => {
  const cache = new MemoryCacheStore();
  cache.unsafe = '.netscript passes through a filesystem link';
  const { dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  }, cache);
  const prepared = await prepareFrontendHandshakes(ROOT, dependencies);
  const error = await assertRejects(
    () => prepared.commit(false),
    FrontendHandshakeCacheUnsafeError,
  );
  assertStringIncludes(error.message, 'filesystem link');
});

Deno.test('prepare fails on a malformed pointer, naming the plugin, and writes nothing', async () => {
  const { cache, dependencies, probed } = harness(
    [
      manifest('@acme/plugin-crons', POINTER),
      manifest('@acme/plugin-bad', { export: '../escape', framework: 'fresh', family: 'app' }),
    ],
    { '@acme/plugin-crons/frontend': APP1 },
  );
  cache.text = 'previous';
  const error = await assertRejects(
    () => prepareFrontendHandshakes(ROOT, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertEquals(error.failures.length, 1);
  assertStringIncludes(error.message, '@acme/plugin-bad');
  assertStringIncludes(error.message, 'frontend.export');
  assertStringIncludes(error.message, 'Unknown frontend pointer key(s): family');
  assertEquals(probed, [['@acme/plugin-crons/frontend', 'fetch']]);
  assertEquals(cache.text, 'previous');
});

Deno.test('prepare names the manifest path and installation of an unparsable manifest', async () => {
  const { dependencies } = harness([{
    path: join(ROOT, 'plugins', 'broken', 'scaffold.plugin.json'),
    installation: 'broken',
    parseError: "Expected property name or '}' in JSON at position 2",
  }], {});
  const error = await assertRejects(
    () => prepareFrontendHandshakes(ROOT, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertStringIncludes(error.message, join(ROOT, 'plugins', 'broken', 'scaffold.plugin.json'));
  assertStringIncludes(error.message, 'installation "broken"');
  assertStringIncludes(error.message, 'not valid JSON');
});

Deno.test('prepare fails when a frontend module handshake cannot be read', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': {
      status: 'failed',
      message: 'The frontend module has no default export.',
    },
  });
  const error = await assertRejects(
    () => prepareFrontendHandshakes(ROOT, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertStringIncludes(error.message, '@acme/plugin-crons');
  assertStringIncludes(error.message, 'no default export');
});

Deno.test('prepare reports a module that cannot be resolved', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {});
  const error = await assertRejects(
    () =>
      prepareFrontendHandshakes(ROOT, {
        ...dependencies,
        resolveModule: () => Promise.resolve({ error: 'no installed export ./frontend' }),
      }),
    FrontendHandshakeGenerationError,
  );
  assertStringIncludes(error.message, 'no installed export ./frontend');
});

Deno.test('an advisory envelope is excluded with attribution and the app handshake is kept', async () => {
  const { cache, dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': {
      status: 'derived',
      handshakes: [{ family: 'app', major: 1 }],
      rejected: [{ index: 1, family: 'devtools', message: 'bad major' }],
    },
  });
  const prepared = await prepareFrontendHandshakes(ROOT, dependencies);
  assertEquals(prepared.excluded, [{
    installationId: 'plugin-crons',
    packageName: '@acme/plugin-crons',
    message: 'devtools envelope 1: bad major',
  }]);
  await prepared.commit(false);
  assertEquals(JSON.parse(cache.text!).plugins['plugin-crons'].handshakes, [
    { family: 'app', major: 1 },
  ]);
});

Deno.test('a blocking-family envelope fails generation with attribution', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': {
      status: 'derived',
      handshakes: [{ family: 'devtools', major: 1 }],
      rejected: [{ index: 0, family: 'app', message: 'bad major' }],
    },
  });
  const error = await assertRejects(
    () => prepareFrontendHandshakes(ROOT, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertStringIncludes(error.message, '@acme/plugin-crons');
  assertStringIncludes(error.message, 'app envelope 0: bad major');
});

Deno.test('two installations of one package give two cache entries keyed by installation id', async () => {
  const { cache, dependencies } = harness(
    [
      manifest('@acme/plugin-crons', POINTER, 'crons-a'),
      manifest('@acme/plugin-crons', { export: './ui', framework: 'fresh' }, 'crons-b'),
    ],
    { '@acme/plugin-crons/frontend': APP1, '@acme/plugin-crons/ui': APP2 },
  );
  const prepared = await prepareFrontendHandshakes(ROOT, dependencies);
  assertEquals(prepared.plugins, ['crons-a', 'crons-b']);
  await prepared.commit(false);
  const plugins = JSON.parse(cache.text!).plugins;
  assertEquals(plugins['crons-a'], {
    packageName: '@acme/plugin-crons',
    export: './frontend',
    framework: 'fresh',
    handshakes: [{ family: 'app', major: 1 }],
  });
  assertEquals(plugins['crons-b'].export, './ui');
  assertEquals(plugins['crons-b'].handshakes, [{ family: 'app', major: 2 }]);
  assertEquals(
    (await inspectFrontendHandshakes(ROOT, dependencies)).map((finding) => [
      finding.kind,
      'installationId' in finding ? finding.installationId : '',
    ]),
    [['current', 'crons-a'], ['current', 'crons-b']],
  );
});

Deno.test('prepare rejects a pointer without an installation record, asking for a reinstall', async () => {
  const { dependencies, probed } = harness([{
    path: join(ROOT, 'plugins', 'crons', 'scaffold.plugin.json'),
    installation: 'crons',
    value: { name: '@acme/plugin-crons', frontend: POINTER },
  }], {});
  const error = await assertRejects(
    () => prepareFrontendHandshakes(ROOT, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertStringIncludes(error.message, 'netscript plugin install --name crons');
  assertEquals(probed, []);
});

Deno.test('inspect reports nothing when no frontend pointer or cache exists', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-plain')], {});
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), []);
});

Deno.test('inspect probes with cached-only resolution and reports a current handshake', async () => {
  const { dependencies, probed } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  await generate(dependencies);
  probed.length = 0;
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), [{
    kind: 'current',
    installationId: 'plugin-crons',
    packageName: '@acme/plugin-crons',
    handshakes: [{ family: 'app', major: 1 }],
  }]);
  assertEquals(probed, [['@acme/plugin-crons/frontend', 'cached-only']]);
});

Deno.test('inspect never writes the cache', async () => {
  const { cache, dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  await inspectFrontendHandshakes(ROOT, dependencies);
  assertEquals(cache.writes, 0);
  assertEquals(cache.text, undefined);
});

Deno.test('inspect reports drift with both values when the module and the cache disagree', async () => {
  const generated = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  await generate(generated.dependencies);
  const upgraded: FrontendHandshakeDependencies = {
    ...generated.dependencies,
    probe: () => Promise.resolve(APP2),
  };
  assertEquals(await inspectFrontendHandshakes(ROOT, upgraded), [{
    kind: 'drift',
    installationId: 'plugin-crons',
    packageName: '@acme/plugin-crons',
    moduleExport: './frontend',
    cachedExport: './frontend',
    module: [{ family: 'app', major: 2 }],
    cached: [{ family: 'app', major: 1 }],
  }]);
});

Deno.test('inspect treats a changed pointer export as drift', async () => {
  const generated = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  await generate(generated.dependencies);
  const moved = harness([manifest('@acme/plugin-crons', { export: './ui', framework: 'fresh' })], {
    '@acme/plugin-crons/ui': APP1,
  });
  moved.cache.text = generated.cache.text;
  const findings = await inspectFrontendHandshakes(ROOT, moved.dependencies);
  assertEquals(findings.map((finding) => finding.kind), ['drift']);
});

Deno.test('inspect reports missing, orphaned, invalid, unreadable, and envelope entries', async () => {
  const { cache, dependencies } = harness(
    [
      manifest('@acme/plugin-new', POINTER),
      manifest('@acme/plugin-bad', { export: './frontend', framework: 'react' }),
      manifest('@acme/plugin-broken', POINTER),
      manifest('@acme/plugin-mixed', POINTER),
      {
        path: join(ROOT, 'plugins', 'garbled', 'scaffold.plugin.json'),
        installation: 'garbled',
        parseError: 'Unexpected end of JSON input',
      },
    ],
    {
      '@acme/plugin-new/frontend': APP1,
      '@acme/plugin-broken/frontend': { status: 'failed', message: 'Import failed: boom' },
      '@acme/plugin-mixed/frontend': {
        status: 'derived',
        handshakes: [],
        rejected: [
          { index: 0, family: 'app', message: 'bad major' },
          { index: 1, family: 'devtools', message: 'bad major' },
        ],
      },
    },
  );
  cache.text = JSON.stringify({
    schemaVersion: 1,
    plugins: {
      'plugin-gone': {
        packageName: '@acme/plugin-gone',
        export: './frontend',
        framework: 'fresh',
        handshakes: [{ family: 'app', major: 1 }],
      },
    },
  });
  const findings = await inspectFrontendHandshakes(ROOT, dependencies);
  assertEquals(
    findings.map((finding) => [
      finding.kind,
      'installationId' in finding ? finding.installationId : '',
    ]),
    [
      ['invalid-manifest', 'garbled'],
      ['invalid-pointer', 'plugin-bad'],
      ['probe-failed', 'plugin-broken'],
      ['excluded', 'plugin-mixed'],
      ['invalid-envelope', 'plugin-mixed'],
      ['not-generated', 'plugin-new'],
      ['orphaned', 'plugin-gone'],
    ],
  );
});

Deno.test('inspect reports an unreadable cache file', async () => {
  const { cache, dependencies } = harness([], {});
  cache.text = '{ not json';
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), [{
    kind: 'invalid-cache',
    path: FRONTEND_HANDSHAKE_CACHE_PATH,
  }]);
});

Deno.test('inspect reports an unsafe cache path without reading through it', async () => {
  const cache = new MemoryCacheStore();
  cache.unsafe = '.netscript/generated/frontend.handshake.json is not a regular file';
  const { dependencies } = harness([], {}, cache);
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), [{
    kind: 'unsafe-cache',
    path: FRONTEND_HANDSHAKE_CACHE_PATH,
    reason: '.netscript/generated/frontend.handshake.json is not a regular file',
  }]);
});
