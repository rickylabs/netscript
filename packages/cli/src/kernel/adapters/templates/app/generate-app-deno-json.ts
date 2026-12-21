/**
 * @module infra/templates/app/generate-app-deno-json
 *
 * Tier 1 generator for the Fresh app's `deno.json`.
 *
 * Produces a workspace member config with the app's direct Fresh, Preact,
 * Vite, and NetScript imports plus a scoped package name.
 */

import {
  resolveLocalImportSpecifier,
  resolveNetScriptImports,
} from '../../scaffold/import-resolver.ts';
import { SCAFFOLD_APP_IMPORTS } from '../../../constants/scaffold/scaffold-app-catalog.ts';
import { SCAFFOLD_PACKAGES } from '../../../constants/scaffold/scaffold-packages.ts';
import type { JsrResolverPort } from '../../../ports/jsr-resolver-port.ts';
import type { PackageSourceMode } from '../../../domain/scaffold/scaffold-options.ts';
import { assertCoherentNetScriptWebRuntimeImports } from '../../../domain/dependency-closures/netscript-web-runtime-closure.ts';

/** Options for generating the app-level `deno.json`. */
export interface AppDenoJsonOptions {
  /** Project name for scoped package name. */
  readonly projectName: string;
  /** App name (e.g. `dashboard`). */
  readonly appName: string;
  /** Import mode for NetScript package references. */
  readonly importMode: PackageSourceMode;
  /** Depth-adjusted local base path (when `importMode` is `'local'`). */
  readonly localBase?: string;
  /**
   * Retained for backward compatibility with older scaffold callers.
   * Resource deno.json files always declare their direct imports now.
   */
  readonly packagesAsWorkspaceMembers?: boolean;
  /** Registry resolver used for public scaffold imports. */
  readonly jsrResolver?: JsrResolverPort;
}

/**
 * Generate the contents of `apps/{appName}/deno.json`.
 *
 * NetScript packages are resolved via {@link resolveNetScriptImports}
 * using the caller's depth-adjusted `localBase`, then narrowed to the
 * direct imports used by the scaffolded app source files.
 *
 * @param options - Project, app naming, and import resolution options.
 * @returns Serialized JSON string with trailing newline.
 */
