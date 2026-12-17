import { basename, dirname, join, resolve } from '@std/path';
import { parse } from '@std/jsonc';
import type { ServiceArtifact, ServiceCompileInput } from '../../../ports/service-compiler-port.ts';
import { bundleTarget } from '../compile/compile-bundler.ts';
import { type CompileOptions, compileTarget } from '../compile/compile-runner.ts';
import { binaryExtensionForTarget, defaultCompileTarget } from '../compile/compile-platform.ts';
import { type ResolvedV8Profile, resolveV8Profile } from '../compile/compile-profiles.ts';
import { compilerEnvironment, localPath, requireFile, stageServiceGraph } from './service-graph.ts';
import { prepareServiceLock, type ServiceConfig } from './service-lock.ts';

/** A deployment target is never inferred from a profile or the build host's cgroup. */
export function serviceProfile(
  target: string,
  profile: ServiceCompileInput['profile'],
  limit?: number,
): ResolvedV8Profile {
  const linux = /^(?:x86_64|aarch64)-unknown-linux-gnu$/.test(target);
  const windows = /^(?:x86_64|aarch64)-pc-windows-msvc$/.test(target);
  const mac = /^(?:x86_64|aarch64)-apple-darwin$/.test(target);
  if (!linux && !windows && !mac) throw new Error(`Unsupported Deno --target ${target}`);
  if ((profile === 'linux-container' && !linux) || (profile === 'windows-service' && !windows)) {
    throw new Error(`--profile ${profile} is incompatible with --target ${target}`);
  }
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)) {
    throw new Error('--max-old-space-size requires a positive integer in MiB');
  }
  // Darwin has no service-specific preset. In auto mode use the portable
  // old-space-only flag set, without the Windows service threading flags.
  const resolved = resolveV8Profile({ type: 'service' }, {
    targetTriple: target,
    profile: mac ? 'linux-container' : profile,
    containerMemoryBytes: null,
    maxOldSpaceMbOverride: limit,
  });
  if (!windows || limit === undefined) return resolved;
  const flagsArray = resolved.flagsArray.map((flag) =>
    flag.startsWith('--max-old-space-size=') ? `--max-old-space-size=${limit}` : flag
  );
  return { ...resolved, maxOldSpaceMB: limit, flagsArray, flags: flagsArray.join(' ') };
}

async function readProject(root: string) {
  const config = await Deno.stat(join(root, 'deno.json')).then(
    () => 'deno.json',
    () => 'deno.jsonc',
  );
  await requireFile(
    root,
    config,
    'Run compile from the directory containing deno.json or deno.jsonc.',
  );
  const settings = parse(await Deno.readTextFile(join(root, config))) as ServiceConfig;
  if (settings.lock === false) {
    throw new Error('Compile requires a frozen Deno lockfile. Enable lock in deno.json.');
  }
  const lock = localPath(
    root,
    typeof settings.lock === 'string'
      ? settings.lock
      : typeof settings.lock === 'object'
      ? settings.lock.path ?? 'deno.lock'
      : 'deno.lock',
  );
  await requireFile(root, lock, 'Run deno install --entrypoint for the service and workers first.');
  return { config, settings, lock, sourceLock: await Deno.readTextFile(join(root, lock)) };
}

async function bundleWorkers(
  workers: Set<string>,
  options: CompileOptions,
  bundles: Map<string, string>,
): Promise<void> {
  for (const entrypoint of workers) {
    const result = await bundleTarget({
      entrypoint,
      type: 'worker',
      workdir: '.',
      name: `worker-${bundles.size}`,
      permissions: [],
    }, options);
    if (!('bundlePath' in result)) {
      throw new Error(
        `Worker bundle failed for ${entrypoint}: ${'error' in result ? result.error : result.skip}`,
      );
    }
    bundles.set(join(options.projectRoot, entrypoint), result.bundlePath);
  }
  // Preserve dynamic worker URLs too. The original module path now imports only its bundle.
  for (const [file, bundle] of bundles) {
    await Deno.writeTextFile(file, `import "./${basename(bundle)}";\n`);
  }
}

