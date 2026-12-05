import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { defineConfig } from '@netscript/config';
import type { DiagnosticEvidencePort } from '@netscript/mcp';

import { MemoryFileSystemAdapter } from '../../../../../kernel/adapters/scaffold/memory-fs.ts';
import { RemoteError } from '../../../../../kernel/domain/errors/cli-exit-error.ts';
import type { ProcessPort } from '../../../../../kernel/ports/process-port.ts';
import { readInstalledInstallerManifests } from '../../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import type {
  FrontendHandshakeCacheRead,
  FrontendHandshakeCacheStore,
} from '../../../../../kernel/application/plugin/frontend-handshake.ts';
import {
  type FrontendHandshakeDependencies,
  type FrontendHandshakeProbeResult,
  inspectFrontendHandshakes,
  prepareFrontendHandshakes,
} from '../../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { createDoctorPluginCommand } from '../doctor-plugin-command.ts';
import { doctorPlugin } from '../doctor-plugin-use-case.ts';
import { frontendHandshakeCheck } from './frontend-handshake-drift.ts';

const NOOP_EVIDENCE: DiagnosticEvidencePort = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.resolve(),
  appendDrift: () => Promise.resolve(),
};

const HEALTHY_MODULE_PROCESS: ProcessPort = {
  exec: () =>
    Promise.resolve({
      code: 0,
      stdout:
        'NETSCRIPT_PLUGIN_MANIFEST_PROBE={"schemaVersion":1,"status":"resolved","resolvedSpecifier":"file:///workspace/plugin.ts","manifest":{"name":"@example/plugin","version":"1.0.0"}}\n',
      stderr: '',
    }),
};

const ROOT = '/workspace/frontend-app';
const APP1: FrontendHandshakeProbeResult = {
  status: 'derived',
  handshakes: [{ family: 'app', major: 1 }],
  rejected: [],
};

class MemoryCacheStore implements FrontendHandshakeCacheStore {
  text: string | undefined;
  writes = 0;

  read(): Promise<FrontendHandshakeCacheRead> {
    return Promise.resolve(
      this.text === undefined ? { status: 'absent' } : { status: 'present', text: this.text },
    );
  }

  write(_root: string, content: string): Promise<void> {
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

interface Fixture {
  readonly fs: MemoryFileSystemAdapter;
  readonly cache: MemoryCacheStore;
  readonly dependencies: FrontendHandshakeDependencies;
  setProbe(result: FrontendHandshakeProbeResult): void;
}

async function fixture(manifests: Readonly<Record<string, string>>): Promise<Fixture> {
  const fs = new MemoryFileSystemAdapter();
  for (const [installation, text] of Object.entries(manifests)) {
    await fs.writeFile(join(ROOT, 'plugins', installation, 'scaffold.plugin.json'), text);
  }
  const cache = new MemoryCacheStore();
  let probeResult = APP1;
  return {
    fs,
    cache,
    setProbe: (result) => {
      probeResult = result;
    },
    dependencies: {
      cache,
      readInstalledManifests: (projectRoot) => readInstalledInstallerManifests(projectRoot, fs),
      resolveModule: (_root, declared) => Promise.resolve({ specifier: declared.moduleSpecifier }),
      probe: () => Promise.resolve(probeResult),
    },
  };
}

const CRONS_MANIFEST = JSON.stringify({
  schemaVersion: 1,
  name: '@acme/plugin-crons',
  frontend: { export: './frontend', framework: 'fresh' },
  netscriptInstall: { managedFilesBefore: {} },
});

function runDoctor(
  context: Fixture,
): { readonly output: string[]; readonly run: () => Promise<void> } {
  const output: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve(ROOT),
    doctor: (input) =>
      doctorPlugin(input, {
        fs: context.fs,
        process: HEALTHY_MODULE_PROCESS,
        loadConfig: () =>
          Promise.resolve(defineConfig({
            name: 'frontend-handshake-fixture',
            databases: { config: [] },
            plugins: [],
          })),
        inspectFrontendHandshakes: (projectRoot) =>
          inspectFrontendHandshakes(projectRoot, context.dependencies),
      }),
    diagnosticEvidence: () => NOOP_EVIDENCE,
    print: (line) => output.push(line),
  });
  return {
    output,
    run: async () => {
      await command.parse(['--project-root', ROOT]);
    },
  };
}

async function generated(): Promise<Fixture> {
  const context = await fixture({ crons: CRONS_MANIFEST });
  await (await prepareFrontendHandshakes(ROOT, context.dependencies)).commit(false);
  return context;
}

