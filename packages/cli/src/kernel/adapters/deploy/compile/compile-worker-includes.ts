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

import { parse as parseJsonc } from '@std/jsonc';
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

interface ImportReference {
  readonly specifier: string;
  readonly importType?: string;
}

interface RemoteModuleEntry {
  readonly url: string;
  readonly importType?: string;
}

interface ExternalDependencyEntry {
  readonly specifier: string;
  readonly importType?: string;
}

interface NormalizedImportMap {
  readonly imports: ReadonlyArray<readonly [string, string]>;
  readonly scopes: ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, string]>]>;
}

interface DenoInfoDependencyJson {
  readonly specifier?: string;
  readonly code?: {
    readonly specifier?: string;
    readonly error?: string;
  };
  readonly type?: {
    readonly specifier?: string;
    readonly error?: string;
  };
  readonly assertionType?: string;
}

interface DenoInfoModuleJson {
  readonly kind?: string;
  readonly specifier?: string;
  readonly local?: string;
  readonly mediaType?: string;
  readonly error?: string;
  readonly dependencies?: readonly DenoInfoDependencyJson[];
  readonly typesDependency?: {
    readonly specifier?: string;
    readonly dependency?: {
      readonly specifier?: string;
      readonly error?: string;
    };
  };
}

interface DenoInfoJson {
  readonly roots?: readonly string[];
  readonly redirects?: Record<string, string>;
  readonly modules?: readonly DenoInfoModuleJson[];
}

interface ProbeConfigBase {
  readonly imports: Readonly<Record<string, string>>;
  readonly scopes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly catalog?: Readonly<Record<string, string>>;
  readonly unstable: readonly string[];
  readonly compilerOptions?: Readonly<Record<string, unknown>>;
}

interface DenoInfoScanResult {
  readonly localPaths: string[];
  readonly remoteCodeModules: ReadonlyArray<{
    readonly specifier: string;
    readonly local: string;
    readonly mediaType?: string;
  }>;
  readonly dataCodeModules: ReadonlyArray<{
    readonly specifier: string;
    readonly mediaType?: string;
  }>;
  readonly unresolvedRemoteHttpEntries: RemoteModuleEntry[];
  readonly unresolvedRemoteHttpErrors: ReadonlyArray<{
    readonly specifier: string;
    readonly error: string;
  }>;
  readonly unresolvedNonHttpEntries: ExternalDependencyEntry[];
  readonly hasCodeErrors: boolean;
  readonly hasUncategorizedCodeError: boolean;
  readonly hasErrors: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatStaticImportProbe(specifier: string, importType?: string): string {
  return importType
    ? `import ${JSON.stringify(specifier)} with { type: ${JSON.stringify(importType)} };\n`
    : `import ${JSON.stringify(specifier)};\n`;
}

function isNonJsImportType(importType?: string): boolean {
  return typeof importType === 'string' && importType.length > 0 && importType !== 'javascript';
}

function isJsCodeModule(mod: DenoInfoModuleJson): boolean {
  return mod.kind === 'esm' && extensionForDenoMediaType(mod.mediaType) !== null;
}

const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

function stripAnsiEscapes(value: string): string {
  return value.replace(ANSI_ESCAPE_RE, '');
}

let tempInspectSeq = 0;

function neutralizeLeadingDenoLintIgnore(source: string): string {
  if (!source.includes('deno-lint-ignore')) return source;
  const findLineEnd = (fromIdx: number): number => {
    for (let i = fromIdx; i < source.length; i += 1) {
      const code = source.charCodeAt(i);
      if (code === 10 || code === 0x2028 || code === 0x2029) return i + 1;
      if (code === 13) return source.charCodeAt(i + 1) === 10 ? i + 2 : i + 1;
    }
    return source.length;
  };
  let idx = 0;
  if (source.charCodeAt(0) === 0xfeff) idx = 1;
  if (source.startsWith('#!', idx)) {
    idx = findLineEnd(idx);
  }
  while (idx < source.length) {
    const ch = source.charCodeAt(idx);
    if (ch === 0xfeff || /\s/.test(source[idx])) {
      idx += 1;
      continue;
    }
    if (ch === 47 && source.charCodeAt(idx + 1) === 47) {
      idx = findLineEnd(idx + 2);
      continue;
    }
    if (ch === 47 && source.charCodeAt(idx + 1) === 42) {
      const close = source.indexOf('*/', idx + 2);
      idx = close === -1 ? source.length : close + 2;
      continue;
    }
    break;
  }
  if (idx === 0) return source;
  const header = source.slice(0, idx).replaceAll('deno-lint-ignore', 'deno-lint-bypass');
  return header + source.slice(idx);
}

function followRedirectMap(
  specifier: string,
  redirects?: Record<string, string>,
): string {
  let current = specifier;
  if (!redirects) return current;
  const seen = new Set<string>();
  for (let hop = 0; hop < 10; hop += 1) {
    if (seen.has(current)) break;
    seen.add(current);
    const next = Object.hasOwn(redirects, current) ? redirects[current] : undefined;
    if (typeof next !== 'string' || next.length === 0 || next === current) break;
    current = next;
  }
  return current;
}

async function runDenoInfoJson(
  resolvedRoot: string,
  entrypointAbs: string,
  configPath: string | undefined,
  allowRemote: boolean,
  jsxTranspiler: JsxSwcTranspiler,
): Promise<DenoInfoScanResult | null> {
  const args = allowRemote
    ? [
      'info',
      '--json',
      '--no-lock',
      '--no-npm',
      '--allow-import',
      '--unstable-raw-imports',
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
      '--unstable-raw-imports',
      ...(configPath ? [`--config=${configPath}`] : []),
      toFileUrl(entrypointAbs).href,
    ];
  let parsed: DenoInfoJson;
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
    parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as DenoInfoJson;
  } catch {
    return null;
  }
  if (!Array.isArray(parsed.modules)) return null;
  const moduleBySpec = new Map<string, DenoInfoModuleJson>();
  for (const mod of parsed.modules) {
    if (typeof mod.specifier === 'string') {
      moduleBySpec.set(mod.specifier, mod);
    }
  }

  const codeSpecifiers = new Set<string>();
  const codeAssertionTypes = new Map<string, Set<string | undefined>>();
  const codeQueue: string[] = [];

  let hasCodeErrors = false;
  let hasUncategorizedCodeError = false;
  let hasErrors = false;

  const recordAssertionType = (spec: string, assertionType: string | undefined) => {
    let set = codeAssertionTypes.get(spec);
    if (!set) {
      set = new Set<string | undefined>();
      codeAssertionTypes.set(spec, set);
    }
    set.add(assertionType);
  };

  const enqueueCodeSpec = (
    spec: string,
    recordType: boolean,
    assertionType?: string,
  ): void => {
    const resolvedDep = followRedirectMap(spec, parsed.redirects);
    for (const candidate of [spec, resolvedDep]) {
      if (!codeSpecifiers.has(candidate)) {
        codeSpecifiers.add(candidate);
        codeQueue.push(candidate);
      }
      if (recordType) {
        recordAssertionType(candidate, assertionType);
      }
    }
  };

  for (const root of parsed.roots ?? []) {
    if (typeof root === 'string') {
      enqueueCodeSpec(root, false);
    }
  }

  while (codeQueue.length > 0) {
    const currentSpec = codeQueue.shift()!;
    const mod = moduleBySpec.get(currentSpec);
    if (!mod) continue;
    let hasAttributedUnresolvedDep = false;
    for (const dep of mod.dependencies ?? []) {
      if (typeof dep.code?.error === 'string') {
        hasCodeErrors = true;
        hasUncategorizedCodeError = true;
        hasErrors = true;
      }
      if (typeof dep.code?.specifier === 'string') {
        const assertionType = typeof dep.assertionType === 'string' &&
            dep.assertionType.length > 0
          ? dep.assertionType
          : undefined;
        enqueueCodeSpec(dep.code.specifier, true, assertionType);
        if (
          !allowRemote &&
          isNonJsImportType(assertionType) &&
          /^(?:https?:|npm:|jsr:)/i.test(dep.code.specifier)
        ) {
          hasAttributedUnresolvedDep = true;
        }
      }
    }
    if (
      hasAttributedUnresolvedDep &&
      isJsCodeModule(mod) &&
      typeof mod.specifier === 'string'
    ) {
      let sourceText: string | null = null;
      if (mod.specifier.startsWith('file://') && typeof mod.local === 'string') {
        sourceText = await Deno.readTextFile(mod.local);
      } else if (mod.specifier.startsWith('data:')) {
        sourceText = await (await fetch(mod.specifier)).text();
      }
      if (sourceText !== null) {
        const ext = extensionForDenoMediaType(mod.mediaType) ?? '.ts';
        const recoveredRefs = await recoverDualAttributedCodeImports(
          resolvedRoot,
          extractCodeDepsFromModule(mod),
          sourceText,
          ext,
          jsxTranspiler,
        );
        const unattributedRawSpecs = new Set<string>();
        for (const ref of recoveredRefs) {
          if (!isNonJsImportType(ref.importType)) {
            unattributedRawSpecs.add(ref.specifier.trim());
          }
        }
        for (const dep of mod.dependencies ?? []) {
          if (
            typeof dep.specifier === 'string' &&
            typeof dep.code?.specifier === 'string' &&
            unattributedRawSpecs.has(dep.specifier.trim())
          ) {
            enqueueCodeSpec(dep.code.specifier, true, undefined);
          }
        }
      }
    }
  }

