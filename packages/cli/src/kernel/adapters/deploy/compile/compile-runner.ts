import { isNitroEntry } from '../../../constants/deploy.ts';
import { outputText } from '../../../presentation/output/default-output.ts';
/** Run deno compile for one or more single-binary targets (OS-generic). */
import { dirname, join, resolve } from '@std/path';
import {
  DEFAULT_BUNDLE_EXTERNAL_IMPORTS,
  DEFAULT_COMPILE_TIMEOUT_MS,
} from '../../../constants/windows.ts';
import type {
  BuildResult,
  CompileResult,
  CompileTarget,
} from '../../../domain/deploy/compile-target.ts';
import { buildCompileConfig } from './compile-config.ts';
import { bundleTarget } from './compile-bundler.ts';
import { formatSize } from './compile-format.ts';
import { binaryExtensionForTarget, defaultCompileTarget } from './compile-platform.ts';
import { type CompileRuntimeProfile, resolveV8Profile } from './compile-profiles.ts';
import { resolveTargetWorkerIncludes } from './compile-worker-includes.ts';
import { formatV8CompileArg } from '../../windows/runtime/v8-profiles.ts';
import { PACKAGED_INSTALLATION_SECRET_FILE } from '../../../domain/deploy/packaged-installation-credential.ts';
import { installationSecretPermissions } from '../../secrets/installation-secret-file.ts';

// ============================================================================
// SINGLE TARGET COMPILATION
// ============================================================================

/**
 * Options for a single compilation run.
 */
export interface CompileOptions {
  /** Project root (used as cwd and for resolving relative entrypoints) */
  projectRoot: string;
  /** Output directory for .exe files */
  binDir: string;
  /** Compile target triple. Defaults to DEFAULT_COMPILE_TARGET. */
  target?: string;
  /** Per-service compile timeout in ms. Defaults to DEFAULT_COMPILE_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Verbose deno output */
  verbose?: boolean;
  /** Pre-built compile config JSON (from buildCompileConfig). If omitted, built lazily. */
  compileConfigContent?: string;
  /** Packages to externalize during bundle. Defaults to DEFAULT_BUNDLE_EXTERNAL. */
  bundleExternal?: readonly string[];
  /** npm specifier rewrites for externalized packages. Defaults to DEFAULT_BUNDLE_EXTERNAL_IMPORTS. */
  bundleExternalImports?: Record<string, string>;
  /** Per-service bundle timeout in ms. Defaults to DEFAULT_BUNDLE_TIMEOUT_MS. */
  bundleTimeoutMs?: number;
  /**
   * Runtime V8 profile selector (`'auto'` selects `'linux-container'` for Linux
   * triples and `'windows-service'` for Windows triples).
   */
  profile?: CompileRuntimeProfile;
  /** Explicit container memory ceiling in MiB for dynamic cgroup V8 heap sizing. */
  containerMemoryMb?: number;
  /** Explicit container memory ceiling in bytes (primarily for deterministic testing). */
  containerMemoryBytes?: number | null;
  /** Skip `deno bundle` and pass `--cached-only` to `deno compile` to prevent registry fetches. */
  cachedOnly?: boolean;
  /** Fail instead of falling back to direct unbundled `deno compile` if bundling fails or is skipped for safety. */
  requireBundle?: boolean;
  /** An isolated single-service tree with a verified lock and pre-resolved includes. */
  service?: {
    readonly runtimeConfig: string;
    readonly bundle: boolean;
    readonly declaredWorkers: boolean;
    readonly workerBundles: ReadonlyMap<string, string>;
    readonly unstableNet: boolean;
    readonly env: Record<string, string>;
    readonly profile: ReturnType<typeof resolveV8Profile>;
  };
}

/**
 * Compile a single target to a standalone binary (`deno compile`).
 *
 * Uses a two-step pipeline:
 *   1. `deno bundle --platform=deno` — tree-shakes npm packages into a single
 *      JS file, eliminating unused code (e.g. non-PostgreSQL Prisma WASM engines).
 *      Falls back to direct compile unless `options.requireBundle` is `true`.
 *   2. Auto-populates `target.include` with declared Web Worker entrypoints so
 *      compiled binaries can spawn `plugins/workers` and `cluster` isolates.
 *   3. `deno compile` — compiles the bundle (or raw entrypoint as fallback)
 *      with OS/container-appropriate V8 flags and `--minimum-dependency-age=0`.
 */
