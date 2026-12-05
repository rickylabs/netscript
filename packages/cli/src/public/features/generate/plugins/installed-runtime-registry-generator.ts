import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import { basename, dirname, isAbsolute, join, relative } from '@std/path';
import {
  type ContainedPath,
  createPathContainment,
  type PathContainment,
} from '../../../../kernel/application/paths/path-containment.ts';
import {
  discoverInstalledRuntimePackages,
  type InstalledRuntimePackage,
  type InstalledRuntimeRegistryGeneratorDependencies,
  readRuntimeManifest,
  resolveRuntimeManifest,
  type RuntimeRegistryDirectory,
  type RuntimeRegistryGeneratorDeclaration,
  type RuntimeRegistryTarget,
} from './runtime-registry-manifests.ts';
export type {
  FetchRuntimeManifest,
  InstalledRuntimeRegistryGeneratorDependencies,
  RuntimeManifestResponse,
} from './runtime-registry-manifests.ts';
import { DenoGeneratedSourceFormatter } from '../../../../kernel/adapters/runtime/process/deno-generated-source-formatter.ts';
import {
  canonicalizePluginOutputs,
  renderRuntimeRegistryPlan,
} from './plugin-registry-renderer.ts';
import { frozenPluginInspection } from '../../../../kernel/adapters/runtime/process/frozen-plugin-inspection.ts';
import { removeInactivePluginRegistries } from './plugin-registry-writer.ts';
import { prepareConfiguredPluginGraphs } from './configured-plugin-graph-preparation.ts';
import type {
  GeneratedPluginRegistry,
  GenerateInstalledPluginRegistries,
} from './generate-installed-plugin-registries.ts';

/** Create the manifest-driven installed-plugin registry generator. */
export function createInstalledRuntimeRegistryGenerator(
  dependencies: InstalledRuntimeRegistryGeneratorDependencies,
): GenerateInstalledPluginRegistries {
  return async (input) => {
    // Every manifest-declared location below is resolved through the shared containment resolver.
    const project = await createPathContainment(input.projectRoot, { fs: dependencies.fs });
    const packages = await discoverInstalledRuntimePackages(input.projectRoot, dependencies.fs);
    const generated: GeneratedPluginRegistry[] = [];

    const rendered = [];
    const legacy = [];
    const outputOwners = new Set<string>();
    for (const installed of packages) {
      const resolvedManifest = await resolveRuntimeManifest(
        input.projectRoot,
        installed,
        dependencies,
      );
      if (!resolvedManifest) continue;
      const manifest = readRuntimeManifest(resolvedManifest.value, installed.name);
      const generator = manifest.runtimeRegistryGenerator;
      const targets = manifest.runtimeRegistries;
      if (!generator || !targets?.length) continue;
      for (const target of targets) {
        const path = target.registryPath.toLowerCase();
        if (outputOwners.has(path)) throw new Error('Plugin registry producer overlap.');
        outputOwners.add(path);
      }
      if (generator.inspectionProtocol === 2) {
        const files = await renderRuntimeRegistryPlan(
          input.projectRoot,
          installed,
          resolvedManifest,
          manifest,
          input.dryRun ? frozenPluginInspection(dependencies.process) : dependencies.process,
        );
        rendered.push(...files);
        continue;
      }

      const selectedTargets = input.dryRun && generator.inspectionProtocolDeclared
        ? await inspectRuntimeRegistrySources({
          dependencies,
          generator,
          generatorBase: resolvedManifest.generatorBase,
          installed,
          project,
          rawManifest: manifest.raw,
          targets,
        })
        : await Promise.all(targets.map(async (target) => ({
          sourceFiles: await discoverRegistrableSourceFiles(project, target, dependencies.fs),
          target,
        })));
      generated.push(...selectedTargets.map(({ sourceFiles, target }) => ({
        path: target.registryPath,
        plugin: installed.name,
        registrableItems: sourceFiles.length,
        ...(input.dryRun
          ? {
            sourceAuthority: generator.inspectionProtocolDeclared
              ? 'generator' as const
              : 'manifest' as const,
            sourceFiles,
          }
          : {}),
      })));
      if (input.dryRun) continue;

      legacy.push(async () => {
        await runGenerator({
          dependencies,
          installed,
          generator,
          generatorBase: resolvedManifest.generatorBase,
          project,
          rawManifest: manifest.raw,
          targets,
        });
        for (const target of targets) {
          const outputPath = (await project.resolve(target.registryPath)).path;
          if (!await dependencies.fs.exists(outputPath)) {
            throw new Error(
              `Installed plugin "${installed.name}" did not write declared registry ${target.registryPath}.`,
            );
          }
        }
      });
    }
    const canonical = await canonicalizePluginOutputs(
      input.projectRoot,
      rendered,
      new DenoGeneratedSourceFormatter(dependencies.process),
    );
    for (const file of rendered) {
      if (!input.dryRun && file.content === null) continue;
      generated.push({
        path: file.path,
        plugin: file.plugin,
        registrableItems: file.sourceFiles.length,
        ...(input.dryRun
          ? { sourceAuthority: 'generator' as const, sourceFiles: file.sourceFiles }
          : {}),
        ...(file.excludedSourceFiles?.length
          ? { excludedSourceFiles: file.excludedSourceFiles }
          : {}),
      });
    }
    if (!input.dryRun) {
      await removeInactivePluginRegistries(input.projectRoot, rendered, dependencies.fs);
      for (const file of canonical) {
        await dependencies.fs.writeFile((await project.resolve(file.path)).path, file.content);
      }
      for (const write of legacy) await write();
      await prepareConfiguredPluginGraphs(input.projectRoot, dependencies.fs, dependencies.process);
    }

    return generated;
  };
}