  const localPaths: string[] = [];
  const remoteCodeModules: Array<{
    readonly specifier: string;
    readonly local: string;
    readonly mediaType?: string;
  }> = [];
  const dataCodeModules: Array<{
    readonly specifier: string;
    readonly mediaType?: string;
  }> = [];
  const unresolvedRemoteHttpEntries: RemoteModuleEntry[] = [];
  const seenHttpEntries = new Set<string>();
  const unresolvedRemoteHttpErrors: Array<
    { readonly specifier: string; readonly error: string }
  > = [];
  const unresolvedNonHttpEntries: ExternalDependencyEntry[] = [];
  const seenNonHttpEntries = new Set<string>();

  for (const mod of parsed.modules) {
    if (typeof mod.error === 'string') {
      hasErrors = true;
      if (typeof mod.specifier === 'string' && codeSpecifiers.has(mod.specifier)) {
        hasCodeErrors = true;
        const typesSet = codeAssertionTypes.get(mod.specifier);
        const importTypes = typesSet && typesSet.size > 0 ? [...typesSet] : [undefined];
        if (/^https?:\/\//i.test(mod.specifier)) {
          unresolvedRemoteHttpErrors.push({ specifier: mod.specifier, error: mod.error });
          for (const importType of importTypes) {
            const dedupeKey = `${mod.specifier}\0${importType ?? ''}`;
            if (!seenHttpEntries.has(dedupeKey)) {
              seenHttpEntries.add(dedupeKey);
              unresolvedRemoteHttpEntries.push(
                importType ? { url: mod.specifier, importType } : { url: mod.specifier },
              );
            }
          }
        } else if (/^(?:npm|jsr):/i.test(mod.specifier)) {
          for (const importType of importTypes) {
            const dedupeKey = `${mod.specifier}\0${importType ?? ''}`;
            if (!seenNonHttpEntries.has(dedupeKey)) {
              seenNonHttpEntries.add(dedupeKey);
              unresolvedNonHttpEntries.push(
                importType
                  ? { specifier: mod.specifier, importType }
                  : { specifier: mod.specifier },
              );
            }
          }
        } else {
          hasUncategorizedCodeError = true;
        }
      }
    } else if (
      typeof mod.specifier === 'string' &&
      codeSpecifiers.has(mod.specifier) &&
      isJsCodeModule(mod)
    ) {
      if (/^https?:\/\//i.test(mod.specifier) && typeof mod.local === 'string') {
        remoteCodeModules.push({
          specifier: mod.specifier,
          local: resolve(mod.local),
          ...(typeof mod.mediaType === 'string' ? { mediaType: mod.mediaType } : {}),
        });
      } else if (/^data:/i.test(mod.specifier)) {
        dataCodeModules.push({
          specifier: mod.specifier,
          ...(typeof mod.mediaType === 'string' ? { mediaType: mod.mediaType } : {}),
        });
      }
    }
    if (
      typeof mod.local === 'string' &&
      typeof mod.specifier === 'string' &&
      codeSpecifiers.has(mod.specifier) &&
      mod.specifier.startsWith('file://') &&
      isJsCodeModule(mod)
    ) {
      localPaths.push(resolve(mod.local));
    }
  }
  return {
    localPaths,
    remoteCodeModules,
    dataCodeModules,
    unresolvedRemoteHttpEntries,
    unresolvedRemoteHttpErrors,
    unresolvedNonHttpEntries,
    hasCodeErrors,
    hasUncategorizedCodeError,
    hasErrors,
  };
}

async function getDenoModulesCacheDir(resolvedRoot: string): Promise<string | null> {
  try {
    const cmd = new Deno.Command('deno', {
      args: ['info', '--json'],
      cwd: resolvedRoot,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'null',
    });
    const output = await cmd.output();
    if (!output.success) return null;
    const parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as {
      readonly modulesCache?: unknown;
    };
    return typeof parsed.modulesCache === 'string' ? parsed.modulesCache : null;
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readCachedRemoteModule(
  modulesCacheDir: string,
  rawUrl: string,
): Promise<
  {
    readonly finalUrl: string;
    readonly source: string;
    readonly contentType?: string;
  } | null
> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 10; hop += 1) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(currentUrl);
    } catch {
      return null;
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return null;
    }
    const scheme = parsedUrl.protocol.slice(0, -1);
    const hostDir = parsedUrl.port
      ? `${parsedUrl.hostname}_port_${parsedUrl.port}`
      : parsedUrl.hostname;
    const key = await sha256Hex(`${parsedUrl.pathname}${parsedUrl.search}`);
    const cacheFile = resolve(modulesCacheDir, scheme, hostDir, key);

    let raw: string;
    try {
      raw = await Deno.readTextFile(cacheFile);
    } catch {
      return null;
    }

    const lastNewline = raw.lastIndexOf('\n');
    const tail = (lastNewline >= 0 ? raw.slice(lastNewline + 1) : raw).trim();
    if (tail.startsWith('// denoCacheMetadata=')) {
      const metaRaw = tail.slice('// denoCacheMetadata='.length);
      let contentType: string | undefined;
      try {
        const meta: unknown = JSON.parse(metaRaw);
        if (isRecord(meta) && isRecord(meta.headers)) {
          const location = meta.headers.location;
          if (typeof location === 'string' && location.length > 0) {
            currentUrl = new URL(location, parsedUrl).href;
            continue;
          }
          for (const [headerName, headerVal] of Object.entries(meta.headers)) {
            if (headerName.toLowerCase() === 'content-type' && typeof headerVal === 'string') {
              contentType = headerVal;
              break;
            }
          }
        }
      } catch {
        // Ignore malformed metadata footer and return source body as-is.
      }
      return {
        finalUrl: parsedUrl.href,
        source: lastNewline >= 0 ? raw.slice(0, lastNewline) : '',
        ...(contentType ? { contentType } : {}),
      };
    }

    return { finalUrl: parsedUrl.href, source: raw };
  }
  return null;
}

function extensionForRemoteModule(finalUrl: string, contentType?: string): string {
  const mime = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
  let urlExt: string | null = null;
  try {
    const extMatch = new URL(finalUrl).pathname.match(/\.(?:[cm]?ts|[cm]?js|tsx|jsx)$/i);
    if (extMatch) urlExt = extMatch[0].toLowerCase();
  } catch {
    urlExt = null;
  }

  switch (mime) {
    case 'text/tsx':
      return '.tsx';
    case 'text/jsx':
      return '.jsx';
    case 'text/typescript':
    case 'application/typescript':
    case 'video/mp2t':
    case 'application/x-typescript':
      if (urlExt === '.tsx' || urlExt === '.jsx' || urlExt === '.mts' || urlExt === '.cts') {
        return urlExt;
      }
      return '.ts';
    case 'text/javascript':
    case 'application/javascript':
    case 'application/ecmascript':
    case 'text/ecmascript':
    case 'application/x-javascript':
      if (urlExt === '.tsx' || urlExt === '.jsx' || urlExt === '.mjs' || urlExt === '.cjs') {
        return urlExt;
      }
      return '.js';
    default:
      return urlExt ?? '.ts';
  }
}

function extractCodeDepsFromModule(mod: DenoInfoModuleJson): ImportReference[] {
  const refs: ImportReference[] = [];
  for (const dep of mod.dependencies ?? []) {
    if (dep.code === undefined || typeof dep.specifier !== 'string') continue;
    const importType = typeof dep.assertionType === 'string' && dep.assertionType.length > 0
      ? dep.assertionType
      : undefined;
    refs.push(
      importType ? { specifier: dep.specifier, importType } : { specifier: dep.specifier },
    );
  }
  return refs;
}

function stripDenoCacheMetadata(raw: string): string {
  const lastNewline = raw.lastIndexOf('\n');
  const tail = (lastNewline >= 0 ? raw.slice(lastNewline + 1) : raw).trim();
  if (tail.startsWith('// denoCacheMetadata=')) {
    return lastNewline >= 0 ? raw.slice(0, lastNewline) : '';
  }
  return raw;
}

function extensionForDenoMediaType(mediaType?: string): string | null {
  switch (mediaType) {
    case 'TSX':
      return '.tsx';
    case 'JSX':
      return '.jsx';
    case 'TypeScript':
      return '.ts';
    case 'Mts':
      return '.mts';
    case 'Cts':
      return '.cts';
    case 'JavaScript':
      return '.js';
    case 'Mjs':
      return '.mjs';
    case 'Cjs':
      return '.cjs';
    default:
      return null;
  }
}

async function inspectFileCodeImportsViaDenoInfo(
  inspectDir: string,
  filePath: string,
  inspectConfigPath: string,
): Promise<
  | { readonly ok: true; readonly refs: ImportReference[] }
  | { readonly ok: false; readonly error: string }