export async function compileTarget(
  target: CompileTarget,
  options: CompileOptions,
): Promise<CompileResult> {
  const startTime = performance.now();
  const arch = options.target ?? defaultCompileTarget();
  const outputPath = join(
    options.binDir,
    `${target.name}${binaryExtensionForTarget(arch)}`,
  );
  const entrypointPath = join(options.projectRoot, target.entrypoint);
  const v8Profile = options.service?.profile ?? resolveV8Profile(target, {
    targetTriple: arch,
    profile: options.profile,
    containerMemoryMb: options.containerMemoryMb,
    containerMemoryBytes: options.containerMemoryBytes,
  });
  const timeoutMs = options.timeoutMs ?? DEFAULT_COMPILE_TIMEOUT_MS;
  const compileConfigFilename = `.compile-${target.name}.json`;
  const nitro = target.type === 'app' && isNitroEntry(target.entrypoint);
  const compileRoot = nitro ? dirname(dirname(entrypointPath)) : options.projectRoot;
  const compileConfigPath = join(compileRoot, compileConfigFilename);
  let ownsConfig = !nitro;
  let compileEntrypoint = entrypointPath;
  let bundlePath: string | undefined;
  let wasmEngines: string[] = [];

  const cleanup = async () => {
    if (bundlePath) {
      try {
        await Deno.remove(bundlePath);
      } catch { /* ignore */ }
    }
    // Clean up temp compile config (written by bundleTarget or Step 2)
    try {
      if (ownsConfig) await Deno.remove(compileConfigPath);
    } catch { /* ignore if not present */ }
  };

  if (options.cachedOnly && options.requireBundle) {
    return {
      name: target.name,
      success: false,
      outputPath,
      sizeBytes: 0,
      durationMs: performance.now() - startTime,
      error:
        'requireBundle cannot be combined with cachedOnly because deno bundle does not support --cached-only',
      profile: v8Profile.profile,
      v8Flags: v8Profile.flagsArray,
      bundled: false,
    };
  }

  try {
    // ── Step 1: Bundle (tree-shake npm packages) ────────────────────────────
    const bundleResult = options.service?.bundle === false
      ? { skip: 'explicit --no-bundle', prebuilt: false }
      : await bundleTarget(target, options);

    if ('bundlePath' in bundleResult) {
      compileEntrypoint = bundleResult.bundlePath;
      bundlePath = bundleResult.bundlePath;
      wasmEngines = bundleResult.wasmEngines;
      if (options.verbose) {
        const wasmNote = wasmEngines.length > 0 ? ` (wasm: ${wasmEngines.join(', ')})` : '';
        outputText(`  [bundle] ✓ ${formatSize(bundleResult.bundleSizeBytes)}${wasmNote}`);
      }
    } else if ('skip' in bundleResult) {
      if (options.requireBundle && !bundleResult.prebuilt) {
        return {
          name: target.name,
          success: false,
          outputPath,
          sizeBytes: 0,
          durationMs: performance.now() - startTime,
          error: `Bundle required but skipped: ${bundleResult.skip}`,
          profile: v8Profile.profile,
          v8Flags: v8Profile.flagsArray,
          bundled: false,
        };
      }
      if (options.verbose) {
        outputText(`  [bundle] skipped — ${bundleResult.skip}`);
      }
    } else if (options.requireBundle) {
      return {
        name: target.name,
        success: false,
        outputPath,
        sizeBytes: 0,
        durationMs: performance.now() - startTime,
        error: bundleResult.error,
        profile: v8Profile.profile,
        v8Flags: v8Profile.flagsArray,
        bundled: false,
      };
    } else {
      // Bundle failed — fall back to direct compile (larger binary but still works)
      if (options.verbose) {
        outputText(
          `  [bundle] ✗ ${bundleResult.error} — falling back to direct compile`,
        );
      }
    }

    // ── Step 2: Compile ─────────────────────────────────────────────────────
    // Use the temp compile config (nodeModulesDir: "none") if it was written by
    // bundleTarget(), otherwise fall back to root deno.json.
    // "nodeModulesDir: none" is the key optimisation: it prevents deno compile
    // from embedding the entire node_modules directory (~280 MB) — instead only
    // modules reachable from the bundle entrypoint are included (~85 MB).
    // ── Ensure compile config exists ────────────────────────────────────────
    // bundleTarget() skips pre-built .js and .mjs entrypoints
    // without writing the temp compile config. Write it now so deno compile uses
    // a filtered workspace (no other apps) instead of the root deno.json which
    // pulls all workspace members into the resolution graph.
    const isPrebuiltApp = target.type === 'app' &&
      /\.m?js$/.test(target.entrypoint);
    const configAlreadyExists = await Deno.stat(compileConfigPath).then(
      () => true,
      () => false,
    );

    if (nitro) {
      // The emitted graph owns all dependencies. Never inherit the development workspace or imports.
      try {
        await Deno.writeTextFile(compileConfigPath, JSON.stringify({ nodeModulesDir: 'manual' }), {
          createNew: true,
        });
        ownsConfig = true;
      } catch (error) {
        return {
          name: target.name,
          success: false,
          outputPath,
          sizeBytes: 0,
          durationMs: performance.now() - startTime,
          error: `Cannot create ${compileConfigPath}: ${
            error instanceof Error ? error.message : error
          }`,
          profile: v8Profile.profile,
          v8Flags: v8Profile.flagsArray,
          bundled: false,
        };
      }
    } else if (!options.service && (isPrebuiltApp || !configAlreadyExists)) {
      try {
        const configContent = options.compileConfigContent ??
          (isPrebuiltApp
            ? await buildCompileConfig(
              options.projectRoot,
              [target.workdir],
              options.bundleExternalImports ?? DEFAULT_BUNDLE_EXTERNAL_IMPORTS,
            )
            : await buildCompileConfig(
              options.projectRoot,
              undefined,
              options.bundleExternalImports ?? DEFAULT_BUNDLE_EXTERNAL_IMPORTS,
              target.type === 'app' ? target.workdir : undefined,
            ));
        await Deno.writeTextFile(compileConfigPath, configContent);
      } catch {
        // Fall through — will use deno.json as fallback
      }
    }

    const compileConfigExists = await Deno.stat(compileConfigPath).then(
      () => true,
      () => false,
    );
    const configFlag = options.service
      ? (bundlePath ? options.service.runtimeConfig : 'deno.json')
      : (compileConfigExists ? compileConfigFilename : 'deno.json');

    let resolvedIncludes: string[];
    try {
      // Nitro and single-service staging already trace nested dependencies and worker chunks.
      resolvedIncludes = nitro || options.service
        ? [...(target.include ?? [])]
        : await resolveTargetWorkerIncludes(
        options.projectRoot,
        target,
        configFlag,
        { cachedOnly: options.cachedOnly },
      );
    } catch (error) {
      return {
        name: target.name,
        success: false,
        outputPath,
        sizeBytes: 0,
        durationMs: performance.now() - startTime,
        error: error instanceof Error ? error.message : String(error),
        profile: v8Profile.profile,
        v8Flags: v8Profile.flagsArray,
        bundled: false,
      };
    }
    const includeFlags = resolvedIncludes.flatMap((p) => [
      '--include',
      join(options.projectRoot, p),
    ]);

    const args = [
      'compile',
      `--config=${configFlag}`,
      `--target=${arch}`,
      `--output=${nitro ? resolve(options.projectRoot, outputPath) : outputPath}`,
      // --quiet suppresses the large VFS tree output that can hang the process
      '--quiet',
      // Prevent Deno 2.9.8 24-hour minimum dependency age boot traps during compilation
      ...(nitro
        ? ['--frozen']
        : options.service
        ? [
          '--frozen',
          '--exclude-unused-npm',
          '--no-prompt',
          ...(options.service.unstableNet ? ['--unstable-net'] : []),
        ]
        : ['--minimum-dependency-age=0']),
      ...(nitro || options.cachedOnly ? ['--cached-only'] : []),
      // Bake V8 memory + threading flags into the binary
      formatV8CompileArg(v8Profile),
      // Enable raw import attributes (e.g. scalar.min.js used by some packages)
      '--unstable-raw-imports',
      ...(nitro ? ['--unstable-no-legacy-abort'] : []),
      // Skip the workspace lockfile — using deno.lock embeds ALL workspace npm
      // packages (~280 MB) instead of only those reachable from the entrypoint (~85 MB)
      ...(nitro || options.service ? [] : ['--no-lock']),
      // Skip type-checking for bundles (plain JS) and app-type services
      // (Fresh/Vite use DOM types that fail strict deno compile checking)
      ...(!nitro && (options.service || bundlePath || target.type === 'app') ? ['--no-check'] : []),
      ...includeFlags,
      ...(options.service ? target.permissions : installationSecretPermissions(
        target.permissions,
        target.type === 'app' ? undefined : PACKAGED_INSTALLATION_SECRET_FILE,
      )),
      compileEntrypoint,
    ];

    if (options.verbose) {
      outputText(`  [compile] deno ${args.join(' ')}`);
    }

    const timeoutController = new AbortController();
    const timeoutHandle = setTimeout(() => timeoutController.abort(), timeoutMs);

    try {
      const cmd = new Deno.Command('deno', {
        args,
        ...(options.service && { clearEnv: true, env: options.service.env }),
        cwd: compileRoot,
        stdin: 'null',
        stdout: options.verbose ? 'inherit' : 'piped',
        stderr: 'piped',
        signal: timeoutController.signal,
      });

      const output = await cmd.output();
      clearTimeout(timeoutHandle);

      if (!output.success) {
        const stderr = new TextDecoder().decode(output.stderr).trim();
        return {
          name: target.name,
          success: false,
          outputPath,
          sizeBytes: 0,
          durationMs: performance.now() - startTime,
          error: stderr || 'Compilation failed with non-zero exit code',
          profile: v8Profile.profile,
          v8Flags: v8Profile.flagsArray,
          bundled: Boolean(bundlePath),
          wasmEngines,
          includedPaths: resolvedIncludes,
        };
      }

      let sizeBytes = 0;
      try {
        sizeBytes = (await Deno.stat(outputPath)).size;
      } catch { /* binary may not be at expected path on partial failure */ }

      return {
        name: target.name,
        success: true,
        outputPath,
        sizeBytes,
        durationMs: performance.now() - startTime,
        profile: v8Profile.profile,
        v8Flags: v8Profile.flagsArray,
        bundled: Boolean(bundlePath),
        wasmEngines,
        includedPaths: resolvedIncludes,
      };
    } catch (error) {
      clearTimeout(timeoutHandle);
      const isTimeout = error instanceof DOMException &&
        error.name === 'AbortError';
      return {
        name: target.name,
        success: false,
        outputPath,
        sizeBytes: 0,
        durationMs: performance.now() - startTime,
        error: isTimeout
          ? `Timed out after ${timeoutMs}ms`
          : (error instanceof Error ? error.message : String(error)),
      };
    }
  } finally {
    await cleanup();
  }
}

