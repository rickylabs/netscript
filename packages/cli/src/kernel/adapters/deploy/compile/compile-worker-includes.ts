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

import {
  dirname,
  fromFileUrl,
  isAbsolute,
  normalize,
  relative,
  resolve,
  toFileUrl,
} from '@std/path';
import type { CompileTarget } from '../../../domain/deploy/compile-target.ts';
import { type JsToken, tokenizeJs } from './compile-bundle-sourcemap.ts';

const MAX_SCANNED_MODULES = 20_000;

const LOCAL_MODULE_EXTENSIONS = /\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/i;
const PLAIN_WORKER_EXTENSIONS = /\.(?:[cm]?ts|[cm]?js)$/i;

const IMPORT_STATEMENT_STOP_KEYWORDS = new Set([
  'function',
  'class',
  'const',
  'let',
  'var',
  'interface',
  'enum',
  'declare',
  'abstract',
  'import',
  'export',
]);

const PRISMA_WASM_ENGINE_PATTERN =
  /query_compiler_(?:bg|fast_build)_?(postgresql|mysql|sqlite|sqlserver|cockroachdb)\b/gi;

interface DenoInfoJson {
  readonly modules?: ReadonlyArray<{
    readonly specifier?: string;
    readonly local?: string;
    readonly mediaType?: string;
    readonly error?: string;
  }>;
}

interface DenoInfoScanResult {
  readonly localPaths: string[];
  readonly unresolvedRemoteHttpSpecs: string[];
  readonly hasErrors: boolean;
}

async function runDenoInfoJson(
  resolvedRoot: string,
  entrypointAbs: string,
  configPath: string | undefined,
  allowRemote: boolean,
): Promise<DenoInfoScanResult | null> {
  const args = allowRemote
    ? [
      'info',
      '--json',
      '--no-lock',
      '--no-npm',
      '--allow-import',
      '--min-dep-age=0',
      ...(configPath ? [`--config=${configPath}`] : []),
      toFileUrl(entrypointAbs).href,
    ]
    : [
      'info',
      '--json',
      '--no-lock',
      '--no-remote',
      '--no-npm',
      ...(configPath ? [`--config=${configPath}`] : []),
      toFileUrl(entrypointAbs).href,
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
    if (!output.success) return null;
    const parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as DenoInfoJson;
    if (!Array.isArray(parsed.modules)) return null;
    const localPaths: string[] = [];
    const unresolvedRemoteHttpSpecs: string[] = [];
    let hasErrors = false;
    for (const mod of parsed.modules) {
      if (typeof mod.error === 'string') {
        hasErrors = true;
        if (typeof mod.specifier === 'string' && /^https?:\/\//i.test(mod.specifier)) {
          unresolvedRemoteHttpSpecs.push(mod.specifier);
        }
      }
      if (
        typeof mod.local === 'string' &&
        typeof mod.specifier === 'string' &&
        mod.specifier.startsWith('file://') &&
        mod.mediaType !== 'Json'
      ) {
        localPaths.push(resolve(mod.local));
      }
    }
    return { localPaths, unresolvedRemoteHttpSpecs, hasErrors };
  } catch {
    return null;
  }
}

async function runCachedOnlyDependencyProbe(
  resolvedRoot: string,
  targetSpec: string,
  label: string,
  configPath?: string,
): Promise<void> {
  const cmd = new Deno.Command('deno', {
    args: [
      'test',
      '--no-lock',
      '--cached-only',
      '--no-run',
      '--no-check',
      '--allow-import',
      '--unstable-raw-imports',
      '--min-dep-age=0',
      ...(configPath ? [`--config=${configPath}`] : []),
      targetSpec,
    ],
    cwd: resolvedRoot,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  });
  const output = await cmd.output();
  if (!output.success) {
    const stderr = new TextDecoder().decode(output.stderr).trim();
    throw new Error(
      `Cached-only compilation failed for ${label}: ${stderr || 'uncached dependency'}`,
    );
  }
}

