/**
 * @module deploy/compile/compile-profiles
 *
 * OS- and workload-aware V8 compilation profiles (`windows-service` vs
 * `linux-container`) plus cgroup v2/v1 container memory heap sizing.
 *
 * Windows services stay byte-compatible with `windows/runtime/v8-profiles.ts`
 * (`--single-threaded`, `--optimize-for-size`, `--no-sparkplug`, small heaps).
 * Linux container binaries drop `--optimize-for-size`, `--no-sparkplug`, and
 * `--single-threaded` and scale `--max-old-space-size` dynamically from cgroup
 * memory limits (`>= 1024 MB` on `4 GiB` containers).
 */

import {
  CGROUP_V1_MEMORY_LIMIT_PATH,
  CGROUP_V2_MEMORY_MAX_PATH,
  LINUX_CONTAINER_DEFAULT_V8_HEAP_MB,
} from '../../../constants/linux.ts';
import type { CompileTarget } from '../../../domain/deploy/compile-target.ts';
import { outputText } from '../../../presentation/output/default-output.ts';
import { getV8Profile, type V8Profile } from '../../windows/runtime/v8-profiles.ts';

/** Requested runtime tuning profile for `netscript compile` / `deploy build`. */
export type CompileRuntimeProfile = 'auto' | 'windows-service' | 'linux-container';

/** Concrete resolved compilation profile mode. */
export type ResolvedCompileProfileMode = 'windows-service' | 'linux-container';

/** V8 profile enriched with the resolved runtime profile mode and optional cgroup limit. */
export interface ResolvedV8Profile extends V8Profile {
  /** Concrete runtime profile applied to the compiled binary. */
  readonly profile: ResolvedCompileProfileMode;
  /** Detected or configured container memory ceiling in MiB, when bounded. */
  readonly containerMemoryMb?: number;
}

/** Options controlling profile resolution and cgroup heap sizing. */
export interface ResolveV8ProfileOptions {
  /** Target triple passed to `deno compile`. */
  readonly targetTriple?: string;
  /** Explicit profile override (`'auto'` selects `'linux-container'` for Linux targets). */
  readonly profile?: CompileRuntimeProfile;
  /** Explicit container memory ceiling in bytes (overrides cgroup filesystem probing). */
  readonly containerMemoryBytes?: number | null;
  /** Explicit container memory ceiling in MiB (overrides cgroup filesystem probing). */
  readonly containerMemoryMb?: number;
  /** Optional custom heap override in MB (from `netscript.config.ts`). */
  readonly maxOldSpaceMbOverride?: number;
}

const CGROUP_UNLIMITED_THRESHOLD_BYTES = 2 ** 50; // >= 1 PiB indicates kernel host unlimited sentinel
const CONTAINER_HEAP_MIN_MB = 512;
const CONTAINER_HEAP_FLOOR_TINY_MB = 256;
const CONTAINER_HEAP_MAX_MB = 4096;

/**
 * Resolve the concrete runtime profile (`windows-service` or `linux-container`)
 * for a target triple and optional user profile override.
 */
export function resolveCompileProfileMode(
  targetTriple: string,
  requested: CompileRuntimeProfile = 'auto',
): ResolvedCompileProfileMode {
  if (requested === 'windows-service' || requested === 'linux-container') {
    return requested;
  }
  return targetTriple.toLowerCase().includes('linux') ? 'linux-container' : 'windows-service';
}

/**
 * Parse a cgroup v2 (`memory.max`) or cgroup v1 (`memory.limit_in_bytes`) value.
 *
 * Returns `null` when the container has no finite limit (`"max"`, empty, invalid,
 * or kernel sentinel `>= 1 PiB`).
 */
export function parseCgroupMemoryLimitBytes(rawValue: string): number | null {
  const trimmed = rawValue.trim().toLowerCase();
  if (!trimmed || trimmed === 'max') return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= CGROUP_UNLIMITED_THRESHOLD_BYTES) {
    return null;
  }
  return parsed;
}

/**
 * Probe Linux cgroup v2 and v1 memory limits cleanly without throwing.
 */
export function readCgroupMemoryLimitBytes(
  readTextFileSync: (path: string) => string = (path) => Deno.readTextFileSync(path),
): number | null {
  for (const path of [CGROUP_V2_MEMORY_MAX_PATH, CGROUP_V1_MEMORY_LIMIT_PATH]) {
    try {
      const limit = parseCgroupMemoryLimitBytes(readTextFileSync(path));
      if (limit !== null) return limit;
    } catch {
      // Try next cgroup path or fall back to default.
    }
  }
  return null;
}

