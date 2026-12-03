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

const WORKER_META_URL_PATTERNS: readonly RegExp[] = [
  /new\s+Worker\s*\(\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
  /workerUrl\s*:\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
];

const WORKER_SPECIFIER_PATTERNS: readonly RegExp[] = [
  ...WORKER_META_URL_PATTERNS,
  /workerUrl\s*:\s*['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js))['"]/g,
];

const LOCAL_IMPORT_PATTERN =
  /(?:import|export)\s+(?:[^'"]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js))['"]/g;

const PRISMA_WASM_ENGINE_PATTERN =
  /query_compiler_(?:bg|fast_build)_?(postgresql|mysql|sqlite|sqlserver|cockroachdb)\b/gi;

/** Cross-directory `new URL(..., import.meta.url)` analysis for a bundled target. */
export interface TargetWorkerUrlAnalysis {
  /** `true` when identical relative specifiers resolve to distinct files across modules. */
  readonly hasCollision: boolean;
  /** Unambiguous `rawSpecifier -> bundle-relative specifier` rewrites needed after bundling. */
  readonly rewrites: ReadonlyMap<string, string>;
}

function matchAllGroup1(source: string, pattern: RegExp): string[] {
  const fresh = new RegExp(pattern.source, pattern.flags);
  const matches: string[] = [];
  for (const match of source.matchAll(fresh)) {
    if (match[1]) matches.push(match[1]);
  }
  return matches;
}

async function scanTargetModuleGraph(
  resolvedRoot: string,
  entrypoint: string,
): Promise<Array<{ readonly fileDir: string; readonly source: string }>> {
  const entrypointAbs = resolve(resolvedRoot, entrypoint);
  const visitedModules = new Set<string>();
  const queue: Array<{ readonly file: string; readonly depth: number }> = [
    { file: entrypointAbs, depth: 0 },
  ];
  const modules: Array<{ readonly fileDir: string; readonly source: string }> = [];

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
    modules.push({ fileDir, source });

    if (item.depth < 2) {
      for (const spec of matchAllGroup1(source, LOCAL_IMPORT_PATTERN)) {
        const nextAbs = resolve(fileDir, spec);
        if (!visitedModules.has(nextAbs) && toProjectRelativePosix(resolvedRoot, nextAbs)) {
          queue.push({ file: nextAbs, depth: item.depth + 1 });
        }
      }
    }
  }

  return modules;
}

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

  const modules = await scanTargetModuleGraph(resolvedRoot, target.entrypoint);
  for (const mod of modules) {
    for (const pattern of WORKER_SPECIFIER_PATTERNS) {
      for (const spec of matchAllGroup1(mod.source, pattern)) {
        await addExistingInclude(spec, mod.fileDir);
      }
    }
  }

  return discovered;
}

/**
 * Analyze `new URL('<specifier>', import.meta.url)` worker references across imported
 * modules relative to `bundleDir` so `bundleTarget()` can rewrite cross-directory
 * literals safely or fall back to direct compilation when ambiguous.
 */
export async function analyzeTargetWorkerUrlReferences(
  projectRoot: string,
  target: Pick<CompileTarget, 'entrypoint'>,
  bundleDir: string,
): Promise<TargetWorkerUrlAnalysis> {
  const resolvedRoot = resolve(projectRoot);
  const resolvedBundleDir = resolve(bundleDir);
  const modules = await scanTargetModuleGraph(resolvedRoot, target.entrypoint);
  const resolvedByRaw = new Map<string, Set<string>>();
  const candidates: Array<{
    readonly raw: string;
    readonly cleanRaw: string;
    readonly absTarget: string;
  }> = [];

  for (const mod of modules) {
    for (const pattern of WORKER_META_URL_PATTERNS) {
      for (const raw of matchAllGroup1(mod.source, pattern)) {
        const cleanRaw = raw.split('?')[0].split('#')[0];
        if (!cleanRaw || /^[a-z]+:/i.test(cleanRaw)) continue;
        const absTarget = isAbsolute(cleanRaw)
          ? normalize(cleanRaw)
          : resolve(mod.fileDir, cleanRaw);
        if (!(await fileExists(absTarget))) continue;
        let targets = resolvedByRaw.get(raw);
        if (!targets) {
          targets = new Set<string>();
          resolvedByRaw.set(raw, targets);
        }
        targets.add(absTarget);
        candidates.push({ raw, cleanRaw, absTarget });
      }
    }
  }

  let hasCollision = false;
  for (const [raw, targets] of resolvedByRaw) {
    if (targets.size > 1) {
      const cleanRaw = raw.split('?')[0].split('#')[0];
      const bundleDefaultAbs = isAbsolute(cleanRaw)
        ? normalize(cleanRaw)
        : resolve(resolvedBundleDir, cleanRaw);
      if ([...targets].some((abs) => abs !== bundleDefaultAbs)) {
        hasCollision = true;
        break;
      }
    }
  }

  const rewrites = new Map<string, string>();
  if (!hasCollision) {
    for (const { raw, cleanRaw, absTarget } of candidates) {
      const bundleDefaultAbs = isAbsolute(cleanRaw)
        ? normalize(cleanRaw)
        : resolve(resolvedBundleDir, cleanRaw);
      if (absTarget === bundleDefaultAbs) continue;
      let rel = relative(resolvedBundleDir, absTarget).replaceAll('\\', '/');
      if (!rel.startsWith('.')) {
        rel = `./${rel}`;
      }
      const suffix = raw.slice(cleanRaw.length);
      rewrites.set(raw, `${rel}${suffix}`);
    }
  }

  return { hasCollision, rewrites };
}

/**
 * Inspect bundled JavaScript output for Prisma WASM engine identifiers so
 * bundle-first builds can verify single-engine tree-shaking cleanly.
 */
export function scanPrismaWasmEngines(bundleContent: string): string[] {
  const found = new Set<string>();
  const fresh = new RegExp(PRISMA_WASM_ENGINE_PATTERN.source, PRISMA_WASM_ENGINE_PATTERN.flags);
  for (const match of bundleContent.matchAll(fresh)) {
    found.add(match[1].toLowerCase());
  }
  return [...found].sort();
}
