/**
 * Read-only app-owned starter drift scanner used by `plugin update`.
 *
 * Reuses the scoped zero-write frontend starter probe when available to compare landed starter
 * files against the current generator output (detecting `upstream-changed`, `missing-provenance`,
 * `local-edit`, `clean`, and version mismatches), and scans every contained workspace application
 * for any additional `@netscript-starter` files without ever writing or overwriting user-owned
 * files.
 *
 * @module
 */

import { relative } from '@std/path';
import {
  artifactText,
  formatStarterWithProvenance,
  inspectStarterDrift,
  parseStarterProvenance,
} from '@netscript/plugin/adapter';
import {
  createPathContainment,
  type PathContainment,
} from '../../../../kernel/application/paths/path-containment.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { compareCodeUnits } from '../../generate/replace-set/replace-set-fs.ts';
import { extractAppRelativeArtifactPath } from './add-plugin-resource.ts';
import type {
  InspectedStarterDrift,
  PluginFrontendStartersProbePort,
  ProbedPluginResourceEmission,
} from './contracts.ts';
import { discoverWorkspaceAppRoots } from './resolve-app-target.ts';

const STARTER_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.css'] as const;
const APP_STARTER_SUBDIRS = ['routes', 'islands', 'components'] as const;
const SKIPPED_DIRS = new Set(['.git', '.netscript', '_fresh', 'node_modules', 'vendor']);

/** Options for {@link inspectPluginStarterDrift}. */
export interface InspectPluginStarterDriftOptions {
  /** Workspace root directory. */
  readonly projectRoot: string;
  /** Published package name of the plugin being updated. */
  readonly packageName: string;
  /** Optional installed plugin identifier used to resolve the plugin in the scoped probe. */
  readonly pluginIdentifier?: string;
  /** Optional updated package version to compare against provenance headers. */
  readonly expectedVersion?: string;
  /** Optional plugin namespace directory (for example `ai`) to scan alongside workspace apps. */
  readonly pluginNamespaceDir?: string;
  /** Optional read-only probe emitting current `target: 'frontend'` starters for comparison. */
  readonly probeFrontendStarters?: PluginFrontendStartersProbePort;
  /** Filesystem port. */
  readonly fs: FileSystemPort;
}

interface ExpectedStarterEntry {
  readonly plugin: string;
  readonly resource: string;
  readonly version: string;
  readonly stampedContent: string;
}

/**
 * Scan workspace applications for app-owned starter files emitted by `packageName` and report
 * whether each file is clean or drifted (`local-edit`, `upstream-changed`, `missing-provenance`)
 * along with header version parity. Never writes or overwrites any file.
 */
export async function inspectPluginStarterDrift(
  options: InspectPluginStarterDriftOptions,
): Promise<readonly InspectedStarterDrift[]> {
  const project = await createPathContainment(options.projectRoot, { fs: options.fs });
  const apps = await discoverWorkspaceAppRoots(project.root.path, options.fs);
  const visitedPaths = new Set<string>();
  const results: InspectedStarterDrift[] = [];
  const expectedByResourceRel = new Map<string, ExpectedStarterEntry>();

  for (const app of apps) {
    if (options.probeFrontendStarters) {
      const emissions = await probeStartersSafely(options.probeFrontendStarters, {
        projectRoot: project.root.path,
        plugin: options.pluginIdentifier ?? options.packageName,
        target: { app: app.app, framework: 'fresh' },
      });
      await inspectProbedEmissionsForApp({
        project,
        app,
        emissions,
        packageName: options.packageName,
        expectedVersion: options.expectedVersion,
        fs: options.fs,
        visitedPaths,
        expectedByResourceRel,
        results,
      });
    }

    for (const subdir of APP_STARTER_SUBDIRS) {
      await scanDirectoryForStarters({
        project,
        containment: app.containment,
        appRoot: app.path,
        relativeDir: subdir,
        packageName: options.packageName,
        expectedVersion: options.expectedVersion,
        expectedByResourceRel,
        fs: options.fs,
        visitedPaths,
        results,
      });
    }
  }

  if (options.pluginNamespaceDir && options.pluginNamespaceDir.trim().length > 0) {
    const namespacePrefix = options.pluginNamespaceDir.trim().replaceAll('\\', '/').replace(
      /\/+$/,
      '',
    );
    let namespaceContainment: PathContainment | undefined;
    try {
      const resolvedNs = await project.resolve(namespacePrefix);
      if (await options.fs.exists(resolvedNs.path)) {
        const nsStat = await options.fs.stat(resolvedNs.path);
        if (nsStat.isDirectory) {
          namespaceContainment = await createPathContainment(resolvedNs.path, { fs: options.fs });
        }
      }
    } catch {
      namespaceContainment = undefined;
    }
    if (namespaceContainment) {
      for (const subdir of APP_STARTER_SUBDIRS) {
        await scanDirectoryForStarters({
          project,
          containment: namespaceContainment,
          appRoot: namespaceContainment.root.path,
          relativeDir: subdir,
          packageName: options.packageName,
          expectedVersion: options.expectedVersion,
          expectedByResourceRel,
          fs: options.fs,
          visitedPaths,
          results,
        });
      }
    }
  }

  return results.sort((left, right) => compareCodeUnits(left.path, right.path));
}

async function probeStartersSafely(
  probe: PluginFrontendStartersProbePort,
  request: {
    readonly projectRoot: string;
    readonly plugin: string;
    readonly target: { readonly app: string; readonly framework: 'fresh' };
  },
): Promise<readonly ProbedPluginResourceEmission[]> {
  try {
    return await probe(request);
  } catch {
    return [];
  }
}

