import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { defineConfig } from '@netscript/config';
import type { DiagnosticEvidencePort } from '@netscript/mcp';
import { DenoFileSystem } from '../../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../../kernel/adapters/runtime/process/deno-process.ts';
import { RemoteError } from '../../../../../kernel/domain/errors/cli-exit-error.ts';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import type { ProcessPort } from '../../../../../kernel/ports/process-port.ts';
import {
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  emitAppFrontendRegistry,
} from '../../../generate/frontend/mod.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  emitDevtoolsAdvisoryLifecycle,
  emitDevtoolsRegistry,
} from '../../../generate/devtools/mod.ts';
import { discoverInstalledFrontendEnvelopes } from '../../../generate/replace-set/mod.ts';
import { createDoctorPluginCommand } from '../doctor-plugin-command.ts';
import { doctorPlugin } from '../doctor-plugin-use-case.ts';
import {
  collectContributionDoctorCheckGroups,
  type ContributionDoctorOptions,
  createContributionDoctorExtraChecks,
  createReadOnlyDoctorContext,
  DOCTOR_READ_ONLY_ERROR,
} from './mod.ts';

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

interface PluginPackageSpec {
  readonly packageName: string;
  readonly frontendSource: string;
  readonly extraFiles?: Readonly<Record<string, string>>;
  readonly exportsMap?: Readonly<Record<string, string>>;
}

async function writeProjectBase(projectRoot: string): Promise<void> {
  await Deno.mkdir(projectRoot, { recursive: true });
  await Deno.writeTextFile(
    join(projectRoot, 'deno.json'),
    `${JSON.stringify({ workspace: [] }, null, 2)}\n`,
  );
  await Deno.writeTextFile(
    join(projectRoot, 'netscript.config.ts'),
    'export default { plugins: [] };\n',
  );
}

async function writeLocalPluginPackage(
  packageRoot: string,
  spec: PluginPackageSpec,
): Promise<string> {
  await Deno.mkdir(packageRoot, { recursive: true });
  await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), spec.frontendSource);
  for (const [relPath, content] of Object.entries(spec.extraFiles ?? {})) {
    const fullPath = join(packageRoot, relPath);
    const parent = fullPath.slice(0, fullPath.lastIndexOf('/'));
    await Deno.mkdir(parent, { recursive: true });
    await Deno.writeTextFile(fullPath, content);
  }
  const exportsMap: Record<string, string> = spec.exportsMap
    ? { ...spec.exportsMap }
    : { './frontend': './frontend.ts' };
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    `${
      JSON.stringify(
        { name: spec.packageName, version: '1.0.0', exports: exportsMap },
        null,
        2,
      )
    }\n`,
  );
  return await Deno.realPath(packageRoot);
}

async function installManifestRecord(
  projectRoot: string,
  options: {
    readonly dirName: string;
    readonly installationId: string;
    readonly mountId: string;
    readonly packageName: string;
    readonly packageRoot: string;
    readonly pointerExport?: string;
  },
): Promise<void> {
  const installDir = join(projectRoot, 'plugins', options.dirName);
  await Deno.mkdir(installDir, { recursive: true });
  await Deno.writeTextFile(
    join(installDir, 'scaffold.plugin.json'),
    `${
      JSON.stringify(
        {
          schemaVersion: 1,
          name: options.packageName,
          frontend: {
            export: options.pointerExport ?? './frontend',
            framework: 'fresh',
          },
          netscriptInstall: {
            installation: {
              installationId: options.installationId,
              mountId: options.mountId,
              packageName: options.packageName,
              version: '1.0.0',
              source: options.packageRoot,
            },
            managedFilesBefore: {},
          },
        },
        null,
        2,
      )
    }\n`,
  );
}

async function runDoctorOutput(
  projectRoot: string,
  overrides: Partial<ContributionDoctorOptions> = {},
): Promise<{
  readonly output: string;
  readonly failed: boolean;
  readonly reports: Awaited<ReturnType<typeof doctorPlugin>>;
}> {
  const fs = overrides.fs ?? new DenoFileSystem();
  const process = overrides.process ?? new DenoProcess();
  const lines: string[] = [];
  let reports: Awaited<ReturnType<typeof doctorPlugin>> = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve(projectRoot),
    diagnosticEvidence: () => NOOP_EVIDENCE,
    print: (line) => lines.push(line),
    doctor: async (input) => {
      reports = await doctorPlugin(input, {
        fs,
        process: HEALTHY_MODULE_PROCESS,
        loadConfig: () =>
          Promise.resolve(defineConfig({
            name: 'doctor-contrib-fixture',
            databases: { config: [] },
            plugins: [],
          })),
        resolveContributionExtraChecks: (context) =>
          collectContributionDoctorCheckGroups(context, {
            fs,
            process,
            ...overrides,
          }),
      });
      return reports;
    },
  });

  let failed = false;
  try {
    await command.parse(['--project-root', projectRoot]);
  } catch (error) {
    if (!(error instanceof RemoteError)) throw error;
    failed = true;
  }
  return { output: lines.join('\n'), failed, reports };
}