// ============================================================================
// BATCH COMPILATION
// ============================================================================

/**
 * Options for compiling multiple targets.
 */
export interface CompileAllOptions extends CompileOptions {
  /** Run compilations in parallel (default: true) */
  parallel?: boolean;
  /** Max concurrent compilations (default: 4) */
  maxConcurrency?: number;
  /** Progress callback: (completed, total, name) => void */
  onProgress?: (completed: number, total: number, name: string) => void;
}

async function compileSequential(
  targets: CompileTarget[],
  options: CompileAllOptions,
): Promise<CompileResult[]> {
  const results: CompileResult[] = [];
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    options.onProgress?.(i, targets.length, target.name);
    results.push(await compileTarget(target, options));
    options.onProgress?.(i + 1, targets.length, target.name);
  }
  return results;
}

async function compileParallel(
  targets: CompileTarget[],
  options: CompileAllOptions,
): Promise<CompileResult[]> {
  const concurrency = options.maxConcurrency ?? 4;
  const results: CompileResult[] = new Array(targets.length);
  let completed = 0;

  for (let i = 0; i < targets.length; i += concurrency) {
    const chunk = targets.slice(i, i + concurrency);
    const chunkResults = await Promise.all(
      chunk.map(async (target, chunkIdx) => {
        const result = await compileTarget(target, options);
        completed++;
        options.onProgress?.(completed, targets.length, target.name);
        return { index: i + chunkIdx, result };
      }),
    );
    for (const { index, result } of chunkResults) {
      results[index] = result;
    }
  }

  return results;
}

/**
 * Compile all targets and return aggregated results.
 */
export async function compileAll(
  targets: CompileTarget[],
  options: CompileAllOptions,
): Promise<BuildResult> {
  const startTime = performance.now();
  await Deno.mkdir(options.binDir, { recursive: true });

  const compilations = options.parallel !== false && targets.length > 1
    ? await compileParallel(targets, options)
    : await compileSequential(targets, options);

  const errors = compilations
    .filter((r) => !r.success)
    .map((r) => `${r.name}: ${r.error ?? 'unknown error'}`);

  return {
    success: errors.length === 0,
    outputDir: options.binDir,
    compilations,
    durationMs: performance.now() - startTime,
    errors,
  };
}
