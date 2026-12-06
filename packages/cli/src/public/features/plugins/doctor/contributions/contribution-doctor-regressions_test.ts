import { assertEquals, assertNotEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { defineConfig } from '@netscript/config';
import type { DiagnosticEvidencePort } from '@netscript/mcp';
import { DenoFileSystem } from '../../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { DenoProcess } from '../../../../../kernel/adapters/runtime/process/deno-process.ts';
import { PathContainmentError } from '../../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../../kernel/ports/process-port.ts';
import { ContainedFrontendHandshakeCacheStore } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-cache-store.ts';
import { probeFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { resolveInstalledFrontendModule } from '../../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { readInstalledInstallerManifests } from '../../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import { inspectFrontendHandshakes } from '../../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import {
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  emitAppFrontendRegistry,
  resolveAppFrontendPlan,
} from '../../../generate/frontend/mod.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  emitDevtoolsAdvisoryLifecycle,
  emitDevtoolsRegistry,
  resolveDevToolsPlan,
} from '../../../generate/devtools/mod.ts';
import {
  discoverInstalledFrontendEnvelopes,
  ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
  ENVELOPE_PROBE_TIMEOUT_MS,
  type LoadedPluginEnvelopes,
} from '../../../generate/replace-set/mod.ts';
import { createDoctorPluginCommand } from '../doctor-plugin-command.ts';
import { doctorPlugin } from '../doctor-plugin-use-case.ts';
import { createPluginDoctorDependencies } from '../diagnostics/create-doctor-dependencies.ts';
import {
  collectContributionDoctorCheckGroups,
  createReadOnlyDoctorContext,
  createReadOnlyFileSystemPort,
  DOCTOR_READ_ONLY_ERROR,
  resolveSafely,
} from './mod.ts';
import type { ContributionDoctorOptions } from './contracts.ts';

const NOOP_EVIDENCE: DiagnosticEvidencePort = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.resolve(),
  appendDrift: () => Promise.resolve(),
};

const EMPTY_CONFIG = defineConfig({ name: 'doctor-regression-app', databases: { config: [] } });
const DEFAULT_STAGING_PARENT_DIR = '.netscript/generated/.staging';

async function writeProjectBase(projectRoot: string): Promise<void> {
  await Deno.mkdir(projectRoot, { recursive: true });
  await Deno.writeTextFile(
    join(projectRoot, 'appsettings.json'),
    JSON.stringify({ NetScript: { Name: 'doctor-regression-app', Plugins: {} } }, null, 2),
  );
  await Deno.writeTextFile(join(projectRoot, 'deno.json'), JSON.stringify({ workspace: [] }));
  await Deno.writeTextFile(
    join(projectRoot, 'netscript.config.ts'),
    'export default { name: "doctor-regression-app", databases: { config: [] }, plugins: [] };\n',
  );
}