> {
  const inspectUrl = toFileUrl(filePath).href;
  try {
    const cmd = new Deno.Command('deno', {
      args: [
        'info',
        '--json',
        '--no-lock',
        '--no-remote',
        '--no-npm',
        `--config=${inspectConfigPath}`,
        '--unstable-raw-imports',
        inspectUrl,
      ],
      cwd: inspectDir,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    });
    const output = await cmd.output();
    if (!output.success) {
      const stderr = new TextDecoder().decode(output.stderr).trim();
      return { ok: false, error: stderr || `deno info exited with code ${output.code}` };
    }
    const parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as DenoInfoJson;
    if (!Array.isArray(parsed.modules)) {
      return { ok: false, error: 'missing modules list in deno info output' };
    }
    const targetSpec = parsed.roots?.[0] ?? inspectUrl;
    const rootMod = parsed.modules.find((mod) => mod.specifier === targetSpec);
    if (!rootMod) {
      return { ok: false, error: 'missing root module entry in deno info output' };
    }
    if (typeof rootMod.error === 'string') {
      return { ok: false, error: rootMod.error };
    }
    return { ok: true, refs: extractCodeDepsFromModule(rootMod) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function writeInspectConfig(
  tempDir: string,
  probeBase: ProbeConfigBase,
): Promise<{ readonly inspectDir: string; readonly inspectConfigPath: string }> {
  const inspectDir = resolve(tempDir, 'inspect');
  await Deno.mkdir(inspectDir, { recursive: true });
  const inspectConfigPath = resolve(inspectDir, 'deno.json');
  await Deno.writeTextFile(
    inspectConfigPath,
    JSON.stringify({
      workspace: [],
      nodeModulesDir: 'none',
      unstable: probeBase.unstable,
      ...(probeBase.compilerOptions ? { compilerOptions: probeBase.compilerOptions } : {}),
    }),
  );
  return { inspectDir, inspectConfigPath };
}

async function verifyModuleSyntaxViaDenoLint(
  resolvedRoot: string,
  filePath: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  try {
    const cmd = new Deno.Command('deno', {
      args: [
        'lint',
        '--json',
        '--no-config',
        '--rules-include=no-debugger',
        filePath,
      ],
      cwd: resolvedRoot,
      env: { NO_COLOR: '1' },
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    });
    const output = await cmd.output();
    const stdoutText = new TextDecoder().decode(output.stdout).trim();
    const stderrText = stripAnsiEscapes(new TextDecoder().decode(output.stderr)).trim();

    let parseErrors: string[] = [];
    let parsedJsonOk = false;
    if (stdoutText.length > 0) {
      try {
        const parsed = JSON.parse(stdoutText) as {
          readonly errors?: ReadonlyArray<{ readonly message?: unknown }>;
        };
        parsedJsonOk = true;
        if (Array.isArray(parsed.errors)) {
          parseErrors = parsed.errors
            .map((entry) => (typeof entry?.message === 'string' ? entry.message.trim() : ''))
            .filter((msg) => msg.length > 0);
        }
      } catch {
        parsedJsonOk = false;
      }
    }

    if (parseErrors.length > 0) {
      return { ok: false, error: parseErrors[0] };
    }
    if (/\bSyntaxError:/i.test(stderrText)) {
      return { ok: false, error: stderrText };
    }
    if (!parsedJsonOk && !output.success) {
      return {
        ok: false,
        error: stderrText || `deno lint syntax check exited with code ${output.code}`,
      };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function recoverDualAttributedCodeImports(
  resolvedRoot: string,
  refs: readonly ImportReference[],
  source: string,
  extension: string,
  jsxTranspiler: JsxSwcTranspiler,
  preTranspiledCode?: string,
): Promise<ImportReference[]> {
  if (!refs.some((ref) => isNonJsImportType(ref.importType))) {
    return [...refs];
  }
  const nonJsRawSpecs = new Set<string>(
    refs
      .filter((ref) => isNonJsImportType(ref.importType))
      .map((ref) => ref.specifier.trim()),
  );
  const seenUnattributed = new Set<string>(
    refs
      .filter((ref) => !isNonJsImportType(ref.importType))
      .map((ref) => ref.specifier.trim()),
  );
  const isJsx = extension === '.tsx' || extension === '.jsx';
  let tokenSource = source;
  if (isJsx) {
    if (preTranspiledCode !== undefined) {
      tokenSource = preTranspiledCode;
    } else {
      const transpiled = await jsxTranspiler.transpile(
        resolvedRoot,
        source,
        extension as '.tsx' | '.jsx',
      );
      if (!transpiled.ok) {
        throw new Error(
          `Failed to transpile JSX module for dual-import discovery: ${transpiled.error}`,
        );
      }
      tokenSource = transpiled.code;
    }
  }
  const tokenRefs = extractModuleReferences(tokenSource, false);
  const augmented = [...refs];
  for (const tokenRef of [...tokenRefs.localImports, ...tokenRefs.dynamicImports]) {
    const trimmed = tokenRef.specifier.trim();
    if (
      !isNonJsImportType(tokenRef.importType) &&
      nonJsRawSpecs.has(trimmed) &&
      !seenUnattributed.has(trimmed)
    ) {
      seenUnattributed.add(trimmed);
      augmented.push({ specifier: trimmed });
    }
  }
  return augmented;
}

async function verifyDataModuleSyntax(
  resolvedRoot: string,
  label: string,
  dataSpec: string,
  mediaType: string | undefined,
  tempDir: string,
  jsxTranspiler: JsxSwcTranspiler,
): Promise<{ readonly body: string; readonly transpiledCode?: string } | null> {
  const ext = extensionForDenoMediaType(mediaType);
  if (!ext) return null;
  const response = await fetch(dataSpec);
  const body = await response.text();
  const inspectBodyPath = resolve(tempDir, `inspect-data-body-${++tempInspectSeq}${ext}`);
  await Deno.writeTextFile(inspectBodyPath, neutralizeLeadingDenoLintIgnore(body));
  const syntax = await verifyModuleSyntaxViaDenoLint(resolvedRoot, inspectBodyPath);
  if (!syntax.ok) {
    throw new Error(
      `Failed to parse data module for ${label}: ${dataSpec} (${syntax.error})`,
    );
  }
  if (ext === '.tsx' || ext === '.jsx') {
    const transpiled = await jsxTranspiler.transpile(resolvedRoot, body, ext);
    if (!transpiled.ok) {
      throw new Error(
        `Failed to transpile JSX data module for ${label}: ${dataSpec} (${transpiled.error})`,
      );
    }
    return { body, transpiledCode: transpiled.code };
  }
  return { body };
}

async function extractCodeImportsViaDenoInfo(
  resolvedRoot: string,
  label: string,
  moduleUrl: string,
  source: string,
  extension: string,
  inspectConfigPath: string,
  inspectDir: string,
  jsxTranspiler: JsxSwcTranspiler,
): Promise<ImportReference[]> {
  const inspectPath = resolve(inspectDir, `inspect-module-${++tempInspectSeq}${extension}`);
  await Deno.writeTextFile(inspectPath, neutralizeLeadingDenoLintIgnore(source));
  const firstResult = await inspectFileCodeImportsViaDenoInfo(
    inspectDir,
    inspectPath,
    inspectConfigPath,
  );
  if (!firstResult.ok) {
    throw new Error(
      `Cached-only compilation failed for ${label}: failed to parse cached module ${moduleUrl}: ${firstResult.error}`,
    );
  }
  const syntaxResult = await verifyModuleSyntaxViaDenoLint(resolvedRoot, inspectPath);
  if (!syntaxResult.ok) {
    throw new Error(
      `Cached-only compilation failed for ${label}: syntax error in cached module ${moduleUrl}: ${syntaxResult.error}`,
    );
  }
  let preTranspiledCode: string | undefined;
  if (extension === '.tsx' || extension === '.jsx') {
    const transpiled = await jsxTranspiler.transpile(resolvedRoot, source, extension);
    if (!transpiled.ok) {
      throw new Error(
        `Cached-only compilation failed for ${label}: failed to transpile JSX module ${moduleUrl}: ${transpiled.error}`,
      );
    }
    preTranspiledCode = transpiled.code;
  }
  return await recoverDualAttributedCodeImports(
    resolvedRoot,
    firstResult.refs,
    source,
    extension,
    jsxTranspiler,
    preTranspiledCode,
  );
}

async function extractDataModuleImportsViaDenoInfo(
  resolvedRoot: string,
  label: string,
  dataUrl: string,
  importType: string | undefined,
  inspectConfigPath: string,
  inspectDir: string,
  jsxTranspiler: JsxSwcTranspiler,
): Promise<{ readonly finalUrl: string; readonly refs: ImportReference[] }> {
  const inspectDataPath = resolve(inspectDir, 'inspect-data.ts');
  const inspectDataUrl = toFileUrl(inspectDataPath).href;
  await Deno.writeTextFile(inspectDataPath, formatStaticImportProbe(dataUrl, importType));

  const cmd = new Deno.Command('deno', {
    args: [
      'info',
      '--json',
      '--no-lock',
      '--no-remote',
      '--no-npm',
      `--config=${inspectConfigPath}`,
      '--unstable-raw-imports',
      inspectDataUrl,
    ],
    cwd: inspectDir,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  });
  const output = await cmd.output();
  if (!output.success) {
    const stderr = new TextDecoder().decode(output.stderr).trim();
    throw new Error(
      `Cached-only compilation failed for ${label}: failed to inspect data module ${dataUrl}: ${
        stderr || `deno info exited with code ${output.code}`
      }`,
    );
  }

  const parsed = JSON.parse(new TextDecoder().decode(output.stdout)) as DenoInfoJson;
  if (!Array.isArray(parsed.modules)) {
    throw new Error(
      `Cached-only compilation failed for ${label}: failed to inspect data module ${dataUrl}`,
    );
  }
  const holderSpec = parsed.roots?.[0] ?? inspectDataUrl;
  const holderMod = parsed.modules.find((mod) => mod.specifier === holderSpec);
  const dataSpec = holderMod?.dependencies?.[0]?.code?.specifier;
  const dataMod = typeof dataSpec === 'string'
    ? parsed.modules.find((mod) => mod.specifier === dataSpec)
    : undefined;
  if (!dataSpec || !dataMod) {
    throw new Error(
      `Cached-only compilation failed for ${label}: failed to inspect data module ${dataUrl}`,
    );
  }
  if (typeof dataMod.error === 'string') {
    throw new Error(
      `Cached-only compilation failed for ${label}: failed to parse data module ${dataUrl}: ${dataMod.error}`,
    );
  }
  if (!isJsCodeModule(dataMod)) {
    return { finalUrl: dataSpec, refs: [] };
  }
  const dataVerified = await verifyDataModuleSyntax(
    resolvedRoot,
    label,
    dataSpec,
    dataMod.mediaType,
    inspectDir,
    jsxTranspiler,
  );
  const refs = extractCodeDepsFromModule(dataMod);
  if (dataVerified !== null) {
    return {
      finalUrl: dataSpec,
      refs: await recoverDualAttributedCodeImports(
        resolvedRoot,
        refs,
        dataVerified.body,
        extensionForDenoMediaType(dataMod.mediaType) ?? '.ts',
        jsxTranspiler,
        dataVerified.transpiledCode,
      ),
    };
  }
  return { finalUrl: dataSpec, refs };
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

const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

function normalizeImportMapKey(rawKey: string, mapBaseUrl: URL): string {
  if (rawKey.startsWith('./') || rawKey.startsWith('../') || rawKey.startsWith('/')) {
    try {
      return new URL(rawKey, mapBaseUrl).href;
    } catch {
      return rawKey;
    }
  }
  if (URL_SCHEME_PATTERN.test(rawKey)) {
    try {
      return new URL(rawKey).href;
    } catch {
      return rawKey;
    }
  }
  return rawKey;
}

function expandCatalogTarget(
  rawKey: string,
  rawVal: string,
  catalog: Readonly<Record<string, string>>,
): string | null {
  if (!rawVal.startsWith('catalog:')) return rawVal;
  const namedKey = rawVal.slice('catalog:'.length).trim();
  const isPrefixKey = rawKey.endsWith('/');
  const lookupKey = namedKey || (isPrefixKey ? rawKey.slice(0, -1) : rawKey);
  const resolvedCatalogVal = Object.hasOwn(catalog, lookupKey) ? catalog[lookupKey] : undefined;
  if (typeof resolvedCatalogVal !== 'string' || resolvedCatalogVal.length === 0) {
    return null;
  }
  if (rawKey.endsWith('/') && !resolvedCatalogVal.endsWith('/')) {
    return `${resolvedCatalogVal}/`;
  }
  return resolvedCatalogVal;
}

function normalizeImportMapAddress(
  rawKey: string,
  rawVal: string,
  mapBaseUrl: URL,
  catalog: Readonly<Record<string, string>>,
): string | null {
  const expanded = expandCatalogTarget(rawKey, rawVal, catalog);
  if (expanded === null) return null;
  if (expanded.startsWith('./') || expanded.startsWith('../') || expanded.startsWith('/')) {
    try {
      return new URL(expanded, mapBaseUrl).href;
    } catch {
      return null;
    }
  }
  if (URL_SCHEME_PATTERN.test(expanded)) {
    try {
      return new URL(expanded).href;
    } catch {
      return null;
    }
  }
  return null;
}

function mergeNormalizedMapEntries(
  dest: Map<string, string>,
  rawMapping: unknown,
  mapBaseUrl: URL,
  catalog: Readonly<Record<string, string>>,
): void {
  if (!isRecord(rawMapping)) return;
  for (const [rawKey, rawVal] of Object.entries(rawMapping)) {
    if (rawKey.length === 0 || typeof rawVal !== 'string') continue;
    const normalizedKey = normalizeImportMapKey(rawKey, mapBaseUrl);
    const normalizedVal = normalizeImportMapAddress(rawKey, rawVal, mapBaseUrl, catalog);
    if (normalizedVal !== null) {
      dest.set(normalizedKey, normalizedVal);
    }
  }
}

function mergeNormalizedScopes(
  dest: Map<string, Map<string, string>>,
  rawScopes: unknown,
  mapBaseUrl: URL,
  catalog: Readonly<Record<string, string>>,
): void {
  if (!isRecord(rawScopes)) return;
  for (const [rawScope, mapping] of Object.entries(rawScopes)) {
    if (!isRecord(mapping)) continue;
    let normalizedScope: string;
    try {
      normalizedScope = new URL(rawScope, mapBaseUrl).href;
    } catch {
      continue;
    }
    let scopeDest = dest.get(normalizedScope);
    if (!scopeDest) {
      scopeDest = new Map<string, string>();
      dest.set(normalizedScope, scopeDest);
    }
    mergeNormalizedMapEntries(scopeDest, mapping, mapBaseUrl, catalog);
  }
}

function sortImportMapEntries(
  entries: ReadonlyMap<string, string>,
): ReadonlyArray<readonly [string, string]> {
  return [...entries.entries()].sort((a, b) =>
    b[0].length - a[0].length || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0)
  );
}

async function loadProjectImportMap(
  resolvedRoot: string,
  configPath?: string,
): Promise<NormalizedImportMap> {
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
    let parsed: unknown;
    try {
      parsed = parseJsonc(raw);
    } catch {
      return { imports: [], scopes: [] };
    }
    if (!isRecord(parsed)) {
      return { imports: [], scopes: [] };
    }

    const catalog: Record<string, string> = Object.create(null);
    if (isRecord(parsed.catalog)) {
      for (const [key, value] of Object.entries(parsed.catalog)) {
        if (typeof value === 'string') catalog[key] = value;
      }
    }

    const importsMap = new Map<string, string>();
    const scopesMap = new Map<string, Map<string, string>>();
    const configUrl = toFileUrl(candidate);

    if (typeof parsed.importMap === 'string' && parsed.importMap.trim().length > 0) {
      const extMapAbs = isAbsolute(parsed.importMap.trim())
        ? normalize(parsed.importMap.trim())
        : resolve(dirname(candidate), parsed.importMap.trim());
      try {
        const extRaw = await Deno.readTextFile(extMapAbs);
        const extParsed = parseJsonc(extRaw);
        if (isRecord(extParsed)) {
          const extBaseUrl = toFileUrl(extMapAbs);
          mergeNormalizedMapEntries(importsMap, extParsed.imports, extBaseUrl, catalog);
          mergeNormalizedScopes(scopesMap, extParsed.scopes, extBaseUrl, catalog);
        }
      } catch {
        // Ignore unreadable external importMap and fall back to inline entries.
      }
    }

    mergeNormalizedMapEntries(importsMap, parsed.imports, configUrl, catalog);
    mergeNormalizedScopes(scopesMap, parsed.scopes, configUrl, catalog);

    const sortedScopes = [...scopesMap.entries()]
      .sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
      .map(([scopePrefix, entries]) => [scopePrefix, sortImportMapEntries(entries)] as const);

    return {
      imports: sortImportMapEntries(importsMap),
      scopes: sortedScopes,
    };
  }

  return { imports: [], scopes: [] };
}

function resolveInSpecifierMap(
  normalizedSpecifier: string,
  asUrl: URL | null,
  entries: ReadonlyArray<readonly [string, string]>,
): string | null {
  for (const [key, address] of entries) {
    if (key === normalizedSpecifier) {
      return address;
    }
    if (key.endsWith('/') && normalizedSpecifier.startsWith(key)) {
      if (!address.endsWith('/')) {
        return null;
      }
      const afterPrefix = normalizedSpecifier.slice(key.length);
      if (/^(?:https?|file):\/\//i.test(address)) {
        try {
          const resolved = new URL(afterPrefix, address).href;
          if (!resolved.startsWith(address)) {
            return null;
          }
          return resolved;
        } catch {
          return null;
        }
      }
      return `${address}${afterPrefix}`;
    }
  }

  if (!asUrl) {
    // Deno supports mapping bare package keys without a trailing slash to `npm:`/`jsr:` subpaths.
    for (const [key, address] of entries) {
      if (
        !key.endsWith('/') &&
        normalizedSpecifier.startsWith(`${key}/`) &&
        /^(?:npm|jsr):/i.test(address) &&
        !address.endsWith('/')
      ) {
        return `${address}/${normalizedSpecifier.slice(key.length + 1)}`;
      }
    }
  }

  return null;
}

function resolveImportMapSpecifier(
  rawSpec: string,
  referrerUrl: string,
  importMap: NormalizedImportMap,
): string | null {
  const trimmed = rawSpec.trim();
  if (!trimmed) return null;

  let asUrl: URL | null = null;
  if (trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed.startsWith('/')) {
    try {
      asUrl = new URL(trimmed, referrerUrl);
    } catch {
      return null;
    }
  } else if (URL_SCHEME_PATTERN.test(trimmed)) {
    try {
      asUrl = new URL(trimmed);
    } catch {
      asUrl = null;
    }
  }

  const normalizedSpecifier = asUrl ? asUrl.href : trimmed;

  for (const [scopePrefix, scopeEntries] of importMap.scopes) {
    if (
      scopePrefix === referrerUrl ||
      (scopePrefix.endsWith('/') && referrerUrl.startsWith(scopePrefix))
    ) {
      const matched = resolveInSpecifierMap(normalizedSpecifier, asUrl, scopeEntries);
      if (matched !== null) return matched;
    }
  }

  const topMatched = resolveInSpecifierMap(normalizedSpecifier, asUrl, importMap.imports);
  if (topMatched !== null) return topMatched;

  return asUrl ? asUrl.href : null;
}

async function readWorkspaceMemberConfig(
  memberAbs: string,
): Promise<{ readonly path: string; readonly parsed: Record<string, unknown> } | null> {
  for (const filename of ['deno.json', 'deno.jsonc']) {
    const candidate = resolve(memberAbs, filename);
    try {
      const raw = await Deno.readTextFile(candidate);
      const parsed = parseJsonc(raw);
      if (isRecord(parsed)) {
        return { path: candidate, parsed };
      }
    } catch {
      // Try the next candidate manifest extension.
    }
  }
  return null;
}

async function loadProbeConfigBase(
  resolvedRoot: string,
  configPath: string | undefined,
  importMap: NormalizedImportMap,
): Promise<ProbeConfigBase> {
  const imports: Record<string, string> = Object.create(null);
  for (const [key, value] of importMap.imports) {
    imports[key] = value;
  }
  const scopes: Record<string, Record<string, string>> = Object.create(null);
  for (const [scopePrefix, entries] of importMap.scopes) {
    const scopeObj: Record<string, string> = Object.create(null);
    for (const [key, value] of entries) {
      scopeObj[key] = value;
    }
    scopes[scopePrefix] = scopeObj;
  }

  let catalog: Record<string, string> | undefined;
  const unstableSet = new Set<string>(['raw-imports']);
  let compilerOptions: Record<string, unknown> | undefined;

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
    let parsed: unknown;
    try {
      parsed = parseJsonc(raw);
    } catch {
      break;
    }
    if (!isRecord(parsed)) break;

    if (isRecord(parsed.catalog)) {
      const loadedCatalog: Record<string, string> = Object.create(null);
      for (const [key, value] of Object.entries(parsed.catalog)) {
        if (typeof value === 'string') loadedCatalog[key] = value;
      }
      if (Object.keys(loadedCatalog).length > 0) {
        catalog = loadedCatalog;
      }
    }

    if (Array.isArray(parsed.unstable)) {
      for (const item of parsed.unstable) {
        if (typeof item === 'string' && item.length > 0) {
          unstableSet.add(item);
        }
      }
    }

    if (isRecord(parsed.compilerOptions)) {
      compilerOptions = parsed.compilerOptions;
    }

    if (Array.isArray(parsed.workspace)) {
      const catalogMap: Record<string, string> = catalog ?? Object.create(null);
      for (const entry of parsed.workspace) {
        if (typeof entry !== 'string' || entry.length === 0 || entry.includes('*')) continue;
        const memberAbs = isAbsolute(entry) ? normalize(entry) : resolve(dirname(candidate), entry);
        const memberCfg = await readWorkspaceMemberConfig(memberAbs);
        if (!memberCfg) continue;

        const memberBaseUrl = toFileUrl(memberCfg.path);
        const memberName = memberCfg.parsed.name;
        const memberExports = memberCfg.parsed.exports;
        if (typeof memberName === 'string' && memberName.length > 0) {
          if (typeof memberExports === 'string' && memberExports.length > 0) {
            if (!Object.hasOwn(imports, memberName)) {
              try {
                imports[memberName] = new URL(memberExports, memberBaseUrl).href;
              } catch {
                // Ignore invalid relative export path cleanly.
              }
            }
          } else if (isRecord(memberExports)) {
            for (const [subKey, subTarget] of Object.entries(memberExports)) {
              if (typeof subTarget !== 'string' || subTarget.length === 0) continue;
              const exportSpec = subKey === '.'
                ? memberName
                : `${memberName}/${subKey.replace(/^\.\//, '')}`;
              if (!Object.hasOwn(imports, exportSpec)) {
                try {
                  imports[exportSpec] = new URL(subTarget, memberBaseUrl).href;
                } catch {
                  // Ignore invalid relative export path cleanly.
                }
              }
            }
          }
        }

        if (isRecord(memberCfg.parsed.imports)) {
          const memberImports = new Map<string, string>();
          mergeNormalizedMapEntries(
            memberImports,
            memberCfg.parsed.imports,
            memberBaseUrl,
            catalogMap,
          );
          if (memberImports.size > 0) {
            const memberScopeKey = `${toFileUrl(memberAbs).href}/`;
            const scopeObj: Record<string, string> = Object.hasOwn(scopes, memberScopeKey)
              ? scopes[memberScopeKey]
              : Object.create(null);
            for (const [key, value] of memberImports) {
              if (!Object.hasOwn(scopeObj, key)) {
                scopeObj[key] = value;
              }
            }
            scopes[memberScopeKey] = scopeObj;
          }
        }
      }
    }

    break;
  }

  return {
    imports,
    scopes,
    ...(catalog ? { catalog } : {}),
    unstable: [...unstableSet],
    ...(compilerOptions ? { compilerOptions } : {}),
  };
}

async function runScopedCachedOnlyProbe(
  _resolvedRoot: string,
  label: string,
  targets: ReadonlyArray<{ readonly specifier: string; readonly importType?: string }>,
  probeBase: ProbeConfigBase,
  tempDir: string,
  probeName: string,
): Promise<void> {
  if (targets.length === 0) return;

  const probeDir = resolve(tempDir, `${probeName}-${++tempInspectSeq}`);
  await Deno.mkdir(probeDir, { recursive: true });
  const probePath = resolve(probeDir, `${probeName}.ts`);
  const probeConfigPath = resolve(probeDir, 'deno.json');
  const probeUrl = toFileUrl(probePath).href;

  const probeScope: Record<string, string> = Object.create(null);
  const probeLines: string[] = [];
  for (let idx = 0; idx < targets.length; idx += 1) {
    const alias = `__netscript_probe_${idx}__`;
    probeScope[alias] = targets[idx].specifier;
    probeLines.push(formatStaticImportProbe(alias, targets[idx].importType));
  }

  const scopes: Record<string, Record<string, string>> = Object.create(null);
  for (const [scopePrefix, scopeEntries] of Object.entries(probeBase.scopes)) {
    scopes[scopePrefix] = Object.assign(Object.create(null), scopeEntries);
  }
  scopes[probeUrl] = Object.assign(
    Object.create(null),
    Object.hasOwn(scopes, probeUrl) ? scopes[probeUrl] : null,
    probeScope,
  );

  try {
    await Deno.writeTextFile(
      probeConfigPath,
      JSON.stringify({
        workspace: [],
        nodeModulesDir: 'none',
        minimumDependencyAge: 0,
        ...(probeBase.catalog ? { catalog: probeBase.catalog } : {}),
        imports: probeBase.imports,
        scopes,
        unstable: probeBase.unstable,
        ...(probeBase.compilerOptions ? { compilerOptions: probeBase.compilerOptions } : {}),
      }),
    );
    await Deno.writeTextFile(probePath, probeLines.join(''));
    await runCachedOnlyDependencyProbe(probeDir, probePath, label, probeConfigPath);
  } finally {
    await Deno.remove(probeDir, { recursive: true }).catch(() => {});
  }
}

async function verifyCachedExternalDependencies(
  resolvedRoot: string,
  label: string,
  entries: readonly ExternalDependencyEntry[],
  probeBase: ProbeConfigBase,
  tempDir?: string,
  verifiedKeys?: Set<string>,
): Promise<void> {
  const pending: ExternalDependencyEntry[] = [];
  const seen = verifiedKeys ?? new Set<string>();
  for (const entry of entries) {
    const key = `${entry.specifier}\0${entry.importType ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pending.push(entry);
  }
  if (pending.length === 0) return;

  const ownedTempDir = tempDir ? null : await Deno.makeTempDir({ prefix: 'netscript-ext-check-' });
  const targetTempDir = tempDir ?? ownedTempDir!;
  try {
    await runScopedCachedOnlyProbe(
      resolvedRoot,
      label,
      pending,
      probeBase,
      targetTempDir,
      'probe-external',
    );
  } finally {
    if (ownedTempDir) {
      await Deno.remove(ownedTempDir, { recursive: true }).catch(() => {});
    }
  }
}

async function traverseCachedRemoteModules(
  resolvedRoot: string,
  label: string,
  initialRemoteEntries: readonly RemoteModuleEntry[],
  configPath: string | undefined,
  modulesCacheDir: string | null,
  importMap: NormalizedImportMap,
  probeBase: ProbeConfigBase,
  maxModules: number,
  jsxTranspiler: JsxSwcTranspiler,
): Promise<string[]> {
  if (initialRemoteEntries.length === 0) return [];

  const tempDir = await Deno.makeTempDir({ prefix: 'netscript-cached-check-' });
  const workspaceProbePath = resolve(tempDir, 'resolve-workspace.ts');
  const visitedRemoteKeys = new Set<string>();
  const verifiedExternalKeys = new Set<string>();
  const remoteQueue: RemoteModuleEntry[] = [...initialRemoteEntries];
  const localPaths: string[] = [];

  try {
    const { inspectDir, inspectConfigPath } = await writeInspectConfig(tempDir, probeBase);
    while (remoteQueue.length > 0 && visitedRemoteKeys.size < maxModules) {
      const entry = remoteQueue.shift()!;
      const entryKey = `${entry.url}\0${entry.importType ?? ''}`;
      if (visitedRemoteKeys.has(entryKey)) continue;
      visitedRemoteKeys.add(entryKey);

      await runScopedCachedOnlyProbe(
        resolvedRoot,
        label,
        [{ specifier: entry.url, importType: entry.importType }],
        probeBase,
        tempDir,
        'probe',
      );

      if (isNonJsImportType(entry.importType)) continue;

      let finalUrl: string;
      let codeImports: ImportReference[];
      if (/^data:/i.test(entry.url)) {
        const inspectedData = await extractDataModuleImportsViaDenoInfo(
          resolvedRoot,
          label,
          entry.url,
          entry.importType,
          inspectConfigPath,
          inspectDir,
          jsxTranspiler,
        );
        finalUrl = inspectedData.finalUrl;
        codeImports = inspectedData.refs;
      } else {
        if (!modulesCacheDir) {
          throw new Error(
            `Cached-only compilation failed for ${label}: unable to locate Deno module cache for ${entry.url}`,
          );
        }
        const cached = await readCachedRemoteModule(modulesCacheDir, entry.url);
        if (!cached) {
          throw new Error(
            `Cached-only compilation failed for ${label}: cached module not found for ${entry.url}`,
          );
        }
        finalUrl = cached.finalUrl;
        const extension = extensionForRemoteModule(cached.finalUrl, cached.contentType);
        codeImports = await extractCodeImportsViaDenoInfo(
          resolvedRoot,
          label,
          cached.finalUrl,
          cached.source,
          extension,
          inspectConfigPath,
          inspectDir,
          jsxTranspiler,
        );
      }

      const externalToVerify: ExternalDependencyEntry[] = [];
      const unmappedBareRefs: ImportReference[] = [];

      for (const ref of codeImports) {
        const trimmed = ref.specifier.trim();
        if (!trimmed || /^(?:blob:|node:)/i.test(trimmed)) continue;

        const resolvedSpec = resolveImportMapSpecifier(trimmed, finalUrl, importMap);
        if (resolvedSpec === null) {
          unmappedBareRefs.push({
            specifier: trimmed,
            ...(ref.importType ? { importType: ref.importType } : {}),
          });
          continue;
        }

        if (resolvedSpec.startsWith('file://')) {
          if (!isNonJsImportType(ref.importType)) {
            try {
              const localPath = resolve(fromFileUrl(resolvedSpec));
              if (LOCAL_MODULE_EXTENSIONS.test(localPath)) {
                localPaths.push(localPath);
              }
            } catch {
              // Ignore malformed file URLs cleanly.
            }
          }
          continue;
        }

        if (/^(?:https?:|data:)/i.test(resolvedSpec)) {
          const nextKey = `${resolvedSpec}\0${ref.importType ?? ''}`;
          if (!visitedRemoteKeys.has(nextKey)) {
            remoteQueue.push(
              ref.importType
                ? { url: resolvedSpec, importType: ref.importType }
                : { url: resolvedSpec },
            );
          }
          continue;
        }

        if (/^(?:npm|jsr):/i.test(resolvedSpec)) {
          externalToVerify.push(
            ref.importType
              ? { specifier: resolvedSpec, importType: ref.importType }
              : { specifier: resolvedSpec },
          );
        }
      }

      if (externalToVerify.length > 0) {
        await verifyCachedExternalDependencies(
          resolvedRoot,
          label,
          externalToVerify,
          probeBase,
          tempDir,
          verifiedExternalKeys,
        );
      }

      if (unmappedBareRefs.length > 0) {
        const workspaceProbeSource = unmappedBareRefs
          .map((ref) => formatStaticImportProbe(ref.specifier, ref.importType))
          .join('');
        await Deno.writeTextFile(workspaceProbePath, workspaceProbeSource);
        const offlineBare = await runDenoInfoJson(
          resolvedRoot,
          workspaceProbePath,
          configPath,
          false,
          jsxTranspiler,
        );
        if (offlineBare) {
          localPaths.push(...offlineBare.localPaths);
          if (offlineBare.dataCodeModules.length > 0) {
            await verifyDiscoveredCodeModulesSyntax(
              resolvedRoot,
              label,
              [],
              offlineBare.dataCodeModules,
              jsxTranspiler,
            );
          }
          for (const nextEntry of offlineBare.unresolvedRemoteHttpEntries) {
            const nextKey = `${nextEntry.url}\0${nextEntry.importType ?? ''}`;
            if (!visitedRemoteKeys.has(nextKey)) {
              remoteQueue.push(nextEntry);
            }
          }
          if (offlineBare.unresolvedNonHttpEntries.length > 0) {
            await verifyCachedExternalDependencies(
              resolvedRoot,
              label,
              offlineBare.unresolvedNonHttpEntries,
              probeBase,
              tempDir,
              verifiedExternalKeys,
            );
          }
          if (offlineBare.hasUncategorizedCodeError) {
            await runCachedOnlyDependencyProbe(
              resolvedRoot,
              workspaceProbePath,
              label,
              configPath,
            );
          }
        }
      }
    }
  } finally {
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
  }

  if (remoteQueue.length > 0) {
    throw new Error(
      `Worker include discovery exceeded scan limit of ${maxModules} modules; narrow target.include or list workerEntrypoints explicitly`,
    );
  }

  return localPaths;
}

async function verifyDiscoveredCodeModulesSyntax(
  resolvedRoot: string,
  label: string,
  remoteModules: DenoInfoScanResult['remoteCodeModules'],
  dataModules: DenoInfoScanResult['dataCodeModules'],
  jsxTranspiler: JsxSwcTranspiler,
): Promise<void> {
  if (remoteModules.length === 0 && dataModules.length === 0) return;

  const tempDir = await Deno.makeTempDir({ prefix: 'netscript-syntax-check-' });
  try {
    for (let idx = 0; idx < remoteModules.length; idx += 1) {
      const mod = remoteModules[idx];
      const ext = extensionForDenoMediaType(mod.mediaType);
      if (!ext) continue;
      const raw = await Deno.readTextFile(mod.local);
      const source = stripDenoCacheMetadata(raw);
      const verifyPath = resolve(tempDir, `verify-online-${++tempInspectSeq}-${idx}${ext}`);
      await Deno.writeTextFile(verifyPath, neutralizeLeadingDenoLintIgnore(source));
      const syntax = await verifyModuleSyntaxViaDenoLint(resolvedRoot, verifyPath);
      if (!syntax.ok) {
        throw new Error(
          `Failed to parse remote dependency for ${label}: ${mod.specifier} (${syntax.error})`,
        );
      }
      if (ext === '.tsx' || ext === '.jsx') {
        const transpiled = await jsxTranspiler.transpile(resolvedRoot, source, ext);
        if (!transpiled.ok) {
          throw new Error(
            `Failed to transpile remote JSX dependency for ${label}: ${mod.specifier} (${transpiled.error})`,
          );
        }
      }
    }
    for (const dataMod of dataModules) {
      await verifyDataModuleSyntax(
        resolvedRoot,
        label,
        dataMod.specifier,
        dataMod.mediaType,
        tempDir,
        jsxTranspiler,
      );
    }
  } finally {
    await Deno.remove(tempDir, { recursive: true }).catch(() => {});
  }
}

async function discoverLocalModulesViaDenoInfo(
  resolvedRoot: string,
  entrypointAbs: string,
  configPath: string | undefined,
  cachedOnly: boolean,
  getModulesCacheDir: () => Promise<string | null>,
  getImportMap: () => Promise<NormalizedImportMap>,
  getProbeBase: () => Promise<ProbeConfigBase>,
  maxModules: number,
  jsxTranspiler: JsxSwcTranspiler,
): Promise<{
  readonly inspectedLocalPaths: string[];
  readonly discoveredLocalPaths: string[];
}> {
  const label = toProjectRelativePosix(resolvedRoot, entrypointAbs) ?? entrypointAbs;
  const offline = await runDenoInfoJson(
    resolvedRoot,
    entrypointAbs,
    configPath,
    false,
    jsxTranspiler,
  );
  if (!offline) return { inspectedLocalPaths: [], discoveredLocalPaths: [] };

  if (cachedOnly) {
    if (offline.hasCodeErrors) {
      await runCachedOnlyDependencyProbe(
        resolvedRoot,
        toFileUrl(entrypointAbs).href,
        label,
        configPath,
      );
    }
    if (offline.unresolvedNonHttpEntries.length > 0) {
      await verifyCachedExternalDependencies(
        resolvedRoot,
        label,
        offline.unresolvedNonHttpEntries,
        await getProbeBase(),
      );
    }
    if (offline.dataCodeModules.length > 0) {
      await verifyDiscoveredCodeModulesSyntax(
        resolvedRoot,
        label,
        [],
        offline.dataCodeModules,
        jsxTranspiler,
      );
    }
    if (offline.unresolvedRemoteHttpEntries.length > 0) {
      const importMap = await getImportMap();
      const probeBase = await getProbeBase();
      const remoteLocalPaths = await traverseCachedRemoteModules(
        resolvedRoot,
        label,
        offline.unresolvedRemoteHttpEntries,
        configPath,
        await getModulesCacheDir(),
        importMap,
        probeBase,
        maxModules,
        jsxTranspiler,
      );
      return {
        inspectedLocalPaths: offline.localPaths,
        discoveredLocalPaths: remoteLocalPaths,
      };
    }
    return { inspectedLocalPaths: offline.localPaths, discoveredLocalPaths: [] };
  }

  if (offline.unresolvedRemoteHttpEntries.length > 0) {
    const online = await runDenoInfoJson(
      resolvedRoot,
      entrypointAbs,
      configPath,
      true,
      jsxTranspiler,
    );
    if (!online) {
      throw new Error(`Failed to inspect remote dependencies for ${label}`);
    }
    if (online.unresolvedRemoteHttpErrors.length > 0) {
      const first = online.unresolvedRemoteHttpErrors[0];
      throw new Error(
        `Failed to resolve remote dependency for ${label}: ${first.specifier} (${first.error})`,
      );
    }
    if (online.remoteCodeModules.length > 0 || online.dataCodeModules.length > 0) {
      await verifyDiscoveredCodeModulesSyntax(
        resolvedRoot,
        label,
        online.remoteCodeModules,
        online.dataCodeModules,
        jsxTranspiler,
      );
    }
    return { inspectedLocalPaths: online.localPaths, discoveredLocalPaths: [] };
  }

  if (offline.dataCodeModules.length > 0) {
    await verifyDiscoveredCodeModulesSyntax(
      resolvedRoot,
      label,
      [],
      offline.dataCodeModules,
      jsxTranspiler,
    );
  }

  return { inspectedLocalPaths: offline.localPaths, discoveredLocalPaths: [] };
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

function extractTypeFromObjectLiteral(
  tokens: readonly JsToken[],
  openBraceIdx: number,
): string | undefined {
  if (tokens[openBraceIdx]?.kind !== 'punct' || tokens[openBraceIdx].text !== '{') {
    return undefined;
  }
  let depth = 1;
  for (let m = openBraceIdx + 1; m < tokens.length; m += 1) {
    const tok = tokens[m];
    if (tok.kind === 'punct') {
      if (tok.text === '{') {
        depth += 1;
        continue;
      }
      if (tok.text === '}') {
        depth -= 1;
        if (depth === 0) return undefined;
        continue;
      }
      if (tok.text === ';') return undefined;
      continue;
    }
    if (depth !== 1) continue;
    const prev = tokens[m - 1];
    const isPropKeyStart = prev?.kind === 'punct' && (prev.text === '{' || prev.text === ',');
    const isTypeKey = (tok.kind === 'ident' && tok.text === 'type') ||
      (tok.kind === 'string' && tok.value === 'type');
    if (
      isPropKeyStart &&
      isTypeKey &&
      tokens[m + 1]?.kind === 'punct' &&
      tokens[m + 1].text === ':' &&
      (tokens[m + 2]?.kind === 'string' || tokens[m + 2]?.kind === 'template-plain')
    ) {
      return tokens[m + 2].value;
    }
  }
  return undefined;
}

function extractImportTypeAfterStaticSpec(
  tokens: readonly JsToken[],
  specIdx: number,
): string | undefined {
  const kwTok = tokens[specIdx + 1];
  if (kwTok?.kind !== 'ident' || (kwTok.text !== 'with' && kwTok.text !== 'assert')) {
    return undefined;
  }
  return extractTypeFromObjectLiteral(tokens, specIdx + 2);
}

function extractDynamicImportType(
  tokens: readonly JsToken[],
  commaIdx: number,
): string | undefined {
  if (tokens[commaIdx + 1]?.kind !== 'punct' || tokens[commaIdx + 1].text !== '{') {
    return undefined;
  }
  let depth = 1;
  for (let m = commaIdx + 2; m < tokens.length; m += 1) {
    const tok = tokens[m];
    if (tok.kind === 'punct') {
      if (tok.text === '{') {
        depth += 1;
        continue;
      }
      if (tok.text === '}') {
        depth -= 1;
        if (depth === 0) return undefined;
        continue;
      }
      continue;
    }
    if (depth !== 1) continue;
    const prev = tokens[m - 1];
    const isPropKeyStart = prev?.kind === 'punct' && (prev.text === '{' || prev.text === ',');
    const isWithOrAssert =
      (tok.kind === 'ident' && (tok.text === 'with' || tok.text === 'assert')) ||
      (tok.kind === 'string' && (tok.value === 'with' || tok.value === 'assert'));
    if (
      isPropKeyStart &&
      isWithOrAssert &&
      tokens[m + 1]?.kind === 'punct' &&
      tokens[m + 1].text === ':'
    ) {
      return extractTypeFromObjectLiteral(tokens, m + 2);
    }
  }
  return undefined;
}

function extractStaticImportSpec(
  tokens: readonly JsToken[],
  startIdx: number,
): ImportReference | null {
  const kw = tokens[startIdx];
  if (kw.kind !== 'ident' || (kw.text !== 'import' && kw.text !== 'export')) {
    return null;
  }
  if (tokens[startIdx - 1]?.text === '.') return null;

  const next = tokens[startIdx + 1];
  if (!next) return null;
  if (next.kind === 'ident' && next.text === 'type') {
    const afterNext = tokens[startIdx + 2];
    if (
      kw.text === 'import' &&
      afterNext &&
      (
        (afterNext.kind === 'punct' && (afterNext.text === '{' || afterNext.text === '*')) ||
        (afterNext.kind === 'ident' && afterNext.text !== 'from' && afterNext.text !== 'as')
      )
    ) {
      return null;
    }
    if (
      kw.text === 'export' &&
      afterNext?.kind === 'punct' &&
      (afterNext.text === '{' || afterNext.text === '*')
    ) {
      return null;
    }
  }
  if (kw.text === 'import') {
    if (next.kind === 'punct' && (next.text === '(' || next.text === '.')) {
      return null;
    }
    if (next.kind === 'string') {
      const importType = extractImportTypeAfterStaticSpec(tokens, startIdx + 1);
      return importType ? { specifier: next.value, importType } : { specifier: next.value };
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
      const importType = extractImportTypeAfterStaticSpec(tokens, m + 1);
      return importType
        ? { specifier: tokens[m + 1].value, importType }
        : { specifier: tokens[m + 1].value };
    }
  }
  return null;
}

interface JsxSwcTranspiler {
  readonly transpile: (
    resolvedRoot: string,
    rawSource: string,
    extension: '.tsx' | '.jsx',
  ) => Promise<
    { readonly ok: true; readonly code: string } | { readonly ok: false; readonly error: string }
  >;
  readonly dispose: () => Promise<void>;
}

async function findFileByName(dirAbs: string, targetName: string): Promise<string | null> {
  const stack: string[] = [dirAbs];
  while (stack.length > 0) {
    const current = stack.pop()!;
    try {
      for await (const entry of Deno.readDir(current)) {
        const entryAbs = resolve(current, entry.name);
        if (entry.isFile && entry.name === targetName) {
          return entryAbs;
        }
        if (entry.isDirectory) {
          stack.push(entryAbs);
        }
      }
    } catch {
      // Ignore missing or unreadable cache directories.
    }
  }
  return null;
}

function createJsxSwcTranspiler(): JsxSwcTranspiler {
  let setupPromise:
    | Promise<{
      readonly dir: string;
      readonly emitDenoDir: string;
    }>
    | null = null;

  const ensureSetup = () => {
    if (!setupPromise) {
      setupPromise = (async () => {
        const dir = await Deno.makeTempDir({ prefix: 'netscript-jsx-emit-' });
        const emitDenoDir = resolve(dir, 'deno-dir');
        await Deno.mkdir(emitDenoDir, { recursive: true });
        return {
          dir,
          emitDenoDir,
        };
      })();
    }
    return setupPromise;
  };

  return {
    async transpile(
      _resolvedRoot: string,
      rawSource: string,
      extension: '.tsx' | '.jsx',
    ): Promise<
      { readonly ok: true; readonly code: string } | { readonly ok: false; readonly error: string }
    > {
      try {
        const {
          dir,
          emitDenoDir,
        } = await ensureSetup();
        const seq = ++tempInspectSeq;
        const runDir = resolve(dir, `run-${seq}`);
        await Deno.mkdir(runDir, { recursive: true });
        const emptyJsPath = resolve(runDir, 'empty.js');
        const emptyJsonPath = resolve(runDir, 'empty.json');
        const emptyJsUrl = toFileUrl(emptyJsPath).href;
        const emptyJsonUrl = toFileUrl(emptyJsonPath).href;
        const inputFilename = `input-${seq}${extension}`;
        const inputPath = resolve(runDir, inputFilename);
        const inputUrl = toFileUrl(inputPath).href;
        const configPath = resolve(runDir, 'deno.json');
        const baseCompilerConfig = {
          workspace: [],
          nodeModulesDir: 'none',
          unstable: ['raw-imports'],
          compilerOptions: {
            jsx: 'react',
            jsxFactory: 'h',
            jsxFragmentFactory: 'Fragment',
          },
        };
        let emittedPath: string | null = null;
        await Deno.writeTextFile(emptyJsPath, 'export default {};\n');
        await Deno.writeTextFile(emptyJsonPath, '{}\n');
        await Deno.writeTextFile(inputPath, rawSource);
        await Deno.writeTextFile(configPath, JSON.stringify(baseCompilerConfig));
        try {
          const infoCmd = new Deno.Command('deno', {
            args: [
              'info',
              '--json',
              '--no-lock',
              '--no-remote',
              '--no-npm',
              '--unstable-raw-imports',
              `--config=${configPath}`,
              inputUrl,
            ],
            cwd: runDir,
            env: { DENO_DIR: emitDenoDir, NO_COLOR: '1' },
            stdin: 'null',
            stdout: 'piped',
            stderr: 'piped',
          });
          const infoOutput = await infoCmd.output();
          if (!infoOutput.success) {
            const stderr = stripAnsiEscapes(new TextDecoder().decode(infoOutput.stderr)).trim();
            return {
              ok: false,
              error: stderr || `deno info exited with code ${infoOutput.code}`,
            };
          }
          const parsed = JSON.parse(new TextDecoder().decode(infoOutput.stdout)) as DenoInfoJson;
          if (!Array.isArray(parsed.modules)) {
            return { ok: false, error: 'missing modules list in deno info output' };
          }
          const targetSpec = parsed.roots?.[0] ?? inputUrl;
          const rootMod = parsed.modules.find((mod) => mod.specifier === targetSpec);
          if (!rootMod) {
            return { ok: false, error: 'missing root module entry in deno info output' };
          }
          if (typeof rootMod.error === 'string') {
            return { ok: false, error: rootMod.error };
          }

          const emptySlashJsUrl = 'data:application/javascript,export%20default%20{};#/';
          const emptySlashJsonUrl = 'data:application/json,{}#/';
          const imports: Record<string, string> = Object.create(null);
          const setStub = (key: string, isJson: boolean) => {
            if (!key) return;
            const target = key.endsWith('/')
              ? (isJson ? emptySlashJsonUrl : emptySlashJsUrl)
              : (isJson ? emptyJsonUrl : emptyJsUrl);
            if (!Object.hasOwn(imports, key) || isJson) {
              imports[key] = target;
            }
          };
          const stubSpec = (spec: unknown, isJson: boolean) => {
            if (typeof spec !== 'string' || spec.length === 0 || spec.startsWith('node:')) return;
            if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')) {
              try {
                setStub(new URL(spec, inputUrl).href, isJson);
              } catch {
                // Ignore invalid relative specifiers cleanly.
              }
            } else {
              setStub(spec, isJson);
            }
          };

          for (const dep of rootMod.dependencies ?? []) {
            if (
              (dep.code === undefined && dep.type === undefined) ||
              typeof dep.specifier !== 'string'
            ) {
              continue;
            }
            const isJson = dep.assertionType === 'json';
            stubSpec(dep.specifier, isJson);
            stubSpec(dep.code?.specifier, isJson);
            stubSpec(dep.type?.specifier, isJson);
          }
          if (rootMod.typesDependency) {
            stubSpec(rootMod.typesDependency.specifier, false);
            stubSpec(rootMod.typesDependency.dependency?.specifier, false);
          }

          await Deno.writeTextFile(
            configPath,
            JSON.stringify({
              ...baseCompilerConfig,
              imports,
            }),
          );

          const cacheCmd = new Deno.Command('deno', {
            args: [
              'cache',
              '--no-lock',
              '--no-remote',
              '--no-npm',
              '--unstable-raw-imports',
              `--config=${configPath}`,
              inputUrl,
            ],
            cwd: runDir,
            env: { DENO_DIR: emitDenoDir, NO_COLOR: '1' },
            stdin: 'null',
            stdout: 'null',
            stderr: 'piped',
          });
          const cacheOutput = await cacheCmd.output();
          if (!cacheOutput.success) {
            const stderr = stripAnsiEscapes(new TextDecoder().decode(cacheOutput.stderr)).trim();
            return {
              ok: false,
              error: stderr || `deno cache exited with code ${cacheOutput.code}`,
            };
          }

          emittedPath = await findFileByName(resolve(emitDenoDir, 'gen'), `${inputFilename}.js`);
          if (!emittedPath) {
            return { ok: false, error: `missing emitted JavaScript for ${inputFilename}` };
          }
          const emittedRaw = await Deno.readTextFile(emittedPath);
          return { ok: true, code: stripDenoCacheMetadata(emittedRaw) };
        } finally {
          await Deno.remove(runDir, { recursive: true }).catch(() => {});
          if (emittedPath) {
            await Deno.remove(emittedPath).catch(() => {});
          }
        }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    async dispose(): Promise<void> {
      if (!setupPromise) return;
      try {
        const { dir } = await setupPromise;
        await Deno.remove(dir, { recursive: true }).catch(() => {});
      } catch {
        // Ignore cleanup failures after a failed temp dir setup.
      }
    },
  };
}

export function extractModuleReferences(
  source: string,
  isJsxFallback: boolean,
): {
  readonly localImports: readonly ImportReference[];
  readonly dynamicImports: readonly ImportReference[];
  readonly urlWorkerSpecs: readonly string[];
  readonly clusterUrl: boolean;
  readonly dynamicWorker: boolean;
  readonly dynamicWorkerOffsets: readonly number[];
  readonly stringWorkerSpecs: readonly string[];
} {
  let clusterUrl = false;
  const dynamicWorkerOffsets: number[] = [];
  const tokens = tokenizeJs(source, isJsxFallback ? { jsx: true } : undefined);
  const localImports: ImportReference[] = [];
  const dynamicImports: ImportReference[] = [];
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
        const importType = tokens[k + 3].text === ','
          ? extractDynamicImportType(tokens, k + 3)
          : undefined;
        dynamicImports.push(
          importType
            ? { specifier: tokens[k + 2].value, importType }
            : { specifier: tokens[k + 2].value },
        );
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
      // The cluster listener forwards an optional workerUrl. Its presence in
      // the import graph alone does not declare a cluster for this service.
      else if (tokens[k + 4]?.text !== '.' || tokens[k + 5]?.text !== 'workerUrl') {
        dynamicWorkerOffsets.push(tok.start);
      }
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
        clusterUrl = true;
        urlWorkerSpecs.push(urlSpec);
        continue;
      }
      const lit = tokens[k + 2];
      if (lit && (lit.kind === 'string' || lit.kind === 'template-plain')) {
        clusterUrl = true;
        stringWorkerSpecs.push(lit.value);
      } else if (lit?.text === 'new' && tokens[k + 3]?.text === 'URL') {
        clusterUrl = true;
        dynamicWorkerOffsets.push(tok.start);
      }
    }
  }

  return {
    localImports,
    dynamicImports,
    urlWorkerSpecs,
    stringWorkerSpecs,
    clusterUrl,
    dynamicWorker: dynamicWorkerOffsets.length > 0,
    dynamicWorkerOffsets,
  };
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
  jsxTranspiler: JsxSwcTranspiler,
): Promise<ReturnType<typeof extractModuleReferences> | null> {
  let rawSource: string;
  try {
    rawSource = await Deno.readTextFile(filePath);
  } catch {
    return null;
  }
  const extMatch = filePath.match(/\.[jt]sx$/i);
  if (extMatch) {
    const ext = extMatch[0].toLowerCase() as '.tsx' | '.jsx';
    const transpiled = await jsxTranspiler.transpile(resolvedRoot, rawSource, ext);
    if (!transpiled.ok) {
      const label = toProjectRelativePosix(resolvedRoot, filePath) ?? filePath;
      throw new Error(
        `Failed to transpile JSX module ${label} for worker discovery: ${transpiled.error}`,
      );
    }
    return extractModuleReferences(transpiled.code, false);
  }
  return extractModuleReferences(rawSource, false);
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
  let cachedModulesCacheDir: string | null | undefined;
  const getModulesCacheDir = async (): Promise<string | null> => {
    if (cachedModulesCacheDir === undefined) {
      cachedModulesCacheDir = await getDenoModulesCacheDir(resolvedRoot);
    }
    return cachedModulesCacheDir;
  };
  let cachedImportMap: NormalizedImportMap | undefined;
  const getImportMap = async (): Promise<NormalizedImportMap> => {
    if (cachedImportMap === undefined) {
      cachedImportMap = await loadProjectImportMap(resolvedRoot, configPath);
    }
    return cachedImportMap;
  };
  let cachedProbeBase: ProbeConfigBase | undefined;
  const getProbeBase = async (): Promise<ProbeConfigBase> => {
    if (cachedProbeBase === undefined) {
      cachedProbeBase = await loadProbeConfigBase(resolvedRoot, configPath, await getImportMap());
    }
    return cachedProbeBase;
  };
  const discovered: string[] = [];
  const seen = new Set<string>();
  const visitedModules = new Set<string>();
  const seenModules = new Set<string>();
  const knownViaDenoInfo = new Set<string>();
  const primaryQueue: string[] = [];
  const includeDirQueue: string[] = [];
  let scanLimitExceeded = false;
  const jsxTranspiler = createJsxSwcTranspiler();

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

      const refs = await readAndExtractModuleReferences(resolvedRoot, file, jsxTranspiler);
      if (!refs) continue;

      let needsDenoInfo = file === entrypointAbs ||
        refs.dynamicImports.length > 0 ||
        /\.[jt]sx$/i.test(file);
      for (const ref of refs.localImports) {
        const trimmed = ref.specifier.trim();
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
        } else if (!/^blob:/i.test(trimmed)) {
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
          getModulesCacheDir,
          getImportMap,
          getProbeBase,
          maxScannedModules,
          jsxTranspiler,
        );
        for (const modPath of denoInfoModules.inspectedLocalPaths) {
          knownViaDenoInfo.add(modPath);
          enqueueModule(modPath, activeQueue);
        }
        for (const modPath of denoInfoModules.discoveredLocalPaths) {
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

  try {
    await drainQueue(primaryQueue);
    for (const dirAbs of includeDirRoots) {
      if (scanLimitExceeded) break;
      await walkIncludeDirectory(dirAbs);
    }
    if (!scanLimitExceeded) {
      await drainQueue(includeDirQueue);
    }
  } finally {
    await jsxTranspiler.dispose();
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
