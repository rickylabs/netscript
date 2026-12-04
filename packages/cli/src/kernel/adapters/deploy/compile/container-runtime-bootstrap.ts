/**
 * @module deploy/compile/container-runtime-bootstrap
 *
 * Production Linux container runtime configuration and startup bootstrap helpers.
 *
 * Produces deterministic `--cached-only --minimum-dependency-age=0` container
 * commands and POSIX `/bin/sh` entrypoints that raise soft `RLIMIT_NOFILE`
 * toward `ulimit -Hn` and size V8 `--max-old-space-size` dynamically from
 * Linux cgroup v2 (`memory.max`) or cgroup v1 (`memory.limit_in_bytes`).
 */

import {
  CGROUP_V1_MEMORY_LIMIT_PATH,
  CGROUP_V2_MEMORY_MAX_PATH,
  LINUX_CONTAINER_DEFAULT_V8_HEAP_MB,
} from '../../../constants/linux.ts';
import { computeContainerV8HeapMb } from './compile-profiles.ts';

/** Options for constructing container `deno run` command arguments. */
export interface ContainerDenoRunArgsOptions {
  /** Target script or bundle path relative to working directory. */
  readonly entrypoint: string;
  /** Deno permission flags (defaults to `['-A']`). */
  readonly permissions?: readonly string[];
  /** Disable `--cached-only` only when explicitly overridden. Default: `true`. */
  readonly cachedOnly?: boolean;
  /** Disable `--minimum-dependency-age=0` only when explicitly overridden. Default: `true`. */
  readonly minimumDependencyAgeZero?: boolean;
  /** Include `--unstable-no-legacy-abort` for Deno 2.9 `Deno.serve` cancellation. Default: `true`. */
  readonly unstableNoLegacyAbort?: boolean;
  /** Extra Deno flags (e.g. `--unstable-net`, `--env-file=.env`). */
  readonly extraFlags?: readonly string[];
  /** Script arguments appended after the entrypoint. */
  readonly scriptArgs?: readonly string[];
}

/** Options for rendering a POSIX container startup wrapper script. */
export interface LinuxContainerEntrypointOptions {
  /** Container execution command invoked via `exec` (or `["$binary"]`). */
  readonly execArgs: readonly string[];
  /** Target execution mode; `'compiled'` omits runtime `DENO_V8_FLAGS` because Deno bakes flags at compile time. */
  readonly mode?: 'compiled' | 'source';
  /** Fallback heap MB when cgroup limits are unbounded (default `1024`). */
  readonly defaultHeapMb?: number;
  /** Optional `DENO_V8_FLAGS` extra flags (no `--no-sparkplug`/`--single-threaded`). */
  readonly extraV8Flags?: readonly string[];
  /** Raise soft `RLIMIT_NOFILE` toward hard limit (default `true`). */
  readonly raiseNofile?: boolean;
}

/** Synthesized production container runtime configuration payload. */
export interface LinuxContainerRuntimeConfig {
  /** Recommended container `CMD` vector including cached-only & zero dependency age flags. */
  readonly cmd: readonly string[];
  /** Container runtime config JSON fragment setting `minimumDependencyAge: 0`. */
  readonly denoConfig: {
    readonly nodeModulesDir: 'none';
    readonly minimumDependencyAge: 0;
  };
  /** Precomputed V8 flags string (`--max-old-space-size=...`). */
  readonly v8Flags: string;
  /** POSIX shell bootstrap script raising `ulimit -n` and (in source mode) sizing `DENO_V8_FLAGS`. */
  readonly entrypointScript: string;
}

/**
 * Build production container `deno run` argv with offline-safe startup flags
 * (`--cached-only`, `--minimum-dependency-age=0`, `--unstable-no-legacy-abort`).
 */
export function buildContainerDenoRunArgs(options: ContainerDenoRunArgsOptions): string[] {
  const args: string[] = ['deno', 'run'];
  const perms = options.permissions && options.permissions.length > 0
    ? [...options.permissions]
    : ['-A'];

  if (options.cachedOnly !== false) {
    args.push('--cached-only');
  }
  if (options.minimumDependencyAgeZero !== false) {
    args.push('--minimum-dependency-age=0');
  }
  if (options.unstableNoLegacyAbort !== false) {
    args.push('--unstable-no-legacy-abort');
  }
  if (options.extraFlags) {
    args.push(...options.extraFlags);
  }
  args.push(...perms, options.entrypoint);
  if (options.scriptArgs) {
    args.push(...options.scriptArgs);
  }
  return args;
}

/**
 * Format an argv array as a single-line OCI/Dockerfile `CMD [...]` directive.
 */
export function renderContainerCmdJson(args: readonly string[]): string {
  return JSON.stringify(args);
}

function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

/**
 * Render a POSIX `/bin/sh` container entrypoint script that:
 * 1. Raises soft `RLIMIT_NOFILE` up to `ulimit -Hn` (`ulimit -n`).
 * 2. In source mode (`mode !== 'compiled'`), detects cgroup v2 / v1 memory limits
 *    and exports comma-delimited `DENO_V8_FLAGS="--max-old-space-size=..."`.
 *    (Compiled standalone binaries bake `--v8-flags` at compile time and ignore `DENO_V8_FLAGS`.)
 * 3. `exec`s the compiled binary or container `deno run --cached-only --minimum-dependency-age=0` command.
 */