async function discoverRegistrableSourceFiles(
  project: PathContainment,
  target: RuntimeRegistryTarget,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const files = new Set(await discoverDirectoryFiles(project, target, fs));
  for (const pluginDir of target.pluginDirs ?? []) {
    for (const file of await discoverDirectoryFiles(project, pluginDir, fs)) {
      files.add(file);
    }
  }
  return [...files].sort((left, right) => left.localeCompare(right));
}

async function discoverDirectoryFiles(
  project: PathContainment,
  directory: RuntimeRegistryDirectory,
  fs: FileSystemPort,
): Promise<readonly string[]> {
  const projectRoot = project.root.path;
  const absolute = (await project.resolve(directory.dir)).path;
  if (!await fs.exists(absolute)) return [];
  const suffixes = directory.fileSuffixes ?? ['.ts'];
  const excluded = new Set(directory.exclude ?? []);
  return (await fs.readDir(absolute))
    .filter((entry) =>
      entry.isFile && !excluded.has(entry.name) &&
      suffixes.some((suffix) => entry.name.endsWith(suffix))
    )
    .map((entry) => normalizeProjectPath(relative(projectRoot, join(absolute, entry.name))));
}

function normalizeProjectPath(path: string): string {
  return path.replaceAll('\\', '/');
}

async function inspectRuntimeRegistrySources(options: {
  readonly dependencies: InstalledRuntimeRegistryGeneratorDependencies;
  readonly generator: RuntimeRegistryGeneratorDeclaration;
  readonly generatorBase: string;
  readonly installed: InstalledRuntimePackage;
  readonly project: PathContainment;
  readonly rawManifest: unknown;
  readonly targets: readonly RuntimeRegistryTarget[];
}): Promise<
  readonly { readonly sourceFiles: readonly string[]; readonly target: RuntimeRegistryTarget }[]
