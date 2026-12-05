import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { MemoryFileSystemAdapter } from '../../adapters/scaffold/memory-fs.ts';
import {
  type FrontendHandshakeDependencies,
  FrontendHandshakeGenerationError,
  type FrontendHandshakeProbeResult,
  generateFrontendHandshakes,
  inspectFrontendHandshakes,
} from './frontend-handshake-sync.ts';
import {
  FRONTEND_HANDSHAKE_CACHE_PATH,
  type InstalledInstallerManifest,
} from './frontend-handshake.ts';

const ROOT = '/workspace/app';
const CACHE = join(ROOT, FRONTEND_HANDSHAKE_CACHE_PATH);

function manifest(name: string, frontend?: unknown): InstalledInstallerManifest {
  return {
    path: join(ROOT, 'plugins', name.split('/').pop()!, 'scaffold.plugin.json'),
    value: frontend === undefined ? { name } : { name, frontend },
  };
}

function harness(
  manifests: readonly InstalledInstallerManifest[],
  probes: Readonly<Record<string, FrontendHandshakeProbeResult>>,
): {
  readonly fs: MemoryFileSystemAdapter;
  readonly dependencies: FrontendHandshakeDependencies;
  readonly probed: string[];
} {
  const fs = new MemoryFileSystemAdapter();
  const probed: string[] = [];
  return {
    fs,
    probed,
    dependencies: {
      fs,
      readInstalledManifests: () => Promise.resolve(manifests),
      probe: (_root, specifier) => {
        probed.push(specifier);
        return Promise.resolve(
          probes[specifier] ?? { status: 'failed', message: `unexpected probe ${specifier}` },
        );
      },
    },
  };
}

const POINTER = { export: './frontend', framework: 'fresh' };
const APP1 = { status: 'derived', handshakes: [{ family: 'app', major: 1 }] } as const;
const APP2 = { status: 'derived', handshakes: [{ family: 'app', major: 2 }] } as const;

Deno.test('generate records the handshake derived from each frontend module', async () => {
  const { fs, dependencies, probed } = harness(
    [manifest('@acme/plugin-crons', POINTER), manifest('@acme/plugin-plain')],
    { '@acme/plugin-crons/frontend': APP1 },
  );

  const result = await generateFrontendHandshakes(
    { projectRoot: ROOT, dryRun: false },
    dependencies,
  );

  assertEquals(result, {
    path: FRONTEND_HANDSHAKE_CACHE_PATH,
    plugins: ['@acme/plugin-crons'],
    outcome: 'written',
  });
  assertEquals(probed, ['@acme/plugin-crons/frontend']);
  assertEquals(JSON.parse(await fs.readFile(CACHE)), {
    schemaVersion: 1,
    plugins: {
      '@acme/plugin-crons': {
        export: './frontend',
        framework: 'fresh',
        handshakes: [{ family: 'app', major: 1 }],
      },
    },
  });

  const again = await generateFrontendHandshakes(
    { projectRoot: ROOT, dryRun: false },
    dependencies,
  );
  assertEquals(again.outcome, 'unchanged');
});

Deno.test('generate dry-run reports without writing', async () => {
  const { fs, dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  const result = await generateFrontendHandshakes(
    { projectRoot: ROOT, dryRun: true },
    dependencies,
  );
  assertEquals(result.outcome, 'dry-run');
  assertEquals(await fs.exists(CACHE), false);
});

Deno.test('generate writes nothing when no plugin declares a frontend pointer', async () => {
  const { fs, dependencies, probed } = harness([manifest('@acme/plugin-plain')], {});
  const result = await generateFrontendHandshakes(
    { projectRoot: ROOT, dryRun: false },
    dependencies,
  );
  assertEquals(result.outcome, 'absent');
  assertEquals(probed, []);
  assertEquals(await fs.exists(CACHE), false);
});

Deno.test('generate removes a stale cache once the last frontend pointer is gone', async () => {
  const { fs, dependencies } = harness([manifest('@acme/plugin-plain')], {});
  await fs.writeFile(CACHE, '{"schemaVersion":1,"plugins":{}}\n');
  const result = await generateFrontendHandshakes(
    { projectRoot: ROOT, dryRun: false },
    dependencies,
  );
  assertEquals(result.outcome, 'removed');
  assertEquals(await fs.exists(CACHE), false);
});

Deno.test('generate fails on a malformed pointer, naming the plugin, before probing', async () => {
  const { fs, dependencies, probed } = harness(
    [
      manifest('@acme/plugin-crons', POINTER),
      manifest('@acme/plugin-bad', { export: '../escape', framework: 'fresh', family: 'app' }),
    ],
    { '@acme/plugin-crons/frontend': APP1 },
  );
  const error = await assertRejects(
    () => generateFrontendHandshakes({ projectRoot: ROOT, dryRun: false }, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertEquals(error.failures.length, 1);
  assertStringIncludes(error.message, '@acme/plugin-bad');
  assertStringIncludes(error.message, 'frontend.export');
  assertStringIncludes(error.message, 'Unknown frontend pointer key(s): family');
  assertEquals(probed, ['@acme/plugin-crons/frontend']);
  assertEquals(await fs.exists(CACHE), false);
});

Deno.test('generate fails when a frontend module handshake cannot be read', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': {
      status: 'failed',
      message: 'The frontend module has no default export.',
    },
  });
  const error = await assertRejects(
    () => generateFrontendHandshakes({ projectRoot: ROOT, dryRun: false }, dependencies),
    FrontendHandshakeGenerationError,
  );
  assertStringIncludes(error.message, '@acme/plugin-crons/frontend');
  assertStringIncludes(error.message, 'no default export');
});