async function verifyCachedModuleDependencies(
  resolvedRoot: string,
  moduleAbs: string,
  unresolvedRemoteHttpSpecs: readonly string[],
  configPath?: string,
): Promise<void> {
  const label = toProjectRelativePosix(resolvedRoot, moduleAbs) ?? moduleAbs;
  await runCachedOnlyDependencyProbe(resolvedRoot, toFileUrl(moduleAbs).href, label, configPath);

  if (unresolvedRemoteHttpSpecs.length === 0) return;

  const tempDir = await Deno.makeTempDir({ prefix: 'netscript-cached-check-' });
  try {
    const probePath = resolve(tempDir, 'probe.ts');
    const importsSource = unresolvedRemoteHttpSpecs
      .map((spec) => `import ${JSON.stringify(spec)};\n`)
      .join('');
    await Deno.writeTextFile(probePath, importsSource);
    await runCachedOnlyDependencyProbe(resolvedRoot, probePath, label, configPath);
  } finally {
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
  }
}

async function discoverLocalModulesViaDenoInfo(
  resolvedRoot: string,
  entrypointAbs: string,
  configPath?: string,
  cachedOnly = false,
): Promise<string[]> {
  const offline = await runDenoInfoJson(resolvedRoot, entrypointAbs, configPath, false);
  if (!offline) return [];

  if (cachedOnly) {
    if (offline.hasErrors) {
      await verifyCachedModuleDependencies(
        resolvedRoot,
        entrypointAbs,
        offline.unresolvedRemoteHttpSpecs,
        configPath,
      );
    }
    if (offline.unresolvedRemoteHttpSpecs.length > 0) {
      const warm = await runDenoInfoJson(resolvedRoot, entrypointAbs, configPath, true);
      return warm?.localPaths ?? offline.localPaths;
    }
    return offline.localPaths;
  }

  if (offline.unresolvedRemoteHttpSpecs.length > 0) {
    const online = await runDenoInfoJson(resolvedRoot, entrypointAbs, configPath, true);
    return online?.localPaths ?? offline.localPaths;
  }

  return offline.localPaths;
}

function matchNewUrlImportMetaUrl(tokens: readonly JsToken[], startIdx: number): string | null {
  if (tokens[startIdx - 1]?.text === '.') return null;
  if (
    tokens[startIdx]?.kind !== 'ident' || tokens[startIdx].text !== 'new' ||
    tokens[startIdx + 1]?.kind !== 'ident' || tokens[startIdx + 1].text !== 'URL' ||
    tokens[startIdx + 2]?.kind !== 'punct' || tokens[startIdx + 2].text !== '('
  ) {
    return null;
  }
  const specTok = tokens[startIdx + 3];
  if (!specTok || (specTok.kind !== 'string' && specTok.kind !== 'template-plain')) {
    return null;
  }
  if (
    tokens[startIdx + 4]?.kind !== 'punct' || tokens[startIdx + 4].text !== ',' ||
    tokens[startIdx + 5]?.kind !== 'ident' || tokens[startIdx + 5].text !== 'import' ||
    tokens[startIdx + 6]?.kind !== 'punct' || tokens[startIdx + 6].text !== '.' ||
    tokens[startIdx + 7]?.kind !== 'ident' || tokens[startIdx + 7].text !== 'meta' ||
    tokens[startIdx + 8]?.kind !== 'punct' || tokens[startIdx + 8].text !== '.' ||
    tokens[startIdx + 9]?.kind !== 'ident' || tokens[startIdx + 9].text !== 'url'
  ) {
    return null;
  }
  const closeTok = tokens[startIdx + 10];
  const afterComma = tokens[startIdx + 11];
  const hasValidClose = (closeTok?.kind === 'punct' && closeTok.text === ')') ||
    (closeTok?.kind === 'punct' && closeTok.text === ',' &&
      afterComma?.kind === 'punct' && afterComma.text === ')');
  return hasValidClose ? specTok.value : null;
}