> {
  const projectRoot = options.project.root.path;
  const fail = (reason: string): never => {
    throw new Error(
      `Generator inspection protocol 1 failed for ${options.installed.name}: ${reason}`,
    );
  };
  if (options.generator.inspectionProtocol !== 1) {
    fail('manifest inspectionProtocol must be the integer 1');
  }

  const declaredPaths = new Set<string>();
  for (const target of options.targets) {
    if (!isCanonicalProjectPath(target.registryPath)) {
      fail(`manifest registry path is invalid: ${target.registryPath}`);
    }
    if (declaredPaths.has(target.registryPath)) {
      fail(`manifest declares duplicate registry path: ${target.registryPath}`);
    }
    declaredPaths.add(target.registryPath);
  }

  const config = (await options.project.resolve('deno.json')).path;
  const permissions = await scopedGeneratorPermissions(options.project, []);
  const generatorModule = await resolveGeneratorModule(
    options.generatorBase,
    options.generator.command,
    options.dependencies.fs,
  );
  let result: Awaited<ReturnType<ProcessPort['exec']>>;
  try {
    result = await options.dependencies.process.exec('deno', [
      'run',
      '--config',
      config,
      ...permissions,
      generatorModule,
      '--project-root',
      projectRoot,
      ...(options.generator.args ?? []),
      '--official-samples',
      'false',
      '--inspect',
      '--inspection-protocol',
      '1',
      '--manifest-json',
      JSON.stringify(options.rawManifest),
    ], { cwd: projectRoot });
  } catch (error) {
    throw fail(
      `generator process failed to start: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    fail(`generator exited ${result.code}${detail ? `: ${detail}` : ''}`);
  }

  let value: unknown;
  try {
    value = JSON.parse(result.stdout.trim());
  } catch {
    fail('stdout is not one protocol 1 JSON document');
  }
  const document = readStrictRecord(value, ['inspectionProtocol', 'registries'], 'document', fail);
  if (document.inspectionProtocol !== 1) {
    fail('invalid protocol 1 response: inspectionProtocol must equal 1');
  }
  const registries = Array.isArray(document.registries)
    ? document.registries
    : fail('invalid protocol 1 response: registries must be an array');

  const reported = new Map<string, readonly string[]>();
  for (const [index, rawEntry] of registries.entries()) {
    const entry = readStrictRecord(
      rawEntry,
      ['registryPath', 'sourceFiles'],
      `registries[${index}]`,
      fail,
    );
    const registryPath = typeof entry.registryPath === 'string'
      ? entry.registryPath
      : fail(`invalid protocol 1 response: registryPath is invalid at registries[${index}]`);
    if (!isCanonicalProjectPath(registryPath)) {
      fail(`invalid protocol 1 response: registryPath is invalid at registries[${index}]`);
    }
    if (reported.has(registryPath)) {
      fail(`response duplicated registry path: ${registryPath}`);
    }
    if (!declaredPaths.has(registryPath)) {
      fail(`response declared unknown registry path: ${registryPath}`);
    }
    const sourceFiles = Array.isArray(entry.sourceFiles)
      ? entry.sourceFiles
      : fail(`invalid protocol 1 response: sourceFiles must be an array for ${registryPath}`);

    const sources = new Set<string>();
    for (const source of sourceFiles) {
      const sourcePath = typeof source === 'string'
        ? source
        : fail(`response source path is invalid for ${registryPath}: ${String(source)}`);
      if (!isCanonicalProjectPath(sourcePath)) {
        fail(`response source path is invalid for ${registryPath}: ${sourcePath}`);
      }
      if (sources.has(sourcePath)) {
        fail(`response duplicated source for ${registryPath}: ${sourcePath}`);
      }
      let isRegularFile = false;
      try {
        // A source that escapes the project, including through a link, is an invalid report.
        const absoluteSource = (await options.project.resolve(sourcePath)).path;
        isRegularFile = await options.dependencies.fs.exists(absoluteSource) &&
          (await options.dependencies.fs.stat(absoluteSource)).isFile;
      } catch {
        // Treat a disappearing or unreadable source as an invalid report, preserving fail-closed
        // inspection rather than leaking a filesystem-shaped error through the doctor surface.
      }
      if (!isRegularFile) {
        fail(`response source is not a regular project file for ${registryPath}: ${sourcePath}`);
      }
      sources.add(sourcePath);
    }
    reported.set(registryPath, [...sources].sort((left, right) => left.localeCompare(right)));
  }

  for (const path of declaredPaths) {
    if (!reported.has(path)) fail(`response omitted declared registry path: ${path}`);
  }
  return options.targets.map((target) => ({
    sourceFiles: reported.get(target.registryPath) ?? [],
    target,
  }));
}

function readStrictRecord(
  value: unknown,
  expectedKeys: readonly string[],
  label: string,
  fail: (reason: string) => never,
): Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return fail(`invalid protocol 1 response: ${label} must be an object`);
  }
  const record = Object(value) as Record<string, unknown>;
  const actualKeys = Object.keys(record).sort();
  const expected = [...expectedKeys].sort();
  if (
    actualKeys.length !== expected.length ||
    actualKeys.some((key, index) => key !== expected[index])
  ) {
    return fail(
      `invalid protocol 1 response: ${label} must contain exactly ${expected.join(', ')}`,
    );
  }
  return record;
}

function isCanonicalProjectPath(value: string): boolean {
  if (
    value.length === 0 || value.includes('\\') || value.includes('?') || value.includes('#') ||
    isAbsolute(value) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)
  ) {
    return false;
  }
  return value.split('/').every((segment) =>
    segment.length > 0 && segment !== '.' && segment !== '..'
  );
}

async function resolveGeneratorModule(
  generatorBase: string,
  command: string,
  fs: FileSystemPort,
): Promise<string> {
  if (generatorBase.startsWith('https:')) return new URL(command, generatorBase).href;
  // A local generator must be a module of the plugin package that declares it.
  return (await (await createPathContainment(generatorBase, { fs })).resolve(command)).path;
}

/**
 * Deno flags that confine a plugin-owned generator subprocess (RFC 0005 §9 INV-2, drift D-7).
 *
 * - `--no-prompt`: an access outside the grants fails as `NotCapable` instead of prompting.
 * - `--allow-read=<project root>`: the manifest copy, the declared source directories and the
 *   project configuration a generator loads all live under the project root, and `Deno.cwd()`
 *   (the spawn's cwd is the project root) is itself a read of that directory.
 * - `--allow-write=<registry directories>`: the directory of each declared registry, never the
 *   file alone. The authoring SDK's `LocalProjectFiles.writeTextFile` and the first-party
 *   generators create that directory before writing, and Deno checks write permission on the
 *   directory even when it already exists. `--official-samples false` keeps registries the only
 *   writes.
 *
 * Deno matches grants lexically, so each location is granted as named and at its physical path:
 * `Deno.cwd()` reports the physical directory when the project is reached through a link. Network,
 * environment, subprocess, FFI and system access stay denied by omission. Module loading needs no
 * read grant, so the generator's own package is not granted.
 */
async function scopedGeneratorPermissions(
  project: PathContainment,
  registryPaths: readonly string[],
): Promise<readonly string[]> {
  const flags = ['--no-prompt', `--allow-read=${permissionList([project.root])}`];
  if (registryPaths.length === 0) return flags;
  const directories = await Promise.all(registryPaths.map(async (registryPath) => {
    const output = await project.resolve(registryPath);
    return { path: dirname(output.path), physicalPath: dirname(output.physicalPath) };
  }));
  return [...flags, `--allow-write=${permissionList(directories)}`];
}

function permissionList(locations: readonly ContainedPath[]): string {
  const paths = [...new Set(locations.flatMap(({ path, physicalPath }) => [path, physicalPath]))]
    .sort((left, right) => left.localeCompare(right));
  const unlistable = paths.find((path) => path.includes(','));
  if (unlistable !== undefined) {
    throw new Error(
      `Cannot scope generator permissions to ${unlistable}: Deno permission lists cannot contain a comma.`,
    );
  }
  return paths.join(',');
}

async function runGenerator(options: {
  readonly dependencies: InstalledRuntimeRegistryGeneratorDependencies;
  readonly installed: InstalledRuntimePackage;
  readonly generator: RuntimeRegistryGeneratorDeclaration;
  readonly generatorBase: string;
  readonly project: PathContainment;
  readonly rawManifest: unknown;
  readonly targets: readonly RuntimeRegistryTarget[];
}): Promise<void> {
  const projectRoot = options.project.root.path;
  // Resolve every grant before the first write, so an escaping declaration writes nothing.
  const permissions = await scopedGeneratorPermissions(
    options.project,
    options.targets.map((target) => target.registryPath),
  );
  const config = (await options.project.resolve('deno.json')).path;
  const generatorModule = await resolveGeneratorModule(
    options.generatorBase,
    options.generator.command,
    options.dependencies.fs,
  );
  const manifestPath = (await options.project.resolve(
    `.netscript/.runtime-manifests/${safeName(options.installed.packageName)}.json`,
  )).path;
  await options.dependencies.fs.writeFile(manifestPath, `${JSON.stringify(options.rawManifest)}\n`);
  try {
    const result = await options.dependencies.process.exec('deno', [
      'run',
      '--config',
      config,
      ...permissions,
      generatorModule,
      '--project-root',
      projectRoot,
      '--manifest',
      manifestPath,
      ...(options.generator.args ?? []),
      '--official-samples',
      'false',
    ], { cwd: projectRoot });
    if (result.code !== 0) {
      const detail = result.stderr.trim() || result.stdout.trim();
      throw new Error(
        `Runtime registry generator failed for "${options.installed.name}" (exit ${result.code})${
          detail ? `: ${detail}` : '.'
        }`,
      );
    }
  } finally {
    if (await options.dependencies.fs.exists(manifestPath)) {
      await options.dependencies.fs.remove(manifestPath);
      const parent = dirname(manifestPath);
      if ((await options.dependencies.fs.readDir(parent)).length === 0) {
        await options.dependencies.fs.remove(parent);
      }
    }
  }
}

function safeName(value: string): string {
  return basename(value).replaceAll(/[^a-zA-Z0-9._-]/g, '-');
}