Deno.test('inspect reports nothing when no frontend pointer or cache exists', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-plain')], {});
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), []);
});

Deno.test('inspect reports a current handshake after generation', async () => {
  const { dependencies } = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  await generateFrontendHandshakes({ projectRoot: ROOT, dryRun: false }, dependencies);
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), [{
    kind: 'current',
    pluginName: '@acme/plugin-crons',
    handshakes: [{ family: 'app', major: 1 }],
  }]);
});

Deno.test('inspect reports drift with both values when the module and the cache disagree', async () => {
  const generated = harness([manifest('@acme/plugin-crons', POINTER)], {
    '@acme/plugin-crons/frontend': APP1,
  });
  await generateFrontendHandshakes({ projectRoot: ROOT, dryRun: false }, generated.dependencies);
  const upgraded: FrontendHandshakeDependencies = {
    ...generated.dependencies,
    probe: () => Promise.resolve(APP2),
  };
  assertEquals(await inspectFrontendHandshakes(ROOT, upgraded), [{
    kind: 'drift',
    pluginName: '@acme/plugin-crons',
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
  await generateFrontendHandshakes({ projectRoot: ROOT, dryRun: false }, generated.dependencies);
  const moved = harness([manifest('@acme/plugin-crons', { export: './ui', framework: 'fresh' })], {
    '@acme/plugin-crons/ui': APP1,
  });
  await moved.fs.writeFile(CACHE, await generated.fs.readFile(CACHE));
  const findings = await inspectFrontendHandshakes(ROOT, moved.dependencies);
  assertEquals(findings.map((finding) => finding.kind), ['drift']);
});

Deno.test('inspect reports missing, orphaned, invalid, and unreadable entries', async () => {
  const { fs, dependencies } = harness(
    [
      manifest('@acme/plugin-new', POINTER),
      manifest('@acme/plugin-bad', { export: './frontend', framework: 'react' }),
      manifest('@acme/plugin-broken', POINTER),
    ],
    {
      '@acme/plugin-new/frontend': APP1,
      '@acme/plugin-broken/frontend': { status: 'failed', message: 'Import failed: boom' },
    },
  );
  await fs.writeFile(
    CACHE,
    JSON.stringify({
      schemaVersion: 1,
      plugins: {
        '@acme/plugin-gone': {
          export: './frontend',
          framework: 'fresh',
          handshakes: [{ family: 'app', major: 1 }],
        },
      },
    }),
  );
  const findings = await inspectFrontendHandshakes(ROOT, dependencies);
  assertEquals(
    findings.map((finding) => [finding.kind, 'pluginName' in finding ? finding.pluginName : '']),
    [
      ['invalid-pointer', '@acme/plugin-bad'],
      ['probe-failed', '@acme/plugin-broken'],
      ['not-generated', '@acme/plugin-new'],
      ['orphaned', '@acme/plugin-gone'],
    ],
  );
});

Deno.test('inspect reports an unreadable cache file', async () => {
  const { fs, dependencies } = harness([], {});
  await fs.writeFile(CACHE, '{ not json');
  assertEquals(await inspectFrontendHandshakes(ROOT, dependencies), [{
    kind: 'invalid-cache',
    path: FRONTEND_HANDSHAKE_CACHE_PATH,
  }]);
});
