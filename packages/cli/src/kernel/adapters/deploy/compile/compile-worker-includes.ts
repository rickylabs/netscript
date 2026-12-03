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
import { extractExecutableMetaUrlSpecifiers } from './compile-bundle-sourcemap.ts';

const WORKER_META_URL_PATTERNS: readonly RegExp[] = [
  /new\s+Worker\s*\(\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
  /workerUrl\s*:\s*new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g,
];

const WORKER_SPECIFIER_PATTERNS: readonly RegExp[] = [
  ...WORKER_META_URL_PATTERNS,
  /workerUrl\s*:\s*['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js))['"]/g,
];

const ANY_IMPORT_META_URL_PATTERN =
  /new\s+URL\(\s*(['"`])([^'"`$\r\n]+)\1\s*,\s*import\.meta\.url\s*,?\s*\)/g;

const LOCAL_IMPORT_PATTERN =
  /(?:import|export)\s+(?:[^'"]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js|tsx|jsx))['"]/g;

const DYNAMIC_LOCAL_IMPORT_PATTERN =
  /\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+\.(?:[cm]?ts|[cm]?js|tsx|jsx))['"]\s*\)/g;

const MAX_SCANNED_MODULES = 2_000;

const PRISMA_WASM_ENGINE_PATTERN =
  /query_compiler_(?:bg|fast_build)_?(postgresql|mysql|sqlite|sqlserver|cockroachdb)\b/gi;

/** Cross-directory `new URL(..., import.meta.url)` analysis for a bundled target. */
export interface TargetWorkerUrlAnalysis {
  /** `true` when identical relative specifiers resolve to distinct files across modules. */
  readonly hasCollision: boolean;
  /** Unambiguous `rawSpecifier -> bundle-relative specifier` rewrites needed after bundling. */
  readonly rewrites: ReadonlyMap<string, string>;
  /** Count of observed static `new URL(<specifier>, import.meta.url)` occurrences per raw specifier. */
  readonly occurrencesByRaw: ReadonlyMap<string, number>;
}

interface DenoInfoJson {
  readonly modules?: ReadonlyArray<{
    readonly specifier?: string;
    readonly local?: string;
    readonly mediaType?: string;
  }>;
}

function matchAllGroup1(source: string, pattern: RegExp): string[] {
  const fresh = new RegExp(pattern.source, pattern.flags);
  const matches: string[] = [];
  for (const match of source.matchAll(fresh)) {
    if (match[1]) matches.push(match[1]);
  }
  return matches;
}

function matchImportMetaUrlSpecifiers(source: string): string[] {
  const fresh = new RegExp(
    ANY_IMPORT_META_URL_PATTERN.source,
    ANY_IMPORT_META_URL_PATTERN.flags,
  );
  const matches: string[] = [];
  for (const match of source.matchAll(fresh)) {
    if (match[2]) matches.push(match[2]);
  }
  return matches;
}

async function discoverLocalModulesViaDenoInfo(
  resolvedRoot: string,
  entrypointAbs: string,
  configPath?: string,
): Promise<string[]> {
  const args = [
    'info',
    '--json',
    '--no-lock',
    '--no-remote',
    '--no-npm',
    ...(configPath ? [`--config=${configPath}`] : []),
    entrypointAbs,
  ];
  try {
    const cmd = new Deno.Command('deno', {
      args,
      cwd: resolvedRoot,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'null',
    });
    const output = await cmd.output();
    if (!output.success) return [];
    const parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as DenoInfoJson;
    if (!Array.isArray(parsed.modules)) return [];
    const paths: string[] = [];
    for (const mod of parsed.modules) {
      if (
        typeof mod.local === 'string' &&
        typeof mod.specifier === 'string' &&
        mod.specifier.startsWith('file://') &&
        mod.mediaType !== 'Json'
      ) {
        paths.push(resolve(mod.local));
      }
    }
    return paths;
  } catch {
    return [];
  }
}

function skipTemplateSegment(
  source: string,
  startIndex: number,
  braceDepth: number,
  templateResumeDepths: number[],
): number {
  let i = startIndex;
  const len = source.length;
  while (i < len) {
    const tc = source.charCodeAt(i);
    if (tc === 92) {
      i += 2;
    } else if (tc === 96) {
      return i + 1;
    } else if (tc === 36 && i + 1 < len && source.charCodeAt(i + 1) === 123) {
      templateResumeDepths.push(braceDepth);
      return i + 2;
    } else {
      i += 1;
    }
  }
  return i;
}

function stripJsComments(source: string): string {
  const chunks: string[] = [];
  let cursor = 0;
  let i = 0;
  let braceDepth = 0;
  const templateResumeDepths: number[] = [];
  const len = source.length;

  const replaceRangeWithSpaces = (start: number, end: number): void => {
    if (start > cursor) chunks.push(source.slice(cursor, start));
    let replacement = '';
    for (let k = start; k < end; k += 1) {
      const ch = source.charCodeAt(k);
      replacement += ch === 10 || ch === 13 ? source[k] : ' ';
    }
    chunks.push(replacement);
    cursor = end;
  };

  while (i < len) {
    const ch = source.charCodeAt(i);
    if (ch === 39 || ch === 34) {
      i += 1;
      while (i < len) {
        const sc = source.charCodeAt(i);
        if (sc === 92) {
          i += 2;
        } else if (sc === ch || sc === 10 || sc === 13) {
          i += 1;
          break;
        } else {
          i += 1;
        }
      }
      continue;
    }

    if (ch === 96) {
      const prevLen = templateResumeDepths.length;
      i = skipTemplateSegment(source, i + 1, braceDepth, templateResumeDepths);
      if (templateResumeDepths.length > prevLen) {
        braceDepth += 1;
      }
      continue;
    }

    if (ch === 123) {
      braceDepth += 1;
      i += 1;
      continue;
    }

    if (ch === 125) {
      if (braceDepth > 0) braceDepth -= 1;
      if (
        templateResumeDepths.length > 0 &&
        braceDepth === templateResumeDepths[templateResumeDepths.length - 1]
      ) {
        templateResumeDepths.pop();
        const prevLen = templateResumeDepths.length;
        i = skipTemplateSegment(source, i + 1, braceDepth, templateResumeDepths);
        if (templateResumeDepths.length > prevLen) {
          braceDepth += 1;
        }
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === 47 && i + 1 < len) {
      const next = source.charCodeAt(i + 1);
      if (next === 47) {
        let end = i + 2;
        while (end < len && source.charCodeAt(end) !== 10 && source.charCodeAt(end) !== 13) {
          end += 1;
        }
        replaceRangeWithSpaces(i, end);
        i = end;
        continue;
      }
      if (next === 42) {
        let end = i + 2;
        while (
          end + 1 < len && !(source.charCodeAt(end) === 42 && source.charCodeAt(end + 1) === 47)
        ) {
          end += 1;
        }
        end = end + 1 < len ? end + 2 : len;
        replaceRangeWithSpaces(i, end);
        i = end;
        continue;
      }
    }

    i += 1;
  }

  if (cursor === 0) return source;
  if (cursor < len) chunks.push(source.slice(cursor));
  return chunks.join('');
}

async function scanTargetModuleGraph(
  resolvedRoot: string,
  entrypoint: string,
  configPath?: string,
): Promise<Array<{ readonly fileDir: string; readonly source: string; readonly isJsx: boolean }>> {
  const entrypointAbs = resolve(resolvedRoot, entrypoint);
  const denoInfoModules = await discoverLocalModulesViaDenoInfo(
    resolvedRoot,
    entrypointAbs,
    configPath,
  );
  const visitedModules = new Set<string>();
  const queue: string[] = [entrypointAbs, ...denoInfoModules];
  const modules: Array<
    { readonly fileDir: string; readonly source: string; readonly isJsx: boolean }
  > = [];

  while (queue.length > 0 && visitedModules.size < MAX_SCANNED_MODULES) {
    const file = queue.shift()!;
    if (visitedModules.has(file)) continue;
    visitedModules.add(file);

    let rawSource: string;
    try {
      rawSource = await Deno.readTextFile(file);
    } catch {
      continue;
    }

    const fileDir = dirname(file);
    const source = stripJsComments(rawSource);
    const isJsx = /\.[jt]sx$/i.test(file);
    modules.push({ fileDir, source, isJsx });

    for (const pattern of [LOCAL_IMPORT_PATTERN, DYNAMIC_LOCAL_IMPORT_PATTERN]) {
      for (const spec of matchAllGroup1(source, pattern)) {
        const nextAbs = resolve(fileDir, spec);
        if (!visitedModules.has(nextAbs) && toProjectRelativePosix(resolvedRoot, nextAbs)) {
          queue.push(nextAbs);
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
 * `workerUrl` references reachable across local imports from `target.entrypoint`.
 *
 * Returns projectRoot-relative POSIX paths for existing files, merged cleanly
 * with `target.include` without duplicates.
 */
export async function resolveTargetWorkerIncludes(
  projectRoot: string,
  target: Pick<CompileTarget, 'entrypoint' | 'workdir' | 'include' | 'workerEntrypoints'>,
  configPath?: string,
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

  const modules = await scanTargetModuleGraph(resolvedRoot, target.entrypoint, configPath);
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
  configPath?: string,
): Promise<TargetWorkerUrlAnalysis> {
  const resolvedRoot = resolve(projectRoot);
  const resolvedBundleDir = resolve(bundleDir);
  const modules = await scanTargetModuleGraph(resolvedRoot, target.entrypoint, configPath);
  const resolvedByRaw = new Map<string, Set<string>>();
  const occurrencesByRaw = new Map<string, number>();
  const candidates: Array<{
    readonly raw: string;
    readonly cleanRaw: string;
    readonly absTarget: string;
  }> = [];

  for (const mod of modules) {
    const specs = mod.isJsx
      ? matchImportMetaUrlSpecifiers(mod.source)
      : extractExecutableMetaUrlSpecifiers(mod.source);
    for (const raw of specs) {
      const cleanRaw = raw.split('?')[0].split('#')[0];
      if (!cleanRaw || /^[a-z]+:/i.test(cleanRaw)) continue;
      occurrencesByRaw.set(raw, (occurrencesByRaw.get(raw) ?? 0) + 1);
      const absTarget = isAbsolute(cleanRaw) ? normalize(cleanRaw) : resolve(mod.fileDir, cleanRaw);
      let targets = resolvedByRaw.get(raw);
      if (!targets) {
        targets = new Set<string>();
        resolvedByRaw.set(raw, targets);
      }
      targets.add(absTarget);
      if (await fileExists(absTarget)) {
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
      if ((resolvedByRaw.get(raw)?.size ?? 0) !== 1) continue;
      const bundleDefaultAbs = isAbsolute(cleanRaw)
        ? normalize(cleanRaw)
        : resolve(resolvedBundleDir, cleanRaw);
      if (absTarget === bundleDefaultAbs) continue;
      let rel = relative(resolvedBundleDir, absTarget).replaceAll('\\', '/');
      if (rel === '') {
        rel = '.';
      } else if (rel !== '.' && !rel.startsWith('./') && !rel.startsWith('../')) {
        rel = `./${rel}`;
      }
      const suffix = raw.slice(cleanRaw.length);
      rewrites.set(raw, `${rel}${suffix}`);
    }
  }

  return { hasCollision, rewrites, occurrencesByRaw };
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