function extractStaticImportSpec(tokens: readonly JsToken[], startIdx: number): string | null {
  const kw = tokens[startIdx];
  if (kw.kind !== 'ident' || (kw.text !== 'import' && kw.text !== 'export')) {
    return null;
  }
  if (tokens[startIdx - 1]?.text === '.') return null;

  const next = tokens[startIdx + 1];
  if (!next) return null;
  if (kw.text === 'import') {
    if (next.kind === 'punct' && (next.text === '(' || next.text === '.')) {
      return null;
    }
    if (next.kind === 'string') {
      return next.value;
    }
  }

  let braceDepth = 0;
  for (let m = startIdx + 1; m < tokens.length; m += 1) {
    const tok = tokens[m];
    if (tok.kind === 'punct') {
      if (tok.text === ';') return null;
      if (tok.text === '{') {
        braceDepth += 1;
        continue;
      }
      if (tok.text === '}') {
        if (braceDepth === 0) return null;
        braceDepth -= 1;
        continue;
      }
      if (braceDepth === 0 && (tok.text === '=' || tok.text === '(')) {
        return null;
      }
      continue;
    }
    if (braceDepth !== 0 || tok.kind !== 'ident') continue;
    if (IMPORT_STATEMENT_STOP_KEYWORDS.has(tok.text)) return null;
    if (tok.text === 'from' && tokens[m + 1]?.kind === 'string') {
      return tokens[m + 1].value;
    }
  }
  return null;
}

async function transpileJsxModuleToJs(
  resolvedRoot: string,
  filePath: string,
): Promise<string | null> {
  try {
    const cmd = new Deno.Command('deno', {
      args: [
        'bundle',
        '--platform=deno',
        '--packages=external',
        '--inline-imports=false',
        '--no-lock',
        '--no-remote',
        '--no-npm',
        '--no-check',
        '--no-config',
        toFileUrl(filePath).href,
      ],
      cwd: resolvedRoot,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'null',
    });
    const output = await cmd.output();
    if (!output.success) return null;
    return new TextDecoder().decode(output.stdout);
  } catch {
    return null;
  }
}

function extractModuleReferences(
  source: string,
  isJsxFallback: boolean,
): {
  readonly localImports: readonly string[];
  readonly urlWorkerSpecs: readonly string[];
  readonly stringWorkerSpecs: readonly string[];
} {
  const tokens = tokenizeJs(source, isJsxFallback ? { jsx: true } : undefined);
  const localImports: string[] = [];
  const urlWorkerSpecs: string[] = [];
  const stringWorkerSpecs: string[] = [];

  for (let k = 0; k < tokens.length; k += 1) {
    const tok = tokens[k];
    if (tok.kind !== 'ident') continue;

    if ((tok.text === 'import' || tok.text === 'export') && tokens[k - 1]?.text !== '.') {
      const staticSpec = extractStaticImportSpec(tokens, k);
      if (staticSpec) {
        localImports.push(staticSpec);
        continue;
      }
      if (
        tok.text === 'import' &&
        tokens[k + 1]?.kind === 'punct' &&
        tokens[k + 1].text === '(' &&
        (tokens[k + 2]?.kind === 'string' || tokens[k + 2]?.kind === 'template-plain') &&
        tokens[k + 3]?.kind === 'punct' &&
        (tokens[k + 3].text === ')' || tokens[k + 3].text === ',')
      ) {
        localImports.push(tokens[k + 2].value);
        continue;
      }
    }

    if (
      tok.text === 'new' &&
      tokens[k - 1]?.text !== '.' &&
      tokens[k + 1]?.kind === 'ident' &&
      tokens[k + 1].text === 'Worker' &&
      tokens[k + 2]?.kind === 'punct' &&
      tokens[k + 2].text === '('
    ) {
      const spec = matchNewUrlImportMetaUrl(tokens, k + 3);
      if (spec !== null) urlWorkerSpecs.push(spec);
      continue;
    }

    if (
      tok.text === 'workerUrl' &&
      tokens[k - 1]?.text !== '.' &&
      tokens[k + 1]?.kind === 'punct' &&
      tokens[k + 1].text === ':'
    ) {
      const urlSpec = matchNewUrlImportMetaUrl(tokens, k + 2);
      if (urlSpec !== null) {
        urlWorkerSpecs.push(urlSpec);
        continue;
      }
      const lit = tokens[k + 2];
      if (lit && (lit.kind === 'string' || lit.kind === 'template-plain')) {
        stringWorkerSpecs.push(lit.value);
      }
    }
  }

  return { localImports, urlWorkerSpecs, stringWorkerSpecs };
}