/** Compile and publish exactly one executable. All rewrites happen in a private directory. */
export async function compileService(input: ServiceCompileInput): Promise<ServiceArtifact> {
  const target = input.target ?? defaultCompileTarget();
  const profile = serviceProfile(target, input.profile, input.maxOldSpaceSize);
  const root = await Deno.realPath(input.root);
  const project = await readProject(root);
  const entry = localPath(root, input.entry);
  const workers = input.workers.map((file) => localPath(root, file));
  const assets = input.assets.map((file) => localPath(root, file));
  for (const asset of assets) {
    await requireFile(root, asset, 'Check the --include path or generate the asset first.');
    if (/\.[cm]?[jt]sx?$/i.test(asset)) throw new Error(`Use --worker for modules: ${asset}`);
  }
  const dir = await Deno.makeTempDir({ prefix: 'netscript-compile-' });
  try {
    const graph = await stageServiceGraph(
      root,
      dir,
      entry,
      workers,
      project.config,
      project.lock,
      input.unstableNet,
      target,
      input.bundle,
    );
    const reserved = new Set([
      project.config,
      project.lock,
      'deno.json',
      'deno.jsonc',
      'netscript.config.ts',
      'deno.lock',
      'package.json',
    ]);
    for (const asset of assets) {
      if (reserved.has(asset) || /^\.env(?:\.|$)/.test(basename(asset))) {
        throw new Error(`Cannot include build configuration or environment file ${asset}`);
      }
      await Deno.mkdir(dirname(join(dir, asset)), { recursive: true });
      await Deno.copyFile(join(root, asset), join(dir, asset));
    }
    const { externals, runtimeConfig } = await prepareServiceLock(
      dir,
      entry,
      project.settings,
      project.sourceLock,
      graph,
    );
    const extension = binaryExtensionForTarget(target);
    const out = resolve(root, input.out.endsWith(extension) ? input.out : input.out + extension);
    await Deno.mkdir(dirname(out), { recursive: true });
    const path = join(await Deno.realPath(dirname(out)), basename(out));
    for (const file of [...reserved, ...graph.files, ...assets]) {
      if (join(root, file) === path) throw new Error(`Output would overwrite an input: ${file}`);
    }
    // Staging beside the destination keeps rename atomic across mounted filesystems.
    const binDir = await Deno.makeTempDir({ dir: dirname(path), prefix: '.netscript-' });
    try {
      const workerBundles = new Map<string, string>();
      const options: CompileOptions = {
        projectRoot: dir,
        binDir,
        target,
        requireBundle: input.bundle,
        bundleExternal: Object.keys(externals),
        bundleExternalImports: externals,
        service: {
          runtimeConfig,
          workerBundles,
          declaredWorkers: input.workers.length > 0,
          bundle: input.bundle,
          unstableNet: input.unstableNet,
          profile,
          env: compilerEnvironment(input.otel),
        },
      };
      if (input.bundle) await bundleWorkers(graph.workers, options, workerBundles);
      const result = await compileTarget({
        name: 'service',
        type: 'service',
        entrypoint: entry,
        workdir: '.',
        permissions: [...input.permissions],
        include: [
          ...assets,
          ...graph.workers,
          ...Array.from(workerBundles.values(), (file) => localPath(dir, file)),
        ],
      }, options);
      if (!result.success || !result.sizeBytes || result.bundled !== input.bundle) {
        throw new Error(result.error ?? 'No service executable was produced');
      }
      await Deno.rename(result.outputPath, path);
      return {
        path,
        target,
        sizeBytes: result.sizeBytes,
        workers: [...graph.workers],
        diagnostics: graph.diagnostics,
        profile: target.endsWith('-apple-darwin') ? 'auto' : profile.profile,
        maxOldSpaceSize: profile.maxOldSpaceMB,
      };
    } finally {
      await Deno.remove(binDir, { recursive: true });
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}
