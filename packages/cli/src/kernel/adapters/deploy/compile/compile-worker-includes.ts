/**
 * @module deploy/compile/compile-worker-includes
 *
 * Auto-discovers declared Web Worker and `ServeOptions.cluster` worker
 * entrypoints from compile targets so `compileTarget()` automatically populates
 * `target.include` before invoking `deno compile --include ...`.
 *
 * Also inspects bundled JS outputs to verify bundle-first single-engine Prisma
 * WASM tree-shaking (`@prisma/client` query compiler engines).
 */

import { dirname, isAbsolute, normalize, relative, resolve } from '@std/path';
import type { CompileTarget } from '../../../domain/deploy/compile-target.ts';

const WORKER_SPECIFIER_PATTERNS: readonly RegExp[] = [
  /new\s+Worker\s*\(\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
  /workerUrl\s*:\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
  /workerUrl\s*:\s*['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js))['"]/g,
];

const LOCAL_IMPORT_PATTERN =
  /(?:import|export)\s+(?:[^'"]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js))['"]/g;

const PRISMA_WASM_ENGINE_PATTERN =
  /query_compiler_(?:bg|fast_build)_?(postgresql|mysql|sqlite|sqlserver|cockroachdb)\b/gi;

function toProjectRelativePosix(projectRoot: string, absolutePath: string): string | null {
  const rel = normalize(relative(resolve(projectRoot), resolve(absolutePath))).replaceAll(
    '\\',
    '/',
  );
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return null;
  }
  return rel;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const stat = await Deno.stat(path);
    return stat.isFile;
  } catch {
    return false;
  }
}

/**
 * Resolve explicit `workerEntrypoints` and static `new Worker(new URL(...))` /
 * `workerUrl` references reachable from `target.entrypoint` up to 2 local import hops.
 *
 * Returns projectRoot-relative POSIX paths for existing files, merged cleanly
 * with `target.include` without duplicates.
 */
export async function resolveTargetWorkerIncludes(
  projectRoot: string,
  target: Pick<CompileTarget, 'entrypoint' | 'workdir' | 'include' | 'workerEntrypoints'>,
): Promise<string[]> {
  const resolvedRoot = resolve(projectRoot);
  const discovered: string[] = [];
  const seen = new Set<string>();

  const addExistingInclude = async (rawPath: string, baseDir: string): Promise<void> => {
    const cleanRaw = rawPath.split('?')[0].split('#')[0];
    if (!cleanRaw || /^[a-z]+:/i.test(cleanRaw)) return;
    const abs = isAbsolute(cleanRaw) ? normalize(cleanRaw) : resolve(baseDir, cleanRaw);
    if (!(await fileExists(abs))) return;
    const rel = toProjectRelativePosix(resolvedRoot, abs);
    if (rel && !seen.has(rel)) {
      seen.add(rel);
      discovered.push(rel);
    }
  };

  for (const explicit of target.include ?? []) {
    const normalized = explicit.replaceAll('\\', '/').replace(/^\.\//, '');
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      discovered.push(normalized);
    }
  }

  for (const declared of target.workerEntrypoints ?? []) {
    const baseDir = declared.startsWith('./') || declared.startsWith('../')
      ? resolve(resolvedRoot, target.workdir)
      : resolvedRoot;
    await addExistingInclude(declared, baseDir);
  }

  const entrypointAbs = resolve(resolvedRoot, target.entrypoint);
  const visitedModules = new Set<string>();
  const queue: Array<{ readonly file: string; readonly depth: number }> = [
    { file: entrypointAbs, depth: 0 },
  ];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (visitedModules.has(item.file)) continue;
    visitedModules.add(item.file);

    let source: string;
    try {
      source = await Deno.readTextFile(item.file);
    } catch {
      continue;
    }

    const fileDir = dirname(item.file);
    for (const pattern of WORKER_SPECIFIER_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(source)) !== null) {
        await addExistingInclude(match[1], fileDir);
      }
    }

    if (item.depth < 2) {
      LOCAL_IMPORT_PATTERN.lastIndex = 0;
      let importMatch: RegExpExecArray | null;
      while ((importMatch = LOCAL_IMPORT_PATTERN.exec(source)) !== null) {
        const nextAbs = resolve(fileDir, importMatch[1]);
        if (!visitedModules.has(nextAbs) && toProjectRelativePosix(resolvedRoot, nextAbs)) {
          queue.push({ file: nextAbs, depth: item.depth + 1 });
        }
      }
    }
  }

  return discovered;
}

/**
 * Inspect bundled JavaScript output for Prisma WASM engine identifiers so
 * bundle-first builds can verify single-engine tree-shaking cleanly.
 */
export function scanPrismaWasmEngines(bundleContent: string): string[] {
  const found = new Set<string>();
  PRISMA_WASM_ENGINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PRISMA_WASM_ENGINE_PATTERN.exec(bundleContent)) !== null) {
    found.add(match[1].toLowerCase());
  }
  return [...found].sort();
}