function resolveFileUrlSpec(rawSpec: string, baseFilePath: string): string | null {
  try {
    const resolved = new URL(rawSpec, toFileUrl(baseFilePath));
    if (resolved.protocol !== 'file:') return null;
    return fromFileUrl(resolved);
  } catch {
    return null;
  }
}

async function readAndExtractModuleReferences(
  resolvedRoot: string,
  filePath: string,
): Promise<ReturnType<typeof extractModuleReferences> | null> {
  if (/\.[jt]sx$/i.test(filePath)) {
    const transpiled = await transpileJsxModuleToJs(resolvedRoot, filePath);
    if (transpiled !== null) {
      return extractModuleReferences(transpiled, false);
    }
  }
  try {
    const rawSource = await Deno.readTextFile(filePath);
    return extractModuleReferences(rawSource, /\.[jt]sx$/i.test(filePath));
  } catch {
    return null;
  }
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

async function hasRelativeImportMapRules(
  resolvedRoot: string,
  configPath?: string,
): Promise<boolean> {
  const candidates = configPath
    ? [isAbsolute(configPath) ? normalize(configPath) : resolve(resolvedRoot, configPath)]
    : [resolve(resolvedRoot, 'deno.json'), resolve(resolvedRoot, 'deno.jsonc')];

  for (const candidate of candidates) {
    let raw: string;
    try {
      raw = await Deno.readTextFile(candidate);
    } catch {
      continue;
    }
    if (candidate.endsWith('.jsonc')) return true;
    try {
      const parsed = JSON.parse(raw) as {
        readonly importMap?: unknown;
        readonly scopes?: unknown;
        readonly imports?: Record<string, unknown>;
      };
      if (typeof parsed.importMap === 'string' && parsed.importMap.trim().length > 0) {
        return true;
      }
      if (
        parsed.scopes &&
        typeof parsed.scopes === 'object' &&
        !Array.isArray(parsed.scopes) &&
        Object.keys(parsed.scopes).length > 0
      ) {
        return true;
      }
      if (parsed.imports && typeof parsed.imports === 'object' && !Array.isArray(parsed.imports)) {
        for (const key of Object.keys(parsed.imports)) {
          if (key.startsWith('./') || key.startsWith('../') || key.startsWith('/')) {
            return true;
          }
        }
      }
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Resolve explicit `workerEntrypoints` and static `new Worker(new URL(...))` /
 * `workerUrl` references reachable across local imports and transitive workers
 * from `target.entrypoint`.
 *
 * Returns projectRoot-relative POSIX paths for existing files, merged cleanly
 * with `target.include` without duplicates.
 */
export async function resolveTargetWorkerIncludes(
  projectRoot: string,
  target: Pick<CompileTarget, 'entrypoint' | 'workdir' | 'include' | 'workerEntrypoints'>,
  configPath?: string,
  options?: { readonly maxScannedModules?: number; readonly cachedOnly?: boolean },
): Promise<string[]> {
  const resolvedRoot = resolve(projectRoot);
  const entrypointAbs = resolve(resolvedRoot, target.entrypoint);
  const maxScannedModules = options?.maxScannedModules ?? MAX_SCANNED_MODULES;
  const cachedOnly = Boolean(options?.cachedOnly);
  const configHasRelativeImportMap = await hasRelativeImportMapRules(resolvedRoot, configPath);
  const discovered: string[] = [];
  const seen = new Set<string>();
  const visitedModules = new Set<string>();
  const seenModules = new Set<string>();
  const knownViaDenoInfo = new Set<string>();
  const primaryQueue: string[] = [];
  const includeDirQueue: string[] = [];
  let scanLimitExceeded = false;

  const enqueueModule = (abs: string, targetQueue: string[] = primaryQueue): void => {
    const resolved = resolve(abs);
    if (!LOCAL_MODULE_EXTENSIONS.test(resolved) || seenModules.has(resolved)) {
      return;
    }
    if (resolved !== entrypointAbs && !toProjectRelativePosix(resolvedRoot, resolved)) {
      return;
    }
    if (seenModules.size >= maxScannedModules) {
      scanLimitExceeded = true;
      return;
    }
    seenModules.add(resolved);
    targetQueue.push(resolved);
  };

  const addExistingWorkerFile = async (
    abs: string,
    targetQueue: string[] = primaryQueue,
  ): Promise<boolean> => {
    if (!(await fileExists(abs))) return false;
    const rel = toProjectRelativePosix(resolvedRoot, abs);
    if (rel && !seen.has(rel)) {
      seen.add(rel);
      discovered.push(rel);
    }
    enqueueModule(abs, targetQueue);
    return true;
  };

  const tryExactPathSpec = async (rawPath: string, baseDir: string): Promise<boolean> => {
    const trimmed = rawPath.trim();
    if (!trimmed) return false;
    const hasScheme = !isAbsolute(trimmed) && /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
    if (hasScheme) return false;
    const exactAbs = isAbsolute(trimmed) ? normalize(trimmed) : resolve(baseDir, trimmed);
    return await addExistingWorkerFile(exactAbs, primaryQueue);
  };

  const tryStrippedPathSpec = async (rawPath: string, baseDir: string): Promise<boolean> => {
    const trimmed = rawPath.trim();
    const cleanRaw = trimmed.split('?')[0].split('#')[0];
    if (
      !cleanRaw ||
      cleanRaw === trimmed ||
      !LOCAL_MODULE_EXTENSIONS.test(cleanRaw) ||
      (!isAbsolute(cleanRaw) && /^[a-z][a-z0-9+.-]*:/i.test(cleanRaw))
    ) {
      return false;
    }
    const abs = isAbsolute(cleanRaw) ? normalize(cleanRaw) : resolve(baseDir, cleanRaw);
    return await addExistingWorkerFile(abs, primaryQueue);
  };

  const visitedDirs = new Set<string>();
  const walkIncludeDirectory = async (dirAbs: string): Promise<void> => {
    const dirStack: string[] = [dirAbs];
    while (dirStack.length > 0 && !scanLimitExceeded) {
      const currentDir = dirStack.pop()!;
      const realDir = await Deno.realPath(currentDir).catch(() => currentDir);
      if (visitedDirs.has(realDir)) continue;
      visitedDirs.add(realDir);

      try {
        for await (const entry of Deno.readDir(currentDir)) {
          if (scanLimitExceeded) break;
          if (
            entry.name === '.git' ||
            entry.name === 'node_modules' ||
            /^\.bundle-.*\.js$/.test(entry.name)
          ) {
            continue;
          }
          const entryAbs = resolve(currentDir, entry.name);
          if (entry.isFile) {
            enqueueModule(entryAbs, includeDirQueue);
          } else if (entry.isDirectory) {
            dirStack.push(entryAbs);
          } else if (entry.isSymlink) {
            const targetStat = await Deno.stat(entryAbs).catch(() => null);
            if (targetStat?.isFile) {
              enqueueModule(entryAbs, includeDirQueue);
            } else if (targetStat?.isDirectory) {
              dirStack.push(entryAbs);
            }
          }
        }
      } catch {
        // Ignore unreadable include subdirectories cleanly.
      }
    }
  };

  const includeDirRoots: string[] = [];
  for (const explicit of target.include ?? []) {
    const normalized = explicit.replaceAll('\\', '/').replace(/^\.\//, '');
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      discovered.push(normalized);
    }
    if (!normalized) continue;
    const explicitAbs = resolve(resolvedRoot, normalized);
    const stat = await Deno.stat(explicitAbs).catch(() => null);
    if (stat?.isFile) {
      enqueueModule(explicitAbs, primaryQueue);
    } else if (stat?.isDirectory) {
      includeDirRoots.push(resolve(explicitAbs));
    }
  }

  const workdirAbs = resolve(resolvedRoot, target.workdir);
  for (const declared of target.workerEntrypoints ?? []) {
    const preferWorkdir = declared.startsWith('./') || declared.startsWith('../');
    const bases = workdirAbs !== resolvedRoot
      ? (preferWorkdir ? [workdirAbs, resolvedRoot] : [resolvedRoot, workdirAbs])
      : [resolvedRoot];

    let resolvedExact = false;
    for (const base of bases) {
      if (await tryExactPathSpec(declared, base)) {
        resolvedExact = true;
        break;
      }
    }
    if (resolvedExact) continue;

    for (const base of bases) {
      if (await tryStrippedPathSpec(declared, base)) {
        break;
      }
    }
  }

  enqueueModule(entrypointAbs, primaryQueue);

  const drainQueue = async (activeQueue: string[]): Promise<void> => {
    while (activeQueue.length > 0) {
      if (visitedModules.size >= maxScannedModules) {
        scanLimitExceeded = true;
        break;
      }
      const file = activeQueue.shift()!;
      if (visitedModules.has(file)) continue;
      visitedModules.add(file);

      const refs = await readAndExtractModuleReferences(resolvedRoot, file);
      if (!refs) continue;

      let needsDenoInfo = file === entrypointAbs;
      for (const spec of refs.localImports) {
        const trimmed = spec.trim();
        if (/^(?:\.{1,2}\/|file:(?!\/\/)\.{1,2}\/)/i.test(trimmed)) {
          const nextAbs = resolveFileUrlSpec(trimmed, file);
          if (
            !configHasRelativeImportMap &&
            nextAbs &&
            LOCAL_MODULE_EXTENSIONS.test(nextAbs) &&
            await fileExists(nextAbs)
          ) {
            enqueueModule(nextAbs, activeQueue);
          } else {
            needsDenoInfo = true;
          }
        } else if (!/^(?:data:|blob:)/i.test(trimmed)) {
          needsDenoInfo = true;
        }
      }

      if (needsDenoInfo && !knownViaDenoInfo.has(file)) {
        knownViaDenoInfo.add(file);
        const denoInfoModules = await discoverLocalModulesViaDenoInfo(
          resolvedRoot,
          file,
          configPath,
          cachedOnly,
        );
        for (const modPath of denoInfoModules) {
          knownViaDenoInfo.add(modPath);
          enqueueModule(modPath, activeQueue);
        }
      }

      for (const urlSpec of refs.urlWorkerSpecs) {
        const abs = resolveFileUrlSpec(urlSpec, file);
        if (abs) await addExistingWorkerFile(abs, activeQueue);
      }

      for (const strSpec of refs.stringWorkerSpecs) {
        const trimmed = strSpec.trim();
        if (!(trimmed.startsWith('./') || trimmed.startsWith('../'))) continue;
        if (
          PLAIN_WORKER_EXTENSIONS.test(trimmed) &&
          await addExistingWorkerFile(resolve(dirname(file), trimmed), activeQueue)
        ) {
          continue;
        }
        const cleanRaw = trimmed.split('?')[0].split('#')[0];
        if (
          cleanRaw !== trimmed &&
          PLAIN_WORKER_EXTENSIONS.test(cleanRaw) &&
          await addExistingWorkerFile(resolve(dirname(file), cleanRaw), activeQueue)
        ) {
          continue;
        }
        if (trimmed.includes('%')) {
          const urlAbs = resolveFileUrlSpec(trimmed, file);
          if (urlAbs && PLAIN_WORKER_EXTENSIONS.test(urlAbs)) {
            await addExistingWorkerFile(urlAbs, activeQueue);
          }
        }
      }
    }
  };

  await drainQueue(primaryQueue);
  for (const dirAbs of includeDirRoots) {
    if (scanLimitExceeded) break;
    await walkIncludeDirectory(dirAbs);
  }
  if (!scanLimitExceeded) {
    await drainQueue(includeDirQueue);
  }

  if (scanLimitExceeded || primaryQueue.length > 0 || includeDirQueue.length > 0) {
    throw new Error(
      `Worker include discovery exceeded scan limit of ${maxScannedModules} modules; narrow target.include or list workerEntrypoints explicitly`,
    );
  }

  return discovered;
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