/**
 * Compute V8 `--max-old-space-size` (in MB) for a Linux container workload.
 *
 * When bounded container memory is known (`>= 2 GiB`), targets ~50% of container
 * memory (giving `2048 MB` on `4 GiB` containers and `1024 MB` on `2 GiB`), clamped
 * safely inside `[512, 4096]` MB so V8 leaves room for native sockets, WASM
 * dependencies, and OS buffers. Tiny containers (`< 1024 MiB`) reserve up to 60% floored at 256 MB.
 */
export function computeContainerV8HeapMb(
  type: CompileTarget['type'],
  options?: {
    readonly containerMemoryBytes?: number | null;
    readonly containerMemoryMb?: number;
  },
): number {
  const boundedMb = options?.containerMemoryMb !== undefined &&
      Number.isFinite(options.containerMemoryMb) && options.containerMemoryMb > 0
    ? Math.floor(options.containerMemoryMb)
    : options?.containerMemoryBytes !== undefined && options.containerMemoryBytes !== null &&
        Number.isFinite(options.containerMemoryBytes) && options.containerMemoryBytes > 0
    ? Math.floor(options.containerMemoryBytes / (1024 * 1024))
    : null;

  if (boundedMb === null) {
    return LINUX_CONTAINER_DEFAULT_V8_HEAP_MB[type];
  }

  if (boundedMb < 1024) {
    return Math.max(CONTAINER_HEAP_FLOOR_TINY_MB, Math.floor(boundedMb * 0.6));
  }

  const ratio = type === 'app' ? 0.4 : 0.5;
  const computed = Math.floor(boundedMb * ratio);
  return Math.max(CONTAINER_HEAP_MIN_MB, Math.min(CONTAINER_HEAP_MAX_MB, computed));
}

/**
 * Resolve the full V8 profile for a compile target.
 */
export function resolveV8Profile(
  target: Pick<CompileTarget, 'type'>,
  options?: ResolveV8ProfileOptions,
): ResolvedV8Profile {
  const mode = resolveCompileProfileMode(
    options?.targetTriple ?? Deno.build.target,
    options?.profile,
  );

  if (mode === 'windows-service') {
    const windowsProfile = getV8Profile(target);
    return {
      ...windowsProfile,
      profile: 'windows-service',
    };
  }

  const probedBytes = options?.containerMemoryMb !== undefined
    ? options.containerMemoryMb * 1024 * 1024
    : options?.containerMemoryBytes !== undefined
    ? options.containerMemoryBytes
    : Deno.build.os === 'linux'
    ? readCgroupMemoryLimitBytes()
    : null;

  const containerMemoryMb = options?.containerMemoryMb !== undefined
    ? Math.floor(options.containerMemoryMb)
    : probedBytes !== null
    ? Math.floor(probedBytes / (1024 * 1024))
    : undefined;

  const maxOldSpaceMB = options?.maxOldSpaceMbOverride !== undefined &&
      options.maxOldSpaceMbOverride > 0
    ? Math.floor(options.maxOldSpaceMbOverride)
    : computeContainerV8HeapMb(target.type, {
      containerMemoryBytes: probedBytes,
      containerMemoryMb: options?.containerMemoryMb,
    });

  // Linux container profile intentionally omits --single-threaded, --optimize-for-size,
  // and --no-sparkplug so HTTP servers utilize full Sparkplug JIT and V8 background threads.
  const flagsArray = [`--max-old-space-size=${maxOldSpaceMB}`];

  return {
    profile: 'linux-container',
    type: target.type,
    maxOldSpaceMB,
    containerMemoryMb,
    flags: flagsArray.join(' '),
    flagsArray,
  };
}

/**
 * Print an OS/container-aware V8 memory budget summary for all compile targets.
 */
export function printResolvedV8BudgetSummary(
  targets: readonly CompileTarget[],
  options?: ResolveV8ProfileOptions,
): void {
  outputText('\nV8 Memory Budget:');
  outputText('─'.repeat(50));

  let totalMB = 0;
  for (const target of targets) {
    const resolved = resolveV8Profile(target, options);
    const note = resolved.profile === 'linux-container'
      ? '(linux-container, full JIT)'
      : resolved.type === 'worker'
      ? '(full JIT)'
      : '(no-sparkplug)';
    outputText(
      `  ${target.name.padEnd(20)} ${String(resolved.maxOldSpaceMB).padStart(4)} MB  ${note}`,
    );
    totalMB += resolved.maxOldSpaceMB;
  }

  outputText('─'.repeat(50));
  outputText(`  Total estimate: ${totalMB} MB across ${targets.length} processes`);
  outputText('');
}