export function generateAppDenoJson(options: AppDenoJsonOptions): string {
  const resolvedImports = options.importMode === 'jsr' && options.jsrResolver
    ? options.jsrResolver.resolveImports([
      SCAFFOLD_PACKAGES.NETSCRIPT_CONFIG,
      SCAFFOLD_PACKAGES.NETSCRIPT_SDK_IN_PROCESS,
      SCAFFOLD_PACKAGES.NETSCRIPT_SDK_DISCOVERY,
      SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS_CONTRACTS,
      SCAFFOLD_PACKAGES.NETSCRIPT_STREAMS_CORE,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_RUNTIME,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_VITE,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_DEFER_ISLAND,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_BUILDERS,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_QUERY,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_ROUTE,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_SERVER,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_VITE,
      SCAFFOLD_PACKAGES.NETSCRIPT_CHARTS,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI,
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI_INTERACTIVE,
      SCAFFOLD_PACKAGES.NETSCRIPT_SDK,
      SCAFFOLD_PACKAGES.NETSCRIPT_MCP,
      SCAFFOLD_PACKAGES.NETSCRIPT_SDK_CLIENT,
      SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY,
      SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY_CLIENT,
    ])
    : resolveNetScriptImports(options.importMode, options.localBase);
  const contractsImport = {
    [`@${options.projectName}/contracts`]: '../../contracts/mod.ts',
  };
  const directNetScriptImports = {
    [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_IN_PROCESS]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_SDK_IN_PROCESS],
    [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_DISCOVERY]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_SDK_DISCOVERY],
    [SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS_CONTRACTS]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_WORKERS_CONTRACTS],
    [SCAFFOLD_PACKAGES.NETSCRIPT_STREAMS_CORE]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_STREAMS_CORE],
    [SCAFFOLD_PACKAGES.NETSCRIPT_CONFIG]: resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_CONFIG],
    [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH]: resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_FRESH],
    [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME],
    [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_RUNTIME]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_RUNTIME],
    [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_VITE]:
      resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_RUNTIME_VITE],
    [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_DEFER_ISLAND]: resolvedImports[
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_DEFER_ISLAND
    ],
    [SCAFFOLD_PACKAGES.NETSCRIPT_CHARTS]: resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_CHARTS],
    // Only an external checkout lacks the workspace package's subpath exports.
    ...(options.importMode === 'local' && !options.packagesAsWorkspaceMembers
      ? Object.fromEntries(
        ['compare', 'funnel', 'goal', 'hours', 'over-time', 'ranking', 'share', 'trend'].map((
          name,
        ) => [
          `@netscript/charts/${name}`,
          resolveLocalImportSpecifier(
            options.localBase ?? '../..',
            `packages/charts/src/questions/${name}.tsx`,
          ),
        ]),
      )
      : {}),
    [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI]: resolvedImports[
      SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI
    ],
    [SCAFFOLD_PACKAGES.NETSCRIPT_SDK]: resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_SDK],
    [SCAFFOLD_PACKAGES.NETSCRIPT_MCP]: resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_MCP],
    ...(options.importMode === 'local'
      ? {
        [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_BUILDERS]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_BUILDERS
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_QUERY]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_QUERY
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_ROUTE]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_ROUTE
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_SERVER]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_SERVER
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_VITE]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_VITE
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI_INTERACTIVE]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_FRESH_UI_INTERACTIVE
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_CLIENT]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_SDK_CLIENT
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY_CLIENT]: resolvedImports[
          SCAFFOLD_PACKAGES.NETSCRIPT_SDK_QUERY_CLIENT
        ],
      }
      : {}),
  };

  assertCoherentNetScriptWebRuntimeImports(directNetScriptImports);

  const config = {
    name: `@${options.projectName}/${options.appName}`,
    version: '0.0.0',
    exports: './main.ts',
    // Note: `workspace` field is intentionally omitted — it is only valid on
    // the root `deno.json`. Having it on a workspace member triggers
    // `Warning "workspace" field can only be specified in the workspace root`
    // in Deno 2.x.
    tasks: {
      check: 'deno fmt --check . && deno lint . && deno check',
      'deps:closure': 'deno run --allow-read .netscript/verify-dependency-closure.ts',
      // Running the import-map alias keeps dev and production on the pinned
      // Vite binary. An unversioned npm:vite would add a wildcard to the lock.
      dev:
        'deno task deps:closure && deno task --cwd ../.. deps:verify && deno run -A vite --configLoader native',
      build:
        'deno task deps:closure && deno task --cwd ../.. deps:verify && deno run --frozen -A vite build --configLoader native',
      serve: 'deno run --frozen -A vite preview --configLoader native',
      // The deployable output owns a standalone config. Keep workspace imports for
      // app plugins that load user modules dynamically from source at runtime.
      // The build copies packages it cannot bundle to .output/server/node_modules.
      // Manual mode lets the output import them. A unified service needs this.
      start:
        'deno run -A --unstable-no-legacy-abort --config=deno.json --node-modules-dir=manual .output/server/index.mjs',
    },
    lint: {
      rules: {
        tags: ['recommended'],
      },
    },
    exclude: ['**/.fresh/**', '**/.nitro/**', '**/.output/**'],
    imports: {
      '@app/': './',
      ...contractsImport,
      ...directNetScriptImports,
      ...SCAFFOLD_APP_IMPORTS,
    },
    compilerOptions: {
      lib: ['dom', 'dom.asynciterable', 'dom.iterable', 'deno.ns', 'deno.unstable'],
      jsx: 'precompile',
      jsxImportSource: 'preact',
      jsxPrecompileSkipElements: [
        'a',
        'img',
        'source',
        'body',
        'html',
        'head',
        'title',
        'meta',
        'script',
        'link',
        'style',
        'base',
        'noscript',
        'template',
      ],
      types: ['vite/client'],
    },
  };
  return JSON.stringify(config, null, 2) + '\n';
}
