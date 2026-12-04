/** Build per-target Deno compile config content for single-binary targets. */
import { dirname, join, relative, resolve } from '@std/path';
import { discoverWorkspace } from '@netscript/config';
import { COMPILE_CONFIG, DEFAULT_BUNDLE_EXTERNAL_IMPORTS } from '../../../constants/windows.ts';

// ============================================================================
// COMPILE CONFIG BUILDER
// ============================================================================

const DEFAULT_UNSTABLE_FLAGS = ['kv', 'temporal', 'tsgo', 'worker-options', 'raw-imports'];

const DEFAULT_COMPILER_OPTIONS: Record<string, unknown> = {
  strict: true,
  noImplicitAny: true,
  noImplicitReturns: true,
  noUnusedLocals: false,
  noUnusedParameters: false,
};

const JSX_COMPILER_OPTION_KEYS = [
  'jsx',
  'jsxImportSource',
  'jsxFactory',
  'jsxFragmentFactory',
  'jsxPrecompileSkipElements',
] as const;

interface RootDenoJsonShape {
  unstable?: string[];
  catalog?: Record<string, string>;
  imports?: Record<string, string>;
  importMap?: string;
  scopes?: Record<string, Record<string, string>>;
  compilerOptions?: Record<string, unknown>;
}

function rebaseRelativeMapping(
  projectRoot: string,
  baseDir: string,
  target: string,
): string {
  if (!target.startsWith('./') && !target.startsWith('../')) {
    return target;
  }
  const abs = resolve(baseDir, target);
  let rel = relative(resolve(projectRoot), abs).replaceAll('\\', '/');
  if (rel === '') {
    rel = '.';
  } else if (rel !== '.' && !rel.startsWith('./') && !rel.startsWith('../')) {
    rel = `./${rel}`;
  }
  if (target.endsWith('/') && !rel.endsWith('/')) {
    rel = `${rel}/`;
  }
  return rel;
}

function mergeStringMap(
  dest: Record<string, string>,
  source: unknown,
  projectRoot: string,
  baseDir: string,
): void {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return;
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    if (typeof value === 'string') {
      const rebasedKey = rebaseRelativeMapping(projectRoot, baseDir, key);
      dest[rebasedKey] = rebaseRelativeMapping(projectRoot, baseDir, value);
    }
  }
}

function mergeScopes(
  dest: Record<string, Record<string, string>>,
  source: unknown,
  projectRoot: string,
  baseDir: string,
): void {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return;
  for (const [rawScope, mapping] of Object.entries(source as Record<string, unknown>)) {
    const scopeKey = rebaseRelativeMapping(projectRoot, baseDir, rawScope);
    const scopeDest: Record<string, string> = Object.hasOwn(dest, scopeKey)
      ? dest[scopeKey]
      : Object.create(null);
    mergeStringMap(scopeDest, mapping, projectRoot, baseDir);
    if (Object.keys(scopeDest).length > 0) {
      dest[scopeKey] = scopeDest;
    }
  }
}

function buildCompilerOptions(rootOptions?: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...DEFAULT_COMPILER_OPTIONS };
  if (!rootOptions || typeof rootOptions !== 'object') {
    return merged;
  }
  for (const key of JSX_COMPILER_OPTION_KEYS) {
    if (rootOptions[key] !== undefined) {
      merged[key] = rootOptions[key];
    }
  }
  return merged;
}

function stringifyCompileConfig(
  imports: Record<string, string>,
  workspace?: string[],
  unstable: string[] = DEFAULT_UNSTABLE_FLAGS,
  catalog?: Record<string, string>,
  scopes?: Record<string, Record<string, string>>,
  compilerOptions: Record<string, unknown> = DEFAULT_COMPILER_OPTIONS,
): string {
  return JSON.stringify(
    {
      version: '1.0.0',
      nodeModulesDir: 'none',
      minimumDependencyAge: 0,
      ...(catalog && Object.keys(catalog).length > 0 ? { catalog } : {}),
      imports,
      ...(scopes && Object.keys(scopes).length > 0 ? { scopes } : {}),
      ...(workspace ? { workspace } : {}),
      unstable,
      compilerOptions,
    },
    null,
    2,
  );
}