export function renderLinuxContainerEntrypoint(
  options: LinuxContainerEntrypointOptions,
): string {
  const mode = options.mode ?? 'source';
  const defaultHeapMb = options.defaultHeapMb ?? LINUX_CONTAINER_DEFAULT_V8_HEAP_MB.service;
  const raiseNofile = options.raiseNofile !== false;
  const extraV8 = options.extraV8Flags && options.extraV8Flags.length > 0
    ? `,${options.extraV8Flags.join(',')}`
    : '';
  const quotedExec = options.execArgs.map(shellQuote).join(' ');

  const lines: string[] = [
    '#!/bin/sh',
    'set -eu',
    '',
  ];

  if (raiseNofile) {
    lines.push(
      '# Raise soft RLIMIT_NOFILE toward container hard limit to match deno run parity',
      'HARD_NOFILE="$(ulimit -Hn 2>/dev/null || echo "")"',
      'if [ -n "$HARD_NOFILE" ] && [ "$HARD_NOFILE" != "unlimited" ]; then',
      '  ulimit -n "$HARD_NOFILE" 2>/dev/null || true',
      'elif [ "$HARD_NOFILE" = "unlimited" ]; then',
      '  ulimit -n 1048576 2>/dev/null || ulimit -n 524288 2>/dev/null || true',
      'fi',
      '',
    );
  }

  if (mode === 'compiled') {
    lines.push(
      '# Compiled standalone Deno binaries embed V8 heap flags at compile time',
      '# (`--v8-flags` sized via `--container-memory-mb`) and ignore `DENO_V8_FLAGS` at startup.',
      '',
    );
  } else {
    lines.push(
      '# Dynamically size V8 old-space heap from Linux cgroup memory limits (>=1024 MB on 4 GiB)',
      'detect_cgroup_mem_bytes() {',
      `  if [ -r "${CGROUP_V2_MEMORY_MAX_PATH}" ]; then`,
      `    val="$(cat "${CGROUP_V2_MEMORY_MAX_PATH}" 2>/dev/null || true)"`,
      '    if [ -n "$val" ] && [ "$val" != "max" ]; then echo "$val"; return 0; fi',
      '  fi',
      `  if [ -r "${CGROUP_V1_MEMORY_LIMIT_PATH}" ]; then`,
      `    val="$(cat "${CGROUP_V1_MEMORY_LIMIT_PATH}" 2>/dev/null || true)"`,
      '    if [ -n "$val" ]; then echo "$val"; return 0; fi',
      '  fi',
      '  return 1',
      '}',
      '',
      `HEAP_MB="${defaultHeapMb}"`,
      'MEM_BYTES="$(detect_cgroup_mem_bytes || true)"',
      'if [ -n "$MEM_BYTES" ]; then',
      '  case "$MEM_BYTES" in',
      '    *[!0-9]*|"") ;;',
      '    *)',
      '      # Skip kernel unlimited sentinel values (>= 1 PiB = 1125899906842624)',
      '      if [ "$MEM_BYTES" -gt 0 ] && [ "$MEM_BYTES" -lt 1125899906842624 ]; then',
      '        MEM_MB=$((MEM_BYTES / 1048576))',
      '        if [ "$MEM_MB" -lt 1024 ]; then',
      '          HEAP_MB=$(( (MEM_MB * 60) / 100 ))',
      '          [ "$HEAP_MB" -lt 256 ] && HEAP_MB=256',
      '        else',
      '          HEAP_MB=$(( (MEM_MB * 50) / 100 ))',
      '          [ "$HEAP_MB" -lt 512 ] && HEAP_MB=512',
      '          [ "$HEAP_MB" -gt 4096 ] && HEAP_MB=4096',
      '        fi',
      '      fi',
      '      ;;',
      '  esac',
      'fi',
      '',
      `CGROUP_V8_FLAG="--max-old-space-size=\${HEAP_MB}${extraV8}"`,
      'if [ -n "${DENO_V8_FLAGS:-}" ]; then',
      '  export DENO_V8_FLAGS="${DENO_V8_FLAGS},${CGROUP_V8_FLAG}"',
      'else',
      '  export DENO_V8_FLAGS="${CGROUP_V8_FLAG}"',
      'fi',
      '',
    );
  }

  lines.push(
    `if [ "$#" -gt 0 ]; then`,
    '  exec "$@"',
    'fi',
    `exec ${quotedExec}`,
    '',
  );

  return lines.join('\n');
}

/**
 * Assemble complete container runtime configuration (`CMD`, minimal `deno.json`,
 * V8 flags, and cgroup/nofile entrypoint script).
 */
export function buildLinuxContainerRuntimeConfig(options: {
  readonly mode: 'compiled' | 'source';
  readonly entrypoint: string;
  readonly permissions?: readonly string[];
  readonly containerMemoryMb?: number;
}): LinuxContainerRuntimeConfig {
  const heapMb = computeContainerV8HeapMb('service', {
    containerMemoryMb: options.containerMemoryMb,
  });
  const cmd = options.mode === 'compiled' ? [options.entrypoint] : buildContainerDenoRunArgs({
    entrypoint: options.entrypoint,
    permissions: options.permissions,
  });

  return {
    cmd,
    denoConfig: {
      nodeModulesDir: 'none',
      minimumDependencyAge: 0,
    },
    v8Flags: `--max-old-space-size=${heapMb}`,
    entrypointScript: renderLinuxContainerEntrypoint({
      mode: options.mode,
      execArgs: cmd,
      defaultHeapMb: heapMb,
    }),
  };
}