async function inspectProbedEmissionsForApp(options: {
  readonly project: PathContainment;
  readonly app: {
    readonly app: string;
    readonly path: string;
    readonly containment: PathContainment;
  };
  readonly emissions: readonly ProbedPluginResourceEmission[];
  readonly packageName: string;
  readonly expectedVersion?: string;
  readonly fs: FileSystemPort;
  readonly visitedPaths: Set<string>;
  readonly expectedByResourceRel: Map<string, ExpectedStarterEntry>;
  readonly results: InspectedStarterDrift[];
}): Promise<void> {
  for (const emission of options.emissions) {
    if (emission.pluginName !== options.packageName) continue;
    const expectedVersion = options.expectedVersion ?? emission.pluginVersion;
    for (const artifact of emission.artifacts) {
      let appRel: string;
      let contained;
      try {
        appRel = extractAppRelativeArtifactPath(artifact.path, options.app.app, options.app.path);
        contained = await options.app.containment.resolve(appRel);
      } catch {
        continue;
      }

      const stampedContent = await formatStarterWithProvenance(artifactText(artifact), {
        plugin: emission.pluginName,
        resource: emission.resourceName,
        version: emission.pluginVersion,
      });
      const expectedEntry: ExpectedStarterEntry = {
        plugin: emission.pluginName,
        resource: emission.resourceName,
        version: emission.pluginVersion,
        stampedContent,
      };
      options.expectedByResourceRel.set(`${emission.resourceName}:${appRel}`, expectedEntry);

      if (!await options.fs.exists(contained.path)) {
        // Never create absent starter files during `plugin update`.
        continue;
      }
      const linkInfo = options.fs.lstat ? await options.fs.lstat(contained.path) : undefined;
      if (linkInfo?.isSymlink) continue;
      const stat = await options.fs.stat(contained.path);
      if (!stat.isFile) continue;
      if (options.visitedPaths.has(contained.physicalPath)) continue;
      options.visitedPaths.add(contained.physicalPath);

      const content = await options.fs.readFile(contained.path);
      const inspection = await inspectStarterDrift(content, stampedContent);
      const workspaceRel = relative(options.project.root.path, contained.path).replaceAll(
        '\\',
        '/',
      );
      const versionMatches = inspection.provenance !== undefined &&
        (expectedVersion === undefined || inspection.provenance.version === expectedVersion);

      options.results.push({
        path: workspaceRel,
        plugin: inspection.provenance?.plugin ?? emission.pluginName,
        resource: inspection.provenance?.resource ?? emission.resourceName,
        status: inspection.status,
        ...(inspection.status === 'drifted' ? { reason: inspection.reason } : {}),
        ...(inspection.provenance ? { provenance: inspection.provenance } : {}),
        versionMatches,
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      });
    }
  }
}

async function scanDirectoryForStarters(options: {
  readonly project: PathContainment;
  readonly containment: PathContainment;
  readonly appRoot: string;
  readonly relativeDir: string;
  readonly packageName: string;
  readonly expectedVersion?: string;
  readonly expectedByResourceRel: ReadonlyMap<string, ExpectedStarterEntry>;
  readonly fs: FileSystemPort;
  readonly visitedPaths: Set<string>;
  readonly results: InspectedStarterDrift[];
}): Promise<void> {
  let resolvedDir;
  try {
    resolvedDir = await options.containment.resolve(options.relativeDir);
  } catch {
    return;
  }
  if (!await options.fs.exists(resolvedDir.path)) return;
  const dirStat = await options.fs.stat(resolvedDir.path);
  if (!dirStat.isDirectory) return;

  const entries = await options.fs.readDir(resolvedDir.path);
  for (const entry of entries) {
    const childRel = `${options.relativeDir}/${entry.name}`;
    let resolvedChild;
    try {
      resolvedChild = await options.containment.resolve(childRel);
    } catch {
      continue;
    }
    const linkInfo = options.fs.lstat ? await options.fs.lstat(resolvedChild.path) : undefined;
    if (linkInfo?.isSymlink) continue;
    if (entry.isDirectory) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      await scanDirectoryForStarters({
        ...options,
        relativeDir: childRel,
      });
      continue;
    }
    if (!entry.isFile || !STARTER_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      continue;
    }
    if (options.visitedPaths.has(resolvedChild.physicalPath)) continue;
    options.visitedPaths.add(resolvedChild.physicalPath);

    const content = await options.fs.readFile(resolvedChild.path);
    const parsed = parseStarterProvenance(content);
    if (!parsed || parsed.provenance.plugin !== options.packageName) continue;

    const appRel = relative(options.appRoot, resolvedChild.path).replaceAll('\\', '/');
    const matchedExpected = options.expectedByResourceRel.get(
      `${parsed.provenance.resource}:${appRel}`,
    );
    const inspection = await inspectStarterDrift(content, matchedExpected?.stampedContent);
    const workspaceRel = relative(options.project.root.path, resolvedChild.path).replaceAll(
      '\\',
      '/',
    );
    const expectedVersion = options.expectedVersion ?? matchedExpected?.version;
    const versionMatches = expectedVersion === undefined ||
      parsed.provenance.version === expectedVersion;

    options.results.push({
      path: workspaceRel,
      plugin: parsed.provenance.plugin,
      resource: parsed.provenance.resource,
      status: inspection.status,
      ...(inspection.status === 'drifted' ? { reason: inspection.reason } : {}),
      provenance: parsed.provenance,
      versionMatches,
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    });
  }
}