async function writeLocalPluginPackage(
  packageRoot: string,
  options: {
    readonly packageName: string;
    readonly frontendSource: string;
    readonly extraFiles?: Readonly<Record<string, string>>;
    readonly exportsMap?: Readonly<Record<string, string>>;
  },
): Promise<string> {
  await Deno.mkdir(packageRoot, { recursive: true });
  const exportsMap = options.exportsMap ?? { './frontend': './frontend.ts' };
  await Deno.writeTextFile(
    join(packageRoot, 'deno.json'),
    JSON.stringify(
      { name: options.packageName, version: '1.0.0', exports: exportsMap },
      null,
      2,
    ),
  );
  await Deno.writeTextFile(join(packageRoot, 'frontend.ts'), options.frontendSource);
  for (const [rel, content] of Object.entries(options.extraFiles ?? {})) {
    const full = join(packageRoot, rel);
    await Deno.mkdir(join(full, '..'), { recursive: true });
    await Deno.writeTextFile(full, content);
  }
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
): Promise<string> {
  const dir = join(projectRoot, 'plugins', options.dirName);
  await Deno.mkdir(dir, { recursive: true });
  const manifestPath = join(dir, 'scaffold.plugin.json');
  await Deno.writeTextFile(
    manifestPath,
    JSON.stringify(
      {
        schemaVersion: 1,
        name: options.packageName,
        frontend: { export: options.pointerExport ?? './frontend', framework: 'fresh' },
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
    ),
  );
  return manifestPath;
}

async function runDoctorOutput(
  projectRoot: string,
  options?: Partial<ContributionDoctorOptions>,
): Promise<
  { readonly lines: readonly string[]; readonly output: string; readonly failed: boolean }
> {
  const fs = options?.fs ?? new DenoFileSystem();
  const process = options?.process ?? new DenoProcess();
  const lines: string[] = [];
  const command = createDoctorPluginCommand({
    resolveProjectRoot: () => Promise.resolve(projectRoot),
    print: (line) => lines.push(line),
    diagnosticEvidence: () => NOOP_EVIDENCE,
    doctor: (input) =>
      doctorPlugin(input, {
        fs,
        process,
        loadConfig: () => Promise.resolve(EMPTY_CONFIG),
        resolveContributionExtraChecks: (context) =>
          collectContributionDoctorCheckGroups(context, { ...options, fs, process }),
      }),
  });
  let failed = false;
  try {
    await command.parse(['--project-root', projectRoot]);
  } catch {
    failed = true;
  }
  return { lines, output: lines.join('\n'), failed };
}

const HEALTHY_DUAL_SOURCE = `export default [
  {
    contract: { family: 'app', major: 1 },
    pluginKind: 'ok',
    contributions: [{
      kind: 'route',
      id: 'home',
      apiMajor: 1,
      title: 'Home',
      routePattern: '/home',
      loaderExport: './view',
    }],
  },
  {
    contract: { family: 'devtools', major: 1 },
    pluginKind: 'ok',
    contributions: [{
      kind: 'panel',
      id: 'inspect',
      apiMajor: 1,
      title: 'Inspect',
      zone: 'plugin.detail/v1',
      viewExport: './panel',
    }],
  },
];\n`;

// ---------------------------------------------------------------------------
// P2-1: DevTools invalid pluginKind / non-array contributions & App invalid base
// ---------------------------------------------------------------------------

Deno.test('P2-1a: DevTools invalid pluginKind is isolated to mountId load-failure quarantine without dropping healthy siblings', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-badkind-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    const badPkg = await writeLocalPluginPackage(join(root, 'pkg-badkind'), {
      packageName: '@acme/plugin-badkind',
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'Bad Kind!',
        contributions: [],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'bad-kind',
      installationId: 'bad-kind',
      mountId: 'bad-kind',
      packageName: '@acme/plugin-badkind',
      packageRoot: badPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertEquals(
      result.output.includes('workspace\terror\tContribution diagnostics'),
      false,
      result.output,
    );
    assertStringIncludes(
      result.output,
      'bad-kind\terror\tdevtools:contribution:load-failure\tload-failure quarantine: mountId "bad-kind"',
    );
    assertStringIncludes(result.output, 'Bad Kind!');
    assertStringIncludes(result.output, 'sample-ok\thealthy\tdevtools:contributions');
    assertStringIncludes(result.output, 'sample-ok\thealthy\tfrontend:contributions');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('P2-1b: DevTools non-array contributions is isolated to mountId load-failure quarantine without dropping healthy siblings', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-badcontribs-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    const badPkg = await writeLocalPluginPackage(join(root, 'pkg-badcontribs'), {
      packageName: '@acme/plugin-badcontribs',
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'badcontribs',
        contributions: 'nope',
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'bad-contribs',
      installationId: 'bad-contribs',
      mountId: 'bad-contribs',
      packageName: '@acme/plugin-badcontribs',
      packageRoot: badPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertEquals(
      result.output.includes('workspace\terror\tContribution diagnostics'),
      false,
      result.output,
    );
    assertStringIncludes(
      result.output,
      'bad-contribs\terror\tdevtools:contribution:load-failure\tload-failure quarantine: mountId "bad-contribs"',
    );
    assertStringIncludes(result.output, 'contributions must be an array');
    assertStringIncludes(result.output, 'sample-ok\thealthy\tdevtools:contributions');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

Deno.test('P2-1c: App invalid mount base in diagnose mode is isolated to mountId load-failure quarantine without dropping healthy siblings', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-badbase-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    const badPkg = await writeLocalPluginPackage(join(root, 'pkg-badbase'), {
      packageName: '@acme/plugin-badbase',
      extraFiles: { 'view.ts': 'export const v = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'badbase',
        base: 'no-leading-slash',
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
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'bad-base',
      installationId: 'bad-base',
      mountId: 'bad-base',
      packageName: '@acme/plugin-badbase',
      packageRoot: badPkg,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertEquals(
      result.output.includes('workspace\terror\tContribution diagnostics'),
      false,
      result.output,
    );
    assertStringIncludes(
      result.output,
      'bad-base\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bad-base"',
    );
    assertStringIncludes(result.output, 'sample-ok\thealthy\tfrontend:contributions');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-4: Fixed zone typo after install does not replay stale persisted unknown-zone
// ---------------------------------------------------------------------------

Deno.test('P3-4: fixing an unknown-zone typo stops printing unknown zone and reports only stale generated files', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-fixed-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-uz');
  try {
    await writeProjectBase(projectRoot);
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-uz',
      extraFiles: { 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './panel': './panel.ts' },
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'uz',
        contributions: [{
          kind: 'panel',
          id: 'inspect',
          apiMajor: 1,
          title: 'Inspect',
          zone: 'plugin.detial/v1',
          viewExport: './panel',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-uz',
      installationId: 'sample-uz',
      mountId: 'sample-uz',
      packageName: '@acme/plugin-uz',
      packageRoot: realPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });

    // User fixes the zone typo on disk without running `generate plugins` yet.
    await Deno.writeTextFile(
      join(pkgRoot, 'frontend.ts'),
      `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'uz',
        contributions: [{
          kind: 'panel',
          id: 'inspect',
          apiMajor: 1,
          title: 'Inspect',
          zone: 'plugin.detail/v1',
          viewExport: './panel',
        }],
      };\n`,
    );

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertEquals(result.output.includes('unknown zone:'), false, result.output);
    assertStringIncludes(result.output, 'sample-uz\thealthy\tdevtools:contributions');
    assertStringIncludes(result.output, 'devtools:generated-output');
    assertStringIncludes(result.output, 'devtools.diagnosis.json');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-5: Invalid pointer does not mark installed plugin as uninstalled
// ---------------------------------------------------------------------------

Deno.test('P3-5: invalid pointer in installed manifest does not produce false uninstalled mountId or stale file rows', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-badptr-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    const manifestPath = await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });

    // Mutate pointer to traversal path after generation.
    const raw = JSON.parse(await Deno.readTextFile(manifestPath));
    raw.frontend.export = './../outside-secret';
    await Deno.writeTextFile(manifestPath, JSON.stringify(raw, null, 2));

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(result.output, 'sample-ok\terror\tcontributions:containment');
    assertEquals(result.output.includes('uninstalled mountId(s)'), false, result.output);
    assertEquals(result.output.includes('Stale generated file(s)'), false, result.output);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-6b: Missing DevTools export already persisted as load-failure does not duplicate export-map row
// ---------------------------------------------------------------------------

Deno.test('P3-6b & P3-10: DevTools missing export persisted as load-failure prints one row without double period', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-lf-dedup-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const lfPkg = await writeLocalPluginPackage(join(root, 'pkg-lf'), {
      packageName: '@acme/plugin-lf',
      frontendSource: `export default {
        contract: { family: 'devtools', major: 1 },
        pluginKind: 'lf',
        contributions: [{
          kind: 'panel',
          id: 'inspect',
          apiMajor: 1,
          title: 'Inspect',
          zone: 'plugin.detail/v1',
          viewExport: './missing-panel',
        }],
      };\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-lf',
      installationId: 'sample-lf',
      mountId: 'sample-lf',
      packageName: '@acme/plugin-lf',
      packageRoot: lfPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const discovered = await discoverInstalledFrontendEnvelopes(projectRoot, { fs, process });
    await emitDevtoolsAdvisoryLifecycle(projectRoot, discovered.plugins, false, { fs, process });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(
      result.output,
      'sample-lf\terror\tdevtools:contribution:load-failure\tload-failure quarantine: mountId "sample-lf"',
    );
    assertEquals(result.output.includes('devtools:export-map'), false, result.output);
    assertEquals(result.output.includes('.. Run:'), false, result.output);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-6a: Duplicate frontend-handshake vs contribution pointer error rows deduplicated
// ---------------------------------------------------------------------------

Deno.test('P3-6a: pointer errors are not duplicated under both frontend and mountId reports', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-ptr-dedup-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ptr',
      installationId: 'sample-ptr',
      mountId: 'sample-ptr',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
      pointerExport: './../escape',
    });

    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const reports = await doctorPlugin({ projectRoot }, {
      fs,
      process,
      loadConfig: () => Promise.resolve(EMPTY_CONFIG),
      inspectFrontendHandshakes: (pRoot) =>
        inspectFrontendHandshakes(pRoot, {
          cache: new ContainedFrontendHandshakeCacheStore(),
          readInstalledManifests: (r) => readInstalledInstallerManifests(r, fs),
          resolveModule: resolveInstalledFrontendModule,
          probe: (r, target, resolution) => probeFrontendModule(r, target, process, { resolution }),
        }),
      resolveContributionExtraChecks: (context) =>
        collectContributionDoctorCheckGroups(context, { fs, process }),
    });

    const frontendErrors = reports
      .filter((r) => r.pluginName === 'frontend')
      .flatMap((r) => r.checks)
      .filter((c) => c.status === 'error');
    const mountErrors = reports
      .filter((r) => r.pluginName === 'sample-ptr')
      .flatMap((r) => r.checks)
      .filter((c) => c.status === 'error');
    assertEquals(frontendErrors.length, 0, JSON.stringify(frontendErrors));
    assertEquals(mountErrors.length, 1, JSON.stringify(mountErrors));
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-7: Collision attribution blames colliding mounts, never sortedPlugins[0]
// ---------------------------------------------------------------------------

Deno.test('P3-7: basePath and route collisions in diagnose mode attribute to the colliding mounts, not sortedPlugins[0]', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-collide-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const cleanPkg = await writeLocalPluginPackage(join(root, 'pkg-aaa'), {
      packageName: '@acme/plugin-aaa',
      extraFiles: { 'view.ts': 'export const v = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'aaa',
        base: '/aaa',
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
    const collideB = await writeLocalPluginPackage(join(root, 'pkg-bbb'), {
      packageName: '@acme/plugin-bbb',
      extraFiles: { 'view.ts': 'export const v = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'bbb',
        base: '/shared',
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
    const collideC = await writeLocalPluginPackage(join(root, 'pkg-ccc'), {
      packageName: '@acme/plugin-ccc',
      extraFiles: { 'view.ts': 'export const v = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts' },
      frontendSource: `export default {
        contract: { family: 'app', major: 1 },
        pluginKind: 'ccc',
        base: '/shared',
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
      dirName: 'aaa-clean',
      installationId: 'aaa-clean',
      mountId: 'aaa-clean',
      packageName: '@acme/plugin-aaa',
      packageRoot: cleanPkg,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'bbb-collide',
      installationId: 'bbb-collide',
      mountId: 'bbb-collide',
      packageName: '@acme/plugin-bbb',
      packageRoot: collideB,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'ccc-collide',
      installationId: 'ccc-collide',
      mountId: 'ccc-collide',
      packageName: '@acme/plugin-ccc',
      packageRoot: collideC,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, true);
    assertStringIncludes(result.output, 'aaa-clean\thealthy\tfrontend:contributions');
    assertEquals(result.output.includes('aaa-clean\terror'), false, result.output);
    assertStringIncludes(
      result.output,
      'bbb-collide\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "bbb-collide"',
    );
    assertStringIncludes(
      result.output,
      'ccc-collide\terror\tfrontend:contribution:load-failure\tload-failure quarantine: mountId "ccc-collide"',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-9: staging-residue is a warning (not error) per RFC 0005 §10 D-6
// ---------------------------------------------------------------------------

Deno.test('P3-9: staging-residue reports warning (not error) and does not fail a healthy project', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-staging-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    await emitAppFrontendRegistry({ projectRoot }, { fs, process });
    await emitDevtoolsRegistry({ projectRoot }, { fs, process });

    await Deno.mkdir(join(projectRoot, DEFAULT_STAGING_PARENT_DIR, 'app-cafe'), {
      recursive: true,
    });
    await Deno.mkdir(join(projectRoot, DEFAULT_STAGING_PARENT_DIR, 'devtools-deadbeef'), {
      recursive: true,
    });

    const result = await runDoctorOutput(projectRoot);
    assertEquals(result.failed, false, result.output);
    assertStringIncludes(
      result.output,
      'workspace:contributions\twarning\tfrontend:staging-residue',
    );
    assertStringIncludes(
      result.output,
      'workspace:contributions\twarning\tdevtools:staging-residue',
    );
    assertEquals(result.output.includes('\terror\tdevtools:staging-residue'), false, result.output);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-10: cosmetic fixes (family check name, family-scoped handshake, subject collision, summary dedup)
// ---------------------------------------------------------------------------

Deno.test('P3-10: family-scoped handshake, devtools rejected-envelope check name, non-colliding workspace subject, and deduplicated summary', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-cosmetic-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    // 1. Mount literally named "contributions" with app/v1 + devtools/v2 (window-mismatch) + rejected devtools envelope.
    const wmPkg = await writeLocalPluginPackage(join(root, 'pkg-wm'), {
      packageName: '@acme/plugin-wm',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: `export default [
        {
          contract: { family: 'app', major: 1 },
          pluginKind: 'wm',
          contributions: [{
            kind: 'route',
            id: 'home',
            apiMajor: 1,
            title: 'Home',
            routePattern: '/home',
            loaderExport: './view',
          }],
        },
        {
          contract: { family: 'devtools', major: 2 },
          pluginKind: 'wm',
          contributions: [{
            kind: 'panel',
            id: 'inspect',
            apiMajor: 1,
            title: 'Inspect',
            zone: 'plugin.detail/v1',
            viewExport: './panel',
          }],
        },
        {
          contract: { family: 'devtools', major: 'bad-major' },
          pluginKind: 'wm',
          contributions: [],
        },
      ];\n`,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'contributions',
      installationId: 'contributions',
      mountId: 'contributions',
      packageName: '@acme/plugin-wm',
      packageRoot: wmPkg,
    });
    // Also place an orphan file under .netscript/generated/app so workspace subject emits a row too.
    await Deno.mkdir(join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR), { recursive: true });
    await Deno.writeTextFile(
      join(projectRoot, DEFAULT_APP_FRONTEND_TARGET_DIR, 'orphan.ts'),
      'export const orphan = 1;\n',
    );
    await Deno.mkdir(join(projectRoot, DEFAULT_DEVTOOLS_TARGET_DIR), { recursive: true });

    const lines: string[] = [];
    const command = createDoctorPluginCommand({
      resolveProjectRoot: () => Promise.resolve(projectRoot),
      print: (line) => lines.push(line),
      diagnosticEvidence: () => NOOP_EVIDENCE,
      doctor: async (input) => {
        const fs = new DenoFileSystem();
        const process = new DenoProcess();
        const base = await doctorPlugin(input, {
          fs,
          process,
          loadConfig: () => Promise.resolve(EMPTY_CONFIG),
          resolveContributionExtraChecks: (context) =>
            collectContributionDoctorCheckGroups(context, { fs, process }),
        });
        // Add a second error report with the same pluginName "contributions" to test summary dedup.
        return [
          ...base,
          {
            pluginName: 'contributions',
            status: 'error',
            checks: [{
              id: 'manifest-resolution',
              title: 'Manifest resolved',
              status: 'error',
              message: 'synthetic duplicate pluginName error',
            }],
          },
        ];
      },
    });
    let failed = false;
    try {
      await command.parse(['--project-root', projectRoot]);
    } catch {
      failed = true;
    }
    const output = lines.join('\n');
    assertEquals(failed, true);
    // Healthy app row must ONLY cite app@1, NOT devtools@2!
    assertStringIncludes(
      output,
      'contributions\thealthy\tfrontend:contributions\tmountId "contributions" (@acme/plugin-wm): 1 contribution(s) valid; handshake app@1 accepted.',
    );
    assertEquals(output.includes('devtools@2 accepted'), false, output);
    // Rejected devtools envelope must use devtools:contribution:load-failure (not frontend:).
    assertStringIncludes(output, 'contributions\terror\tdevtools:contribution:load-failure');
    // Workspace generated-output row uses non-mountId-shaped subject workspace:contributions.
    assertStringIncludes(output, 'workspace:contributions\terror\tfrontend:generated-output');
    // Summary deduplicates repeated "contributions" pluginName.
    const summaryLine = lines.find((line) => line.startsWith('Plugin doctor failed:')) ?? '';
    assertNotEquals(summaryLine, '');
    assertEquals(
      summaryLine.includes('contributions, contributions'),
      false,
      summaryLine,
    );
    const occurrences = summaryLine.split('contributions').length - 1;
    // "contributions" appears once in "contributions" and once in "workspace:contributions" (2 total), never 3.
    assertEquals(occurrences, 2, summaryLine);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P2-1d: resolveSafely isolates arbitrary per-plugin throws; PathContainmentError still propagates
// ---------------------------------------------------------------------------

Deno.test('P2-1d: resolveSafely isolates arbitrary per-plugin throws into mountId load-failure quarantine while resolvers still propagate PathContainmentError', async () => {
  const fakePlugin = (mountId: string): LoadedPluginEnvelopes => ({
    identity: {
      packageName: `@acme/plugin-${mountId}`,
      pluginKind: mountId,
      installationId: mountId,
      mountId,
    },
    declared: {
      installationId: mountId,
      packageName: `@acme/plugin-${mountId}`,
      manifestPath: `/project/plugins/${mountId}/scaffold.plugin.json`,
      pointer: { export: './frontend', framework: 'fresh' },
      installation: {
        installationId: mountId,
        mountId,
        packageName: `@acme/plugin-${mountId}`,
        version: '1.0.0',
        source: `/pkg-${mountId}`,
      },
    },
    entrypointSpecifier: `file:///pkg-${mountId}/frontend.ts`,
    envelopes: [],
  });

  const emitted: { readonly subject: string; readonly name: string; readonly message: string }[] =
    [];
  const result = await resolveSafely(
    'devtools',
    [fakePlugin('healthy'), fakePlugin('exploding')],
    (plugins) => {
      if (plugins.some((entry) => entry.identity.mountId === 'exploding')) {
        return Promise.reject(new Error('unexpected shape explosion'));
      }
      return Promise.resolve({ okMounts: plugins.map((entry) => entry.identity.mountId) });
    },
    (subject, check) => {
      emitted.push({ subject, name: check.name, message: check.message ?? '' });
    },
  );
  assertEquals(result.plan?.okMounts, ['healthy']);
  assertEquals(emitted.length, 1);
  assertEquals(emitted[0]!.subject, 'exploding');
  assertEquals(emitted[0]!.name, 'devtools:contribution:load-failure');
  assertStringIncludes(emitted[0]!.message, 'load-failure quarantine: mountId "exploding"');
  assertStringIncludes(emitted[0]!.message, 'unexpected shape explosion');

  // Verify PathContainmentError still propagates out of both resolvers in diagnose mode.
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-contain-prop-' });
  const projectRoot = join(root, 'project');
  const pkgRoot = join(root, 'pkg-sym');
  const outsideFile = join(root, 'outside.ts');
  try {
    await writeProjectBase(projectRoot);
    await Deno.writeTextFile(outsideFile, 'export const secret = 1;\n');
    const realPkg = await writeLocalPluginPackage(pkgRoot, {
      packageName: '@acme/plugin-sym',
      exportsMap: { './frontend': './frontend.ts', './view': './escape.ts' },
      frontendSource: `export default [
        {
          contract: { family: 'app', major: 1 },
          pluginKind: 'sym',
          contributions: [{
            kind: 'route',
            id: 'r',
            apiMajor: 1,
            title: 'R',
            routePattern: '/r',
            loaderExport: './view',
          }],
        },
        {
          contract: { family: 'devtools', major: 1 },
          pluginKind: 'sym',
          contributions: [{
            kind: 'panel',
            id: 'p',
            apiMajor: 1,
            title: 'P',
            zone: 'plugin.detail/v1',
            viewExport: './view',
          }],
        },
      ];\n`,
    });
    await Deno.symlink(outsideFile, join(pkgRoot, 'escape.ts'));
    await installManifestRecord(projectRoot, {
      dirName: 'sym',
      installationId: 'sym',
      mountId: 'sym',
      packageName: '@acme/plugin-sym',
      packageRoot: realPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    const discovered = await discoverInstalledFrontendEnvelopes(projectRoot, { fs, process });
    await assertRejects(
      () => resolveAppFrontendPlan(discovered.plugins, { resolveMode: 'diagnose' }, fs),
      PathContainmentError,
    );
    await assertRejects(
      () => resolveDevToolsPlan(discovered.plugins, { resolveMode: 'diagnose' }, fs),
      PathContainmentError,
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-6c: single probe per pointer across handshake cache + contribution checks
// ---------------------------------------------------------------------------

Deno.test('P3-6c: createPluginDoctorDependencies probes each installed frontend pointer only once per doctor run', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-single-probe-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });
    const fs = new DenoFileSystem();
    const process = new DenoProcess();
    let probeCalls = 0;
    const bundle = createPluginDoctorDependencies({
      fs,
      process,
      loadConfig: () => Promise.resolve(EMPTY_CONFIG),
      appHostInspector: { inspect: () => Promise.resolve({ status: 'not-running' }) },
      generatePluginRegistries: () => Promise.resolve([]),
      frontendHandshakeDependencies: {
        cache: new ContainedFrontendHandshakeCacheStore(),
        readInstalledManifests: (r) => readInstalledInstallerManifests(r, fs),
        resolveModule: resolveInstalledFrontendModule,
        probe: (r, target, resolution) => probeFrontendModule(r, target, process, { resolution }),
      },
      probeModule: (r, target) => {
        probeCalls += 1;
        return probeFrontendModule(r, target, process, {
          resolution: 'cached-only',
          timeoutMs: ENVELOPE_PROBE_TIMEOUT_MS,
          maxOutputBytes: ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
        });
      },
    });
    const reports = await bundle.doctor({ projectRoot });
    assertEquals(probeCalls, 1);
    assertEquals(reports.some((report) => report.pluginName === 'sample-ok'), true);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-8: L8 read-only enforced structurally by createReadOnlyFileSystemPort
// ---------------------------------------------------------------------------

Deno.test('P3-8: createReadOnlyFileSystemPort rejects every mutating method and collector performs zero writes', async () => {
  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-ro-fs-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });

    const realFs = new DenoFileSystem();
    const roFs = createReadOnlyFileSystemPort(realFs);
    await assertRejects(
      () => roFs.writeFile(join(projectRoot, 'x.txt'), 'nope'),
      Error,
      DOCTOR_READ_ONLY_ERROR,
    );
    await assertRejects(
      () => roFs.createDir(join(projectRoot, 'new-dir')),
      Error,
      DOCTOR_READ_ONLY_ERROR,
    );
    await assertRejects(
      () => roFs.remove(join(projectRoot, 'appsettings.json')),
      Error,
      DOCTOR_READ_ONLY_ERROR,
    );
    await assertRejects(
      () => roFs.copy(join(projectRoot, 'appsettings.json'), join(projectRoot, 'copy.json')),
      Error,
      DOCTOR_READ_ONLY_ERROR,
    );
    await assertRejects(
      () => roFs.removeEntry!(join(projectRoot, 'appsettings.json')),
      Error,
      DOCTOR_READ_ONLY_ERROR,
    );

    const poisonMutation = (): Promise<never> => {
      throw new Error('UNEXPECTED_UNDERLYING_WRITE');
    };
    const poisonFs: FileSystemPort = {
      readFile: (p) => realFs.readFile(p),
      exists: (p) => realFs.exists(p),
      stat: (p) => realFs.stat(p),
      readDir: (p) => realFs.readDir(p),
      walk: (d) => realFs.walk(d),
      physicalPath: (p) => realFs.physicalPath(p),
      lstat: (p) => realFs.lstat(p),
      writeFile: poisonMutation,
      createDir: poisonMutation,
      remove: poisonMutation,
      copy: poisonMutation,
      removeEntry: poisonMutation,
    };
    const context = await createReadOnlyDoctorContext(projectRoot, poisonFs);
    const groups = await collectContributionDoctorCheckGroups(context, {
      fs: poisonFs,
      process: new DenoProcess(),
    });
    assertEquals(groups.some((group) => group.subject === 'sample-ok'), true);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});

// ---------------------------------------------------------------------------
// P3-11: doctor probe timeout/output budget aligns with generator (15 s / 2 MiB)
// ---------------------------------------------------------------------------

Deno.test('P3-11: doctor probe budget matches generator constants (15_000 ms / 2 MiB)', async () => {
  assertEquals(ENVELOPE_PROBE_TIMEOUT_MS, 15_000);
  assertEquals(ENVELOPE_PROBE_MAX_OUTPUT_BYTES, 2 * 1024 * 1024);

  const root = await Deno.makeTempDir({ prefix: 'ns-doc-r2-budget-' });
  const projectRoot = join(root, 'project');
  try {
    await writeProjectBase(projectRoot);
    const okPkg = await writeLocalPluginPackage(join(root, 'pkg-ok'), {
      packageName: '@acme/plugin-ok',
      extraFiles: { 'view.ts': 'export const v = 1;\n', 'panel.ts': 'export const p = 1;\n' },
      exportsMap: { './frontend': './frontend.ts', './view': './view.ts', './panel': './panel.ts' },
      frontendSource: HEALTHY_DUAL_SOURCE,
    });
    await installManifestRecord(projectRoot, {
      dirName: 'sample-ok',
      installationId: 'sample-ok',
      mountId: 'sample-ok',
      packageName: '@acme/plugin-ok',
      packageRoot: okPkg,
    });

    const realProcess = new DenoProcess();
    const observedTimeouts: (number | undefined)[] = [];
    const spyingProcess: ProcessPort = {
      exec: (command, args, opts) => {
        observedTimeouts.push(opts?.timeoutMs);
        return realProcess.exec(command, args, opts);
      },
    };
    const fs = new DenoFileSystem();
    const context = await createReadOnlyDoctorContext(projectRoot, fs);
    await collectContributionDoctorCheckGroups(context, { fs, process: spyingProcess });
    assertEquals(observedTimeouts.length > 0, true);
    assertEquals(observedTimeouts.includes(15_000), true, JSON.stringify(observedTimeouts));
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => undefined);
  }
});