/**
 * Build the JSON content for the per-target temp compile config.
 *
 * Derives the workspace array from the root deno.json at runtime, filtering
 * out `apps/*` entries (frontend packages bring Vite/Tailwind into the
 * resolution graph, bloating binaries). Falls back to the COMPILE_CONFIG
 * constant if deno.json cannot be read.
 *
 * @param projectRoot    Absolute path to the project root
 * @param workspaceOverride  Optional explicit workspace array (from config.deploy.targets.windows.workspace)
 * @param bundleExternalImports  npm specifier rewrites for externalized packages
 */
export async function buildCompileConfig(
  projectRoot: string,
  workspaceOverride?: string[],
  bundleExternalImports?: Record<string, string>,
  includeAppPath?: string,
): Promise<string> {
  const externalImports = bundleExternalImports ?? DEFAULT_BUNDLE_EXTERNAL_IMPORTS;

  let rootDenoJson: RootDenoJsonShape | undefined;
  try {
    rootDenoJson = JSON.parse(
      await Deno.readTextFile(join(projectRoot, 'deno.json')),
    ) as RootDenoJsonShape;
  } catch {
    rootDenoJson = undefined;
  }

  const imports: Record<string, string> = Object.create(null);
  const scopes: Record<string, Record<string, string>> = Object.create(null);
  if (typeof rootDenoJson?.importMap === 'string' && rootDenoJson.importMap.length > 0) {
    const importMapAbs = resolve(projectRoot, rootDenoJson.importMap);
    const importMapDir = dirname(importMapAbs);
    try {
      const importMapJson = JSON.parse(await Deno.readTextFile(importMapAbs)) as {
        imports?: Record<string, unknown>;
        scopes?: Record<string, unknown>;
      };
      mergeStringMap(imports, importMapJson.imports, projectRoot, importMapDir);
      mergeScopes(scopes, importMapJson.scopes, projectRoot, importMapDir);
    } catch {
      // Best-effort: continue with inline root deno.json imports if external map is unreadable.
    }
  }
  mergeStringMap(imports, rootDenoJson?.imports, projectRoot, projectRoot);
  mergeScopes(scopes, rootDenoJson?.scopes, projectRoot, projectRoot);
  Object.assign(imports, externalImports);

  const compilerOptions = buildCompilerOptions(rootDenoJson?.compilerOptions);
  const resolvedScopes = Object.keys(scopes).length > 0 ? scopes : undefined;

  // Use explicit override if provided
  if (workspaceOverride) {
    return stringifyCompileConfig(
      imports,
      workspaceOverride,
      rootDenoJson?.unstable ?? DEFAULT_UNSTABLE_FLAGS,
      rootDenoJson?.catalog,
      resolvedScopes,
      compilerOptions,
    );
  }

  // Derive workspace from the named Deno workspace members, filtering apps/*.
  try {
    const workspace = (await discoverWorkspace(projectRoot)).members
      .map((member) => member.path)
      .filter((entry) => !entry.startsWith('apps/') && entry !== 'apps');

    // Include the specific app workspace member if compiling an app target
    // (exclude other apps to avoid cross-contamination of import maps)
    if (includeAppPath) {
      workspace.push(includeAppPath);
    }

    if (workspace.length > 0) {
      return stringifyCompileConfig(
        imports,
        workspace,
        rootDenoJson?.unstable ?? DEFAULT_UNSTABLE_FLAGS,
        rootDenoJson?.catalog,
        resolvedScopes,
        compilerOptions,
      );
    }
  } catch {
    // Fall through to the root deno.json unstable flags / static fallback.
  }

  if (rootDenoJson) {
    return stringifyCompileConfig(
      imports,
      undefined,
      rootDenoJson.unstable ?? DEFAULT_UNSTABLE_FLAGS,
      rootDenoJson.catalog,
      resolvedScopes,
      compilerOptions,
    );
  }

  // Fallback: use the compiled-in base config (no hardcoded workspace members).
  return COMPILE_CONFIG.content;
}