Deno.test('plugin doctor prints frontend handshake drift when the module and the cache disagree', async () => {
  const context = await generated();
  context.setProbe({ status: 'derived', handshakes: [{ family: 'app', major: 2 }], rejected: [] });
  const doctor = runDoctor(context);
  await assertRejects(doctor.run, RemoteError);
  const text = doctor.output.join('\n');
  assertStringIncludes(text, 'frontend\terror\tFrontend handshake matches generated cache');
  assertStringIncludes(
    text,
    '@acme/plugin-crons: handshake drift: module declares app@2 (export ./frontend); ' +
      'generated cache records app@1 (export ./frontend). Run: netscript generate plugins',
  );
});

Deno.test('plugin doctor reports a matching frontend handshake as healthy and writes nothing', async () => {
  const context = await generated();
  const before = context.cache.text;
  const doctor = runDoctor(context);
  await doctor.run();
  assertStringIncludes(
    doctor.output.join('\n'),
    'frontend\thealthy\tFrontend handshake matches generated cache\t' +
      '@acme/plugin-crons: module and generated cache agree on app@1.',
  );
  assertEquals(context.cache.writes, 1);
  assertEquals(context.cache.text, before);
});

Deno.test('plugin doctor stays read-only before the first generation', async () => {
  const context = await fixture({ crons: CRONS_MANIFEST });
  const doctor = runDoctor(context);
  await doctor.run();
  assertStringIncludes(doctor.output.join('\n'), 'the generated cache has no entry');
  assertEquals(context.cache.writes, 0);
  assertEquals(context.cache.text, undefined);
});

Deno.test('plugin doctor names the path and installation of an unparsable manifest', async () => {
  const context = await fixture({ crons: CRONS_MANIFEST, broken: '{ "name": ' });
  const doctor = runDoctor(context);
  await assertRejects(doctor.run, RemoteError);
  const text = doctor.output.join('\n');
  assertStringIncludes(text, join(ROOT, 'plugins', 'broken', 'scaffold.plugin.json'));
  assertStringIncludes(text, 'installation "broken"');
  assertStringIncludes(text, 'is not valid JSON');
  assertEquals(text.includes('SyntaxError'), false);
});

Deno.test('plugin doctor keeps the app handshake and warns about an excluded devtools envelope', async () => {
  const context = await generated();
  context.setProbe({
    status: 'derived',
    handshakes: [{ family: 'app', major: 1 }],
    rejected: [{ index: 1, family: 'devtools', message: 'bad major' }],
  });
  const doctor = runDoctor(context);
  await doctor.run();
  const text = doctor.output.join('\n');
  assertStringIncludes(text, '@acme/plugin-crons: module and generated cache agree on app@1.');
  assertStringIncludes(
    text,
    'frontend\twarning\tFrontend handshake matches generated cache\t' +
      '@acme/plugin-crons: an advisory envelope is excluded from the cache: ' +
      'devtools envelope 1: bad major',
  );
});

Deno.test('plugin doctor adds no frontend report when no plugin declares a frontend pointer', async () => {
  const context = await fixture({
    plain: JSON.stringify({ schemaVersion: 1, name: '@acme/plugin-plain' }),
  });
  let probed = false;
  const reports = await doctorPlugin({ projectRoot: ROOT }, {
    fs: context.fs,
    process: HEALTHY_MODULE_PROCESS,
    loadConfig: () =>
      Promise.resolve(defineConfig({ name: 'plain', databases: { config: [] }, plugins: [] })),
    inspectFrontendHandshakes: (projectRoot) =>
      inspectFrontendHandshakes(projectRoot, {
        ...context.dependencies,
        probe: () => {
          probed = true;
          return Promise.resolve({ status: 'failed', message: 'must not probe' });
        },
      }),
  });
  assertEquals(reports.some((report) => report.pluginName === 'frontend'), false);
  assertEquals(probed, false);
});

Deno.test('frontend handshake checks give each finding a distinct, attributable id', () => {
  const checks = [
    frontendHandshakeCheck({
      kind: 'unsafe-cache',
      path: '.netscript/generated/frontend.handshake.json',
      reason: '.netscript passes through a filesystem link',
    }),
    frontendHandshakeCheck({ kind: 'invalid-envelope', pluginName: '@acme/x', message: 'app' }),
    frontendHandshakeCheck({ kind: 'excluded', pluginName: '@acme/x', message: 'devtools' }),
  ];
  assertEquals(checks.map((check) => [check.id, check.status]), [
    ['frontend-handshake:cache', 'error'],
    ['frontend-handshake:@acme/x', 'error'],
    ['frontend-handshake:@acme/x:excluded', 'warning'],
  ]);
  assertStringIncludes(checks[0]?.message ?? '', 'filesystem link');
});