async function hashProjectTree(root: string): Promise<string> {
  const entries: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    const children: Deno.DirEntry[] = [];
    for await (const entry of Deno.readDir(dir)) children.push(entry);
    children.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of children) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isSymlink) {
        entries.push(`L:${rel}:${await Deno.readLink(full)}`);
      } else if (entry.isDirectory) {
        entries.push(`D:${rel}`);
        await walk(full, rel);
      } else {
        const bytes = await Deno.readFile(full);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
          .join('');
        entries.push(`F:${rel}:${hex}`);
      }
    }
  };
  await walk(root, '');
  const payload = new TextEncoder().encode(entries.join('\n'));
  const total = await crypto.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(total), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Taxonomy fixtures: all 5 required verbatim states + RFC 0005 §6 6th state
// ---------------------------------------------------------------------------

Deno.test('taxonomy state 1 (unknown-zone): prints "unknown zone" verbatim for invalid host zone', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-unknown-zone-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-typo');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-typo',
      extraFiles: { 'panel.ts': 'export const panel = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default [
        {
          contract: { family: 'app', major: 1 },
          pluginKind: 'typo',
          contributions: [{
            kind: 'zone',
            id: 'card',
            apiMajor: 1,
            title: 'Card',
            zone: 'app.dashbord.panels/v1',
            viewExport: './panel',
          }],
        },
        {
          contract: { family: 'devtools', major: 1 },
          pluginKind: 'typo',
          contributions: [{
            kind: 'panel',
            id: 'console',
            apiMajor: 1,
            title: 'Console',
            zone: 'workers.consle/v1',
            viewExport: './panel',
          }],
        },
      ];\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'typo-mount',
      installationId: 'typo-mount',
      mountId: 'typo-mount',
      packageName: '@acme/plugin-typo',
      packageRoot: realPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'typo-mount\terror\tfrontend:contribution:unknown-zone\tunknown zone: mountId "typo-mount" (typo-mount/card/v1) targets "app.dashbord.panels/v1"',
    );
    assertStringIncludes(
      result.output,
      'typo-mount\terror\tdevtools:contribution:unknown-zone\tunknown zone: mountId "typo-mount" (typo-mount/console/v1) targets "workers.consle/v1"',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('taxonomy state 2 (known-but-unmounted): prints "known-but-unmounted" verbatim as info (ok: true, not quarantined)', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-unmounted-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-unmounted');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-unmounted',
      extraFiles: { 'panel.ts': 'export const panel = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'unmounted',
        contributions: [{
          kind: 'panel',
          id: 'timeline',
          apiMajor: 1,
          title: 'Timeline',
          zone: 'sagas.console/v1',
          viewExport: './panel',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'unmounted-mount',
      installationId: 'unmounted-mount',
      mountId: 'unmounted-mount',
      packageName: '@acme/plugin-unmounted',
      packageRoot: realPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const devtoolsHost = { descriptor: { zones: [{ id: 'plugin.detail/v1' as const }] } };
    await emitDevtoolsRegistry({ projectRoot, host: devtoolsHost }, { fs, process });

    const result = await runDoctorOutput(projectRoot, { devtoolsHost });
    assertEquals(result.failed, false, result.output);
    assertStringIncludes(
      result.output,
      'unmounted-mount\thealthy\tdevtools:contribution:known-but-unmounted\tknown-but-unmounted: mountId "unmounted-mount" (unmounted-mount/timeline/v1) targets "sagas.console/v1", which is valid for the family but unmounted on this host (info only; not quarantined).',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('taxonomy state 3 (capacity-rejected): prints "capacity-rejected" verbatim with deterministic winner and loser', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-capacity-' });
  const projectRoot = join(root, 'project');
  const alphaPkg = join(root, 'pkg-alpha');
  const betaPkg = join(root, 'pkg-beta');
  try {
    await writeProjectBase(projectRoot);
    const realAlpha = await writeLocalPluginPackage(alphaPkg, {
      packageName: '@acme/plugin-alpha',
      extraFiles: { 'panel.ts': 'export const alpha = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'alpha',
        contributions: [{
          kind: 'panel',
          id: 'first',
          apiMajor: 1,
          title: 'First',
          zone: 'plugin.detail/v1',
          order: 0,
          viewExport: './panel',
        }],
      };\n`,
    });
    const realBeta = await writeLocalPluginPackage(betaPkg, {
      packageName: '@acme/plugin-beta',
      extraFiles: { 'panel.ts': 'export const beta = 2;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'beta',
        contributions: [{
          kind: 'panel',
          id: 'second',
          apiMajor: 1,
          title: 'Second',
          zone: 'plugin.detail/v1',
          order: 10,
          viewExport: './panel',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'alpha-mount',
      installationId: 'alpha-mount',
      mountId: 'alpha-mount',
      packageName: '@acme/plugin-alpha',
      packageRoot: realAlpha,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'beta-mount',
      installationId: 'beta-mount',
      mountId: 'beta-mount',
      packageName: '@acme/plugin-beta',
      packageRoot: realBeta,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const devtoolsHost = {
      descriptor: { zones: [{ id: 'plugin.detail/v1' as const, capacity: 1 }] },
    };
    await emitDevtoolsRegistry({ projectRoot, host: devtoolsHost }, { fs, process });

    const result = await runDoctorOutput(projectRoot, { devtoolsHost });
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'beta-mount\terror\tdevtools:contribution:capacity-rejected\tcapacity-rejected: mountId "beta-mount" (beta-mount/second/v1) in zone "plugin.detail/v1" exceeded zone-capacity (1); winners: [alpha-mount/first/v1].',
    );
    assertStringIncludes(result.output, 'alpha-mount\thealthy\tdevtools:contributions');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('taxonomy state 4 (window-mismatch): prints "window-mismatch quarantine" verbatim for app/v2 and devtools/v2', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-window-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-future');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-future',
      frontendSource: `export default [
        { contract: { family: 'app', major: 2 }, pluginKind: 'future', contributions: [] },
        { contract: { family: 'devtools', major: 2 }, pluginKind: 'future', contributions: [] },
      ];\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'future-mount',
      installationId: 'future-mount',
      mountId: 'future-mount',
      packageName: '@acme/plugin-future',
      packageRoot: realPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'future-mount\terror\tfrontend:contribution:window-mismatch\twindow-mismatch quarantine: mountId "future-mount" declared app/v2, outside host window [1] (quarantined, not silently dropped).',
    );
    assertStringIncludes(
      result.output,
      'future-mount\terror\tdevtools:contribution:window-mismatch\twindow-mismatch quarantine: mountId "future-mount" declared devtools/v2, outside host window [1] (quarantined, not silently dropped).',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('taxonomy state 5 (load-failure): prints "load-failure quarantine" verbatim from persisted devtools.diagnosis.json without false drift', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-load-failure-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-broken-dt');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-broken-dt',
      extraFiles: { 'panel.ts': 'export const brokenCount: number = "not-a-number";\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'broken-dt',
        contributions: [{
          kind: 'panel',
          id: 'inspect',
          apiMajor: 1,
          title: 'Inspect',
          zone: 'plugin.detail/v1',
          viewExport: './panel',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'broken-dt',
      installationId: 'broken-dt',
      mountId: 'broken-dt',
      packageName: '@acme/plugin-broken-dt',
      packageRoot: realPkg,
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const discovered = await discoverInstalledFrontendEnvelopes(projectRoot, { fs, process });
    await emitDevtoolsAdvisoryLifecycle(projectRoot, discovered.plugins, false, { fs, process });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'broken-dt\terror\tdevtools:contribution:load-failure\tload-failure quarantine: mountId "broken-dt" (broken-dt/inspect/v1)',
    );
    assertEquals(result.output.includes('Stale generated file'), false, result.output);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('taxonomy state 6 (zone-contract-mismatch): prints "zone-contract-mismatch quarantine" verbatim', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-zone-contract-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-v2zone');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-v2zone',
      extraFiles: { 'panel.ts': 'export const panel = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'v2zone',
        contributions: [{
          kind: 'panel',
          id: 'console',
          apiMajor: 1,
          title: 'Console',
          zone: 'workers.console/v2',
          viewExport: './panel',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'v2zone-mount',
      installationId: 'v2zone-mount',
      mountId: 'v2zone-mount',
      packageName: '@acme/plugin-v2zone',
      packageRoot: realPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'v2zone-mount\terror\tdevtools:contribution:zone-contract-mismatch\tzone-contract-mismatch quarantine: mountId "v2zone-mount" (v2zone-mount/console/v1) targets "workers.console/v2" (declared v2; host serves [v1]).',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Frontend checks: missing export map, failed handshake, orphan/stale outputs
// ---------------------------------------------------------------------------

Deno.test('frontend check: reports missing export-map entries for both contribution subpaths and pointer export', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-missing-export-' });
  const projectRoot = join(root, 'project');
  const subpathPkg = join(root, 'pkg-missing-subpath');
  const pointerPkg = join(root, 'pkg-missing-pointer');
  try {
    await writeProjectBase(projectRoot);
    const realSubpath = await writeLocalPluginPackage(subpathPkg, {
      packageName: '@acme/plugin-missing-subpath',
      exportsMap: { './frontend': './frontend.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'subpath',
        contributions: [{
          kind: 'route',
          id: 'home',
          apiMajor: 1,
          title: 'Home',
          routePattern: '/home',
          loaderExport: './loaders/missing',
        }],
      };\n`,
    });
    const realPointer = await writeLocalPluginPackage(pointerPkg, {
      packageName: '@acme/plugin-missing-pointer',
      exportsMap: { '.': './frontend.ts' },
      frontendSource:
        `export default { contract: { family: 'app', major: 1 }, pluginKind: 'ptr', contributions: [] };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'subpath-mount',
      installationId: 'subpath-mount',
      mountId: 'subpath-mount',
      packageName: '@acme/plugin-missing-subpath',
      packageRoot: realSubpath,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'pointer-mount',
      installationId: 'pointer-mount',
      mountId: 'pointer-mount',
      packageName: '@acme/plugin-missing-pointer',
      packageRoot: realPointer,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'subpath-mount\terror\tfrontend:export-map\tmissing export map entry for mountId "subpath-mount" (subpath-mount/home/v1) (./loaders/missing)',
    );
    assertStringIncludes(
      result.output,
      'pointer-mount\terror\tfrontend:export-map\tmissing export map entry for mountId "pointer-mount" (pointer-mount/frontend) (./frontend)',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('frontend check: reports a failed handshake probe via probeFrontendModule as load-failure quarantine', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-handshake-fail-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-crash');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-crash',
      frontendSource: 'throw new Error("boom during frontend handshake");\n',
    });
    await installManifestRecord(projectRoot, {
      dirName: 'crash-mount',
      installationId: 'crash-mount',
      mountId: 'crash-mount',
      packageName: '@acme/plugin-crash',
      packageRoot: realPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'crash-mount\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "crash-mount" (@acme/plugin-crash) [export ./frontend] handshake failed:',
    );
    assertStringIncludes(result.output, 'boom during frontend handshake');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('frontend check: detects orphan files, orphaned mountIds, stale generated files, and staging residue without repairing', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-orphan-stale-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-sample');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-sample',
      extraFiles: { 'view.ts': 'export const value = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: `export default [
        {
          contract: { family: 'app', major: 1 },
          pluginKind: 'sample',
          contributions: [{
            kind: 'route',
            id: 'overview',
            apiMajor: 1,
            title: 'Overview',
            routePattern: '/overview',
            loaderExport: './view',
          }],
        },
        {
          contract: { family: 'devtools', major: 1 },
          pluginKind: 'sample',
          contributions: [{
            kind: 'panel',
            id: 'inspect',
            apiMajor: 1,
            title: 'Inspect',
            zone: 'plugin.detail/v1',
            viewExport: './view',
          }],
        },
      ];\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-mount',
      installationId: 'sample-mount',
      mountId: 'sample-mount',
      packageName: '@acme/plugin-sample',
      packageRoot: realPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });

    // Introduce orphan file, stale CSS edit, and staging residue; then remove the installed plugin.
    const appDir = join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR);
    const stagingEntry = join(projectRoot, '.netscript/generated/.staging/devtools-abandoned');
    await Deno.writeTextFile(join(appDir, 'frontend.orphan.ts'), 'export const orphan = true;\n');
    await Deno.writeTextFile(join(appDir, 'frontend.css'), '/* drifted css */\n');
    await Deno.mkdir(stagingEntry, { recursive: true });
    await Deno.writeTextFile(join(stagingEntry, 'partial.ts'), 'export {};\n');
    await Deno.remove(join(projectRoot, 'plugins/sample-mount'), { recursive: true });

    const beforeHash = await hashProjectTree(projectRoot);
    const result = await runDoctorOutput(projectRoot);
    const afterHash = await hashProjectTree(projectRoot);

    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'Orphan generated file(s) under .netscript/generated/app: frontend.orphan.ts',
    );
    assertStringIncludes(
      result.output,
      'Orphan generated entries under .netscript/generated/app for uninstalled mountId(s): sample-mount',
    );
    assertStringIncludes(
      result.output,
      'Orphan generated entries under .netscript/generated/devtools for uninstalled mountId(s): sample-mount',
    );
    assertStringIncludes(
      result.output,
      'Stale generated file(s) under .netscript/generated/app do not match installed plugins:',
    );
    assertStringIncludes(result.output, 'frontend.css');
    assertStringIncludes(result.output, 'devtools:staging-residue');
    assertStringIncludes(result.output, '.netscript/generated/.staging/devtools-abandoned');
    // Read-only proof: doctor reported every orphan/stale artifact and mutated ZERO bytes.
    assertEquals(afterHash, beforeHash);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Name coupling: keyed strictly by mountId across two installations of one plugin
// ---------------------------------------------------------------------------

Deno.test('name coupling: two installations of one plugin with distinct mountIds are reported separately by mountId', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-two-mounts-' });
  const projectRoot = join(root, 'project');
  const goodPkg = join(root, 'pkg-crons-v1');
  const futurePkg = join(root, 'pkg-crons-v2');
  try {
    await writeProjectBase(projectRoot);
    const realGood = await writeLocalPluginPackage(goodPkg, {
      packageName: '@acme/plugin-crons',
      extraFiles: { 'panel.ts': 'export const ok = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'crons',
        contributions: [{
          kind: 'panel',
          id: 'queue',
          apiMajor: 1,
          title: 'Queue',
          zone: 'plugin.detail/v1',
          viewExport: './panel',
        }],
      };\n`,
    });
    const realFuture = await writeLocalPluginPackage(futurePkg, {
      packageName: '@acme/plugin-crons',
      frontendSource: `export default {
        contract: { family: 'devtools', major: 2 },
        pluginKind: 'crons',
        contributions: [],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'crons-east',
      installationId: 'crons-east',
      mountId: 'crons-east',
      packageName: '@acme/plugin-crons',
      packageRoot: realGood,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'crons-west',
      installationId: 'crons-west',
      mountId: 'crons-west',
      packageName: '@acme/plugin-crons',
      packageRoot: realFuture,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    const eastReport = result.reports.find((report) => report.pluginName === 'crons-east');
    const westReport = result.reports.find((report) => report.pluginName === 'crons-west');
    assertEquals(eastReport?.status, 'healthy');
    assertEquals(westReport?.status, 'error');
    assertEquals(
      result.reports.some((report) => report.pluginName === '@acme/plugin-crons'),
      false,
    );
    assertStringIncludes(
      result.output,
      'crons-east\thealthy\tdevtools:contributions\tmountId "crons-east" (@acme/plugin-crons)',
    );
    assertStringIncludes(
      result.output,
      'crons-west\terror\tdevtools:contribution:window-mismatch\twindow-mismatch quarantine: mountId "crons-west" declared devtools/v2',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Read-only seam & extraChecks adapter contract
// ---------------------------------------------------------------------------

Deno.test('read-only & extraChecks seam: writeText rejects and doctor leaves project tree byte-identical', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-readonly-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-readonly');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-readonly',
      extraFiles: { 'view.ts': 'export const view = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'readonly',
        contributions: [{
          kind: 'route',
          id: 'home',
          apiMajor: 1,
          title: 'Home',
          routePattern: '/home',
          loaderExport: './view',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'readonly-mount',
      installationId: 'readonly-mount',
      mountId: 'readonly-mount',
      packageName: '@acme/plugin-readonly',
      packageRoot: realPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });

    const context = await createReadOnlyDoctorContext(projectRoot, fs);
    assertEquals(context.dryRun, true);
    await assertRejects(
      () => context.fileSystem.writeText('should-not-write.txt', 'data'),
      Error,
      DOCTOR_READ_ONLY_ERROR,
    );

    const beforeHash = await hashProjectTree(projectRoot);
    const adapterChecks = createContributionDoctorExtraChecks({ fs, process });
    assertEquals(adapterChecks.length, 1);
    const adapterResult = await adapterChecks[0]!.run(context);
    assertEquals(adapterResult.ok, true, adapterResult.message);

    const doctorResult = await runDoctorOutput(projectRoot);
    assertEquals(doctorResult.failed, false, doctorResult.output);
    const afterHash = await hashProjectTree(projectRoot);
    assertEquals(afterHash, beforeHash);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Containment: symlinks and ../ in pointers, exports, manifests, generated paths
// ---------------------------------------------------------------------------

Deno.test('containment: symlink and ../ in pointer, export, manifest, or generated paths yield containment errors without reading outside project', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-containment-' });
  const projectRoot = join(root, 'project');
  const outsideFile = join(root, 'outside-secret.txt');
  const outsideJson = join(root, 'outside-diag.json');
  const escapePkg = join(root, 'pkg-escape');
  const SENTINEL = 'OUTSIDE_SECRET_MUST_NEVER_BE_READ';
  try {
    await writeProjectBase(projectRoot);
    await Deno.writeTextFile(outsideFile, `export default { leaked: "${SENTINEL}" };\n`);
    await Deno.writeTextFile(
      outsideJson,
      JSON.stringify({
        schemaVersion: 1,
        family: 'devtools',
        diagnoses: [{
          installationId: 'leaked',
          mountId: 'leaked',
          packageName: '@evil/leaked',
          diagnosis: { state: 'load-failure', message: SENTINEL },
        }],
        warnings: [],
      }),
    );

    // 1. Read-only doctor context rejects ../ read attempts with PathContainmentError.
    const fs = new DenoFileSystem();
    const context = await createReadOnlyDoctorContext(projectRoot, fs);
    await assertRejects(
      () => context.fileSystem.readText('../outside-secret.txt'),
      PathContainmentError,
    );

    // 2. Pointer with ../ escape in scaffold.plugin.json.
    const realEscapePkg = await writeLocalPluginPackage(escapePkg, {
      packageName: '@acme/plugin-escape',
      exportsMap: { './frontend': './frontend.ts', './view': './link-outside.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'escape',
        contributions: [{
          kind: 'route',
          id: 'bad',
          apiMajor: 1,
          title: 'Bad',
          routePattern: '/bad',
          loaderExport: '../outside-secret.txt',
        }],
      };\n`,
    });
    await Deno.symlink(outsideFile, join(escapePkg, 'link-outside.ts'));

    const symlinkPkg = join(root, 'pkg-symlink-export');
    const realSymlinkPkg = await writeLocalPluginPackage(symlinkPkg, {
      packageName: '@acme/plugin-symlink-export',
      exportsMap: { './frontend': './frontend.ts', './view': './link-outside.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'symexport',
        contributions: [{
          kind: 'route',
          id: 'escaped',
          apiMajor: 1,
          title: 'Escaped',
          routePattern: '/escaped',
          loaderExport: './view',
        }],
      };\n`,
    });
    await Deno.symlink(outsideFile, join(symlinkPkg, 'link-outside.ts'));

    await installManifestRecord(projectRoot, {
      dirName: 'ptr-escape',
      installationId: 'ptr-escape',
      mountId: 'ptr-escape',
      packageName: '@acme/plugin-escape',
      packageRoot: realEscapePkg,
      pointerExport: './../outside-secret',
    });
    await installManifestRecord(projectRoot, {
      dirName: 'subpath-escape',
      installationId: 'subpath-escape',
      mountId: 'subpath-escape',
      packageName: '@acme/plugin-escape',
      packageRoot: realEscapePkg,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'symlink-export',
      installationId: 'symlink-export',
      mountId: 'symlink-export',
      packageName: '@acme/plugin-symlink-export',
      packageRoot: realSymlinkPkg,
    });

    // 3. Symlinked manifest inside plugins/ pointing outside project.
    await Deno.mkdir(join(projectRoot, 'plugins/sym-manifest'), { recursive: true });
    await Deno.symlink(outsideFile, join(projectRoot, 'plugins/sym-manifest/scaffold.plugin.json'));

    // 4. Symlinked generated diagnosis file inside .netscript/generated/devtools/.
    const dtDir = join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR);
    await Deno.mkdir(dtDir, { recursive: true });
    await Deno.symlink(outsideJson, join(dtDir, 'devtools.diagnosis.json'));

    // 5. Traversal in generated appTargetDir override (`../outside`).
    const result = await runDoctorOutput(projectRoot, { appTargetDir: '../outside' });
    assertEquals(result.failed, true);
    assertEquals(result.output.includes(SENTINEL), false, result.output);
    assertStringIncludes(result.output, 'ptr-escape\terror\tcontributions:containment');
    assertStringIncludes(result.output, 'subpath-escape\terror\tcontributions:containment');
    assertStringIncludes(result.output, 'symlink-export\terror\tcontributions:containment');
    assertStringIncludes(result.output, 'sym-manifest\terror\tcontributions:containment');
    assertStringIncludes(
      result.output,
      'workspace:contributions\terror\tcontributions:containment',
    );
    assertStringIncludes(result.output, '../outside');
    assertStringIncludes(result.output, 'devtools.diagnosis.json');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// Agent UI S9 (#2751): a2ui-catalog & mcp-app-resource 6-state doctor checks
// ---------------------------------------------------------------------------

Deno.test('agent-ui S9 doctor: reports missing exports for a2ui-catalog and mcp-app-resource', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-agent-ui-exports-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-missing-agent-ui');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-agent-ui-missing',
      exportsMap: { './frontend': './frontend.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'agent-ui-missing',
        contributions: [
          {
            kind: 'a2ui-catalog',
            id: 'cards',
            apiMajor: 1,
            title: 'Cards Catalog',
            catalogUri: 'a2ui://acme/cards/v1',
            catalogSchemaExport: './a2ui/missing-catalog',
            macroExport: './a2ui/missing-macros',
            rendererExport: './a2ui/missing-renderer',
          },
          {
            kind: 'mcp-app-resource',
            id: 'editor',
            apiMajor: 1,
            title: 'Diagram Editor',
            resourceUri: 'ui://acme/editor',
            htmlAssetExport: './mcp-apps/missing-editor',
          },
        ],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'agent-ui-mount',
      installationId: 'agent-ui-mount',
      mountId: 'agent-ui-mount',
      packageName: '@acme/plugin-agent-ui-missing',
      packageRoot: realPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'agent-ui-mount\terror\tfrontend:export-map\tmissing export map entry for mountId "agent-ui-mount" (agent-ui-mount/cards/v1) (./a2ui/missing-catalog)',
    );
    assertStringIncludes(
      result.output,
      'agent-ui-mount\terror\tfrontend:export-map\tmissing export map entry for mountId "agent-ui-mount" (agent-ui-mount/cards/v1) (./a2ui/missing-macros)',
    );
    assertStringIncludes(
      result.output,
      'agent-ui-mount\terror\tfrontend:export-map\tmissing export map entry for mountId "agent-ui-mount" (agent-ui-mount/cards/v1) (./a2ui/missing-renderer)',
    );
    assertStringIncludes(
      result.output,
      'agent-ui-mount\terror\tfrontend:export-map\tmissing export map entry for mountId "agent-ui-mount" (agent-ui-mount/editor/v1) (./mcp-apps/missing-editor)',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('agent-ui S9 doctor: reports invalid URIs, disallowed CSP/permissions, raw .html target, and unredacted secret values/keys without echoing secrets', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-agent-ui-invalid-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-invalid-agent-ui');
  const secretToken = 'sk-doctorsecretvalue9876543210abcd';
  const ghpKey = 'ghp_1234567890abcdef1234567890abcdef1234';
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-agent-ui-invalid',
      extraFiles: {
        'catalog.ts': 'export const catalog = {};\n',
        'editor.ts': 'export default "<p>ok</p>";\n',
        'editor.html': '<!doctype html><p>raw</p>\n',
      },
      exportsMap: {
        './frontend': './frontend.ts',
        './a2ui/catalog': './catalog.ts',
        './mcp-apps/editor': './editor.ts',
        './mcp-apps/raw-html': './editor.html',
      },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'agent-ui-invalid',
        contributions: [
          {
            kind: 'a2ui-catalog',
            id: 'bad-uri-catalog',
            apiMajor: 1,
            title: 'Bad URI Catalog',
            catalogUri: 'http://insecure.example/catalog.json',
            catalogSchemaExport: './a2ui/catalog',
          },
          {
            kind: 'mcp-app-resource',
            id: 'bad-uri-resource',
            apiMajor: 1,
            title: 'Bad URI Resource',
            resourceUri: 'https://not-ui.example/editor',
            htmlAssetExport: './mcp-apps/editor',
          },
          {
            kind: 'mcp-app-resource',
            id: 'bad-csp-resource',
            apiMajor: 1,
            title: 'Bad CSP Resource',
            resourceUri: 'ui://acme/bad-csp',
            htmlAssetExport: './mcp-apps/editor',
            _meta: {
              ui: {
                csp: { connectDomains: ['javascript:alert(1)'] },
              },
            },
          },
          {
            kind: 'mcp-app-resource',
            id: 'bad-perm-resource',
            apiMajor: 1,
            title: 'Bad Permission Resource',
            resourceUri: 'ui://acme/bad-perm',
            htmlAssetExport: './mcp-apps/editor',
            _meta: {
              ui: {
                permissions: { clipboardRead: {} },
              },
            },
          },
          {
            kind: 'mcp-app-resource',
            id: 'raw-html-resource',
            apiMajor: 1,
            title: 'Raw HTML Resource',
            resourceUri: 'ui://acme/raw-html',
            htmlAssetExport: './mcp-apps/raw-html',
          },
          {
            kind: 'a2ui-catalog',
            id: 'secret-leak-catalog',
            apiMajor: 1,
            title: 'Secret Leak Catalog',
            catalogUri: 'a2ui://acme/secret-leak/v1',
            catalogSchemaExport: './a2ui/catalog',
            metadata: {
              apiKey: ${JSON.stringify(secretToken)},
            },
          },
          {
            kind: 'a2ui-catalog',
            id: 'secret-key-catalog',
            apiMajor: 1,
            title: 'Secret Key Catalog',
            catalogUri: 'a2ui://acme/secret-key/v1',
            catalogSchemaExport: './a2ui/catalog',
            metadata: {
              keys: { ${JSON.stringify(ghpKey)}: 'prod' },
            },
          },
          {
            kind: 'a2ui-catalog',
            id: 'secret-parent-catalog',
            apiMajor: 1,
            title: 'Secret Parent Key Catalog',
            catalogUri: 'a2ui://acme/secret-parent/v1',
            catalogSchemaExport: './a2ui/catalog',
            metadata: {
              ${JSON.stringify(ghpKey)}: { password: 'x' },
            },
          },
        ],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'bad-agent-ui',
      installationId: 'bad-agent-ui',
      mountId: 'bad-agent-ui',
      packageName: '@acme/plugin-agent-ui-invalid',
      packageRoot: realPkg,
    });

    const beforeHash = await hashProjectTree(projectRoot);
    const result = await runDoctorOutput(projectRoot);
    const afterHash = await hashProjectTree(projectRoot);

    assertEquals(result.failed, true);
    assertEquals(afterHash, beforeHash);
    assertEquals(result.output.includes(secretToken), false, result.output);
    assertEquals(result.output.includes(ghpKey), false, result.output);
    assertEquals(result.output.includes('ghp_1234'), false, result.output);
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/bad-uri-catalog/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/bad-uri-resource/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/bad-csp-resource/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/bad-perm-resource/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/raw-html-resource/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/secret-leak-catalog/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/secret-key-catalog/v1):',
    );
    assertStringIncludes(
      result.output,
      'bad-agent-ui\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-agent-ui" (bad-agent-ui/secret-parent-catalog/v1):',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('agent-ui S9 doctor: quarantines duplicate catalogUri/resourceUri across one plugin, two plugins, and two mounts of the same package', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-agent-ui-dup-uri-' });
  const projectRoot = join(root, 'project');
  const pkgSelf = join(root, 'pkg-self');
  const pkgAlpha = join(root, 'pkg-alpha');
  const pkgBeta = join(root, 'pkg-beta');
  const pkgShared = join(root, 'pkg-shared');
  try {
    await writeProjectBase(projectRoot);
    const realSelf = await writeLocalPluginPackage(pkgSelf, {
      packageName: '@acme/plugin-self-dup',
      extraFiles: { 'catalog.ts': 'export const catalog = {};\n' },
      exportsMap: { './frontend': './frontend.ts', './a2ui/catalog': './catalog.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'self-dup',
        contributions: [
          { kind: 'a2ui-catalog', id: 'cat-1', apiMajor: 1, title: 'C1', catalogUri: 'a2ui://acme/self-dup/v1', catalogSchemaExport: './a2ui/catalog' },
          { kind: 'a2ui-catalog', id: 'cat-2', apiMajor: 1, title: 'C2', catalogUri: 'a2ui://acme/self-dup/v1', catalogSchemaExport: './a2ui/catalog' },
        ],
      };\n`,
    });
    const realAlpha = await writeLocalPluginPackage(pkgAlpha, {
      packageName: '@acme/plugin-alpha-uri',
      extraFiles: { 'editor.ts': 'export default "<p>A</p>";\n' },
      exportsMap: { './frontend': './frontend.ts', './mcp-apps/editor': './editor.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'alpha-uri',
        contributions: [{ kind: 'mcp-app-resource', id: 'editor', apiMajor: 1, title: 'A', resourceUri: 'ui://acme/cross-dup', htmlAssetExport: './mcp-apps/editor' }],
      };\n`,
    });
    const realBeta = await writeLocalPluginPackage(pkgBeta, {
      packageName: '@acme/plugin-beta-uri',
      extraFiles: { 'editor.ts': 'export default "<p>B</p>";\n' },
      exportsMap: { './frontend': './frontend.ts', './mcp-apps/editor': './editor.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'beta-uri',
        contributions: [{ kind: 'mcp-app-resource', id: 'editor', apiMajor: 1, title: 'B', order: -100, resourceUri: 'ui://acme/cross-dup', htmlAssetExport: './mcp-apps/editor' }],
      };\n`,
    });
    const realShared = await writeLocalPluginPackage(pkgShared, {
      packageName: '@acme/plugin-shared-multi',
      extraFiles: { 'editor.ts': 'export default "<p>Shared</p>";\n' },
      exportsMap: { './frontend': './frontend.ts', './mcp-apps/editor': './editor.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'shared-multi',
        contributions: [{ kind: 'mcp-app-resource', id: 'editor', apiMajor: 1, title: 'S', resourceUri: 'ui://acme/static-shared', htmlAssetExport: './mcp-apps/editor' }],
      };\n`,
    });

    await installManifestRecord(projectRoot, {
      dirName: 'self-dup',
      installationId: 'self-dup',
      mountId: 'self-dup',
      packageName: '@acme/plugin-self-dup',
      packageRoot: realSelf,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'alpha-uri',
      installationId: 'alpha-uri',
      mountId: 'alpha-uri',
      packageName: '@acme/plugin-alpha-uri',
      packageRoot: realAlpha,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'beta-uri',
      installationId: 'beta-uri',
      mountId: 'beta-uri',
      packageName: '@acme/plugin-beta-uri',
      packageRoot: realBeta,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'shared-one',
      installationId: 'shared-one',
      mountId: 'shared-one',
      packageName: '@acme/plugin-shared-multi',
      packageRoot: realShared,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'shared-two',
      installationId: 'shared-two',
      mountId: 'shared-two',
      packageName: '@acme/plugin-shared-multi',
      packageRoot: realShared,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'self-dup\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "self-dup" (self-dup/cat-1/v1):',
    );
    assertStringIncludes(
      result.output,
      'self-dup\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "self-dup" (self-dup/cat-2/v1):',
    );
    assertStringIncludes(
      result.output,
      'alpha-uri\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "alpha-uri" (alpha-uri/editor/v1):',
    );
    assertStringIncludes(
      result.output,
      'beta-uri\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "beta-uri" (beta-uri/editor/v1):',
    );
    assertStringIncludes(
      result.output,
      'shared-one\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "shared-one" (shared-one/editor/v1):',
    );
    assertStringIncludes(
      result.output,
      'shared-two\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "shared-two" (shared-two/editor/v1):',
    );
    assertStringIncludes(result.output, 'multiple mounts');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('agent-ui S9 doctor: healthy a2ui-catalog and mcp-app-resource with RedactedSecretHandle report healthy and read-only', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-agent-ui-healthy-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-healthy-agent-ui');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-agent-ui-healthy',
      extraFiles: {
        'catalog.ts': 'export const catalog = { catalogId: "a2ui://acme/cards/v1" };\n',
        'editor.ts': 'export default "<html><body>ok</body></html>";\n',
      },
      exportsMap: {
        './frontend': './frontend.ts',
        './a2ui/catalog': './catalog.ts',
        './mcp-apps/editor': './editor.ts',
      },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'agent-ui-healthy',
        contributions: [
          {
            kind: 'a2ui-catalog',
            id: 'cards',
            apiMajor: 1,
            title: 'Cards Catalog',
            catalogUri: 'a2ui://acme/cards/v1',
            catalogSchemaExport: './a2ui/catalog',
            metadata: {
              apiKey: { __nsSecretHandle: true, sentinel: '__NS_REDACTED_SECRET__', isSet: true },
            },
          },
          {
            kind: 'mcp-app-resource',
            id: 'editor',
            apiMajor: 1,
            title: 'Editor',
            resourceUri: 'ui://acme/editor',
            htmlAssetExport: './mcp-apps/editor',
            _meta: {
              ui: {
                csp: { connectDomains: ['https://api.example.com'] },
                permissions: { clipboardWrite: {} },
              },
            },
          },
        ],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'healthy-agent-ui',
      installationId: 'healthy-agent-ui',
      mountId: 'healthy-agent-ui',
      packageName: '@acme/plugin-agent-ui-healthy',
      packageRoot: realPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });

    const beforeHash = await hashProjectTree(projectRoot);
    const result = await runDoctorOutput(projectRoot);
    const afterHash = await hashProjectTree(projectRoot);

    assertEquals(result.failed, false, result.output);
    assertEquals(afterHash, beforeHash);
    assertStringIncludes(
      result.output,
      'healthy-agent-ui\thealthy\tfrontend:contributions\tmountId "healthy-agent-ui" (@acme/plugin-agent-ui-healthy): 2 contribution(s) valid; handshake app@1 accepted.',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
