/** Build per-target Deno compile config content for single-binary targets. */
import { join } from '@std/path';
import { discoverWorkspace } from '@netscript/config';
import { COMPILE_CONFIG, DEFAULT_BUNDLE_EXTERNAL_IMPORTS } from '../../../constants/windows.ts';

// ============================================================================
// COMPILE CONFIG BUILDER
// ============================================================================

const DEFAULT_UNSTABLE_FLAGS = ['kv', 'temporal', 'tsgo', 'worker-options', 'raw-imports'];

const DEFAULT_COMPILER_OPTIONS = {
  strict: true,
  noImplicitAny: true,
  noImplicitReturns: true,
  noUnusedLocals: false,
  noUnusedParameters: false,
};

function stringifyCompileConfig(
  imports: Record<string, string>,
  workspace?: string[],
  unstable: string[] = DEFAULT_UNSTABLE_FLAGS,
  catalog?: Record<string, string>,
): string {
  return JSON.stringify(
    {
      version: '1.0.0',
      nodeModulesDir: 'none',
      minimumDependencyAge: 0,
      ...(catalog && Object.keys(catalog).length > 0 ? { catalog } : {}),
      imports,
      ...(workspace ? { workspace } : {}),
      unstable,
      compilerOptions: DEFAULT_COMPILER_OPTIONS,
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
  const imports = bundleExternalImports ?? DEFAULT_BUNDLE_EXTERNAL_IMPORTS;

  let rootDenoJson: { unstable?: string[]; catalog?: Record<string, string> } | undefined;
  try {
    rootDenoJson = JSON.parse(await Deno.readTextFile(join(projectRoot, 'deno.json'))) as {
      unstable?: string[];
      catalog?: Record<string, string>;
    };
  } catch {
    rootDenoJson = undefined;
  }

  // Use explicit override if provided
  if (workspaceOverride) {
    return stringifyCompileConfig(
      imports,
      workspaceOverride,
      rootDenoJson?.unstable ?? DEFAULT_UNSTABLE_FLAGS,
      rootDenoJson?.catalog,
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
    );
  }

  // Fallback: use the compiled-in base config (no hardcoded workspace members).
  return COMPILE_CONFIG.content;
}
