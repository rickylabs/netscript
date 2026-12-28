/**
 * Vite integration for Fresh route manifests, aliases, and Preact resolution.
 *
 * @module
 */

import { resolve } from '@std/path';
import type * as Vite from 'vite';
import { createSignalsImporter, parseSignalsImport } from './signals-resolution.ts';
import { stylesheetPlugin } from './stylesheets.ts';
import { unifiedRuntimePlugin } from './unified-runtime.ts';
import { fresh } from '@netscript/fresh-runtime/vite';
import {
  type ConfigEnv,
  normalizePath,
  type Plugin,
  type UserConfig,
  type ViteDevServer,
} from 'vite';
import {
  isRouteManifestWatchPath,
  resolveNetScriptRouteManifestOptions,
  writeNetScriptPageModuleBindingsSync,
  writeNetScriptRouteManifestSync,
} from '../route/manifest.ts';
import type {
  NetScriptRouteManifestOptions,
  ResolvedNetScriptRouteManifestOptions,
} from '../route/manifest.ts';

export {
  discoverNetScriptRoutes,
  resolveNetScriptRouteManifestOptions,
  writeNetScriptRouteManifestSync,
} from '../route/manifest.ts';
export type {
  DiscoveredNetScriptRoute,
  NetScriptRouteManifestOptions,
  PageModuleRouteForm,
  ResolvedNetScriptRouteManifestOptions,
  WriteNetScriptRouteManifestResult,
} from '../route/manifest.ts';

const ROUTE_MANIFEST_WATCH_DEBOUNCE_MS = 25;
const ABSOLUTE_PATH_PATTERN = /^(?:[A-Za-z]:\/|\/)/;
const PREACT_IMPORT_PATTERN = /^(?:npm:\/?)?preact(?:@[^/]+)?(?:\/|$)/;

// Preserve dynamic CommonJS requires all the way through the Nitro bundle.
// `@ioredis/commands` is required by ioredis 6; `redis-parser` and
// `cluster-key-slot` remain for ioredis 5 consumers such as `@fedify/redis`.
const SERVER_ONLY_PREFIXES = [
  'ioredis',
  '@ioredis/commands',
  'redis-errors',
  'redis-parser',
  'cluster-key-slot',
  'standard-as-callback',
  'denque',
  '@fedify/redis',
];
const SERVER_EXTERNALS = SERVER_ONLY_PREFIXES.map((name) =>
  new RegExp('^(?:npm:/?)?' + name + '(?:@[^/]+)?(?:/|$)')
);

function resolveConfigPath(path: string): string {
  return ABSOLUTE_PATH_PATTERN.test(path) ? normalizePath(path) : normalizePath(resolve(path));
}

function joinConfigPath(basePath: string, childPath: string): string {
  const normalizedChild = normalizePath(childPath);
  if (ABSOLUTE_PATH_PATTERN.test(normalizedChild)) {
    return normalizedChild;
  }
  if (/^[A-Za-z]:\//.test(basePath)) {
    return normalizePath(`${basePath}/${normalizedChild}`);
  }
  return normalizePath(resolve(basePath, normalizedChild));
}

function defaultWorkspaceRoot(appRoot: string): string {
  if (/^[A-Za-z]:\//.test(appRoot)) {
    return normalizePath(appRoot.split('/').slice(0, -2).join('/'));
  }
  return normalizePath(resolve(appRoot, '../..'));
}

function resolveWatchedFilePath(appRoot: string, filePath: string): string {
  const normalized = normalizePath(filePath);
  return ABSOLUTE_PATH_PATTERN.test(normalized) ? normalized : joinConfigPath(appRoot, normalized);
}

/** Resolved Vite alias entry generated or accepted by the NetScript Vite plugin. */
export interface NetScriptViteAlias {
  /** Import specifier prefix or exact specifier to match. */
  find: string;
  /** Filesystem path that replaces the matched import specifier. */
  replacement: string;
}

/** Environment variable mapping injected into `import.meta.env`. */
export interface NetScriptViteEnvMapping {
  /** Source key read from the provided environment map. */
  source: string;
  /** Target `import.meta.env` key to define. */
  target: string;
  /** Fallback value used when the source key is absent. */
  fallback?: string;
}

/** Options accepted by the NetScript Fresh Vite plugin. */
export interface NetScriptVitePluginOptions {
  /** Override the deployment directory. Defaults to .output under the app root. */
  outputDir?: string;
  /** Enable the Fresh application build, with extra islands beyond file discovery.
   * Pass [] for file discovery alone. Either this or unifiedRuntime enables the app build. */
  islandSpecifiers?: readonly string[];
  /** Start the SSR composition root at production Nitro startup and await disposal on close. */
  unifiedRuntime?: {
    serverDir?: string | false;
    preset?: 'deno-server' | 'node-server' | 'bun';
    /**
     * When `false`, replaces `default-server-cache.ts` with a zero-import no-op in SSR
     * production builds so Rolldown prunes `_ssr/kv.mjs` (`@netscript/kv`). Defaults to `true`.
     */
    serverCache?: boolean;
    /**
     * Emit a non-listening `.output/server/fetch.mjs` entrypoint alongside `server/index.mjs`.
     * Defaults to `false`.
     */
    fetchEntry?: boolean;
  };
  /** Route files or directories excluded from discovery. */
  ignore?: readonly RegExp[];
  /** Fresh app root used for aliases and route manifest output. */
  appRoot?: string;
  /** Workspace root allowed through the Vite dev-server filesystem guard. */
  workspaceRoot?: string;
  /** Explicit Vite aliases to use instead of generated aliases. */
  aliasEntries?: NetScriptViteAlias[];
  /** App-root-relative directories used to generate aliases. */
  aliasDirectories?: string[];
  /** Alias prefix used for generated aliases. */
  aliasPrefix?: string;
  /** Additional paths watched by the Vite dev server. */
  watchPaths?: string[];
  /** Environment variable mappings to expose through `import.meta.env`. */
  envMappings?: NetScriptViteEnvMapping[];
  /** Environment source values used by `envMappings`. */
  env?: Record<string, string | undefined>;
  /** Additional filesystem paths allowed by the Vite dev server. */
  allowFsPaths?: string[];
  /** Whether to include `workspaceRoot` in the Vite filesystem allow-list. */
  includeWorkspaceRootInFsAllow?: boolean;
  /** Route manifest generation options. */
  routeManifest?: NetScriptRouteManifestOptions;
  /**
   * Whether the generator rewrites page modules to own the route-binding call
   * (WI-12). When `true` (default), Form A page modules receive the inline
   * `$route:` field and Form B/C page modules receive `.withRoute(...)`. When
   * `false`, page modules are left untouched and only the generated manifest
   * and routes modules are updated.
   */
  pageModuleRouteBinding?: boolean;
}

/** Vite config hook shape exposed without leaking Vite's private hook types. */
export type NetScriptViteConfigHook = (
  this: unknown,
  config: unknown,
  env: unknown,
) => object | null | void | Promise<object | null | void>;

/** Vite resolve hook shape exposed without leaking Vite's private hook types. */
export type NetScriptViteResolveIdHook = (
  this: unknown,
  source: string,
  importer?: string,
  options?: unknown,
) => string | null | false | void | Promise<string | null | false | void>;

/** Vite build-start hook shape exposed without leaking Vite's private hook types. */
export type NetScriptViteBuildStartHook = (
  this: unknown,
  options?: unknown,
) => void | Promise<void>;

/** Vite dev-server hook shape exposed without leaking Vite's private hook types. */
export type NetScriptViteConfigureServerHook = (
  this: unknown,
  server: unknown,
) => void | (() => void) | Promise<void | (() => void)>;

/** Package-owned Vite plugin shape returned by NetScript Fresh. */
export interface NetScriptVitePlugin {
  /** Vite plugin name. */
  readonly name: string;
  /** Vite plugin ordering hint. */
  readonly enforce?: 'pre' | 'post';
  /** Vite config hook used to emit aliases, env values, and SSR/build externalization. */
  readonly config?: NetScriptViteConfigHook;
  /** Vite resolve hook used for generated app aliases. */
  readonly resolveId?: NetScriptViteResolveIdHook;
  /** Vite build hook used to refresh route manifests. */
  readonly buildStart?: NetScriptViteBuildStartHook;
  /** Vite dev-server hook used for route manifest watches. */
  readonly configureServer?: NetScriptViteConfigureServerHook;
}

function dedupe(values: string[]): string[] {
  return Array.from(new Set(values));
}

function createAliasEntries(
  appRoot: string,
  aliasDirectories: string[],
  aliasPrefix: string,
): NetScriptViteAlias[] {
  return [
    ...aliasDirectories.map((directory) => ({
      find: `${aliasPrefix}/${directory}`,
      replacement: joinConfigPath(appRoot, directory),
    })),
    {
      find: aliasPrefix,
      replacement: normalizePath(appRoot),
    },
  ];
}

function buildDefineEntries(
  mappings: NetScriptViteEnvMapping[],
  envValues: Record<string, string | undefined>,
): Record<string, string> {
  const defineEntries: Record<string, string> = {};

  for (const mapping of mappings) {
    const value = envValues[mapping.source] ?? mapping.fallback;
    if (value === undefined) {
      continue;
    }

    defineEntries[`import.meta.env.${mapping.target}`] = JSON.stringify(value);
  }

  return defineEntries;
}

function resolveAliasImport(
  source: string,
  aliasEntries: NetScriptViteAlias[],
): string | undefined {
  for (const alias of aliasEntries) {
    if (source === alias.find) {
      return alias.replacement;
    }

    if (source.startsWith(`${alias.find}/`)) {
      const suffix = source.slice(alias.find.length + 1);
      if (ABSOLUTE_PATH_PATTERN.test(alias.replacement)) {
        return normalizePath(`${alias.replacement}/${suffix}`);
      }
      return normalizePath(resolve(alias.replacement, suffix));
    }
  }

  return undefined;
}

function toAliasImportSpecifier(
  appRoot: string,
  aliasPrefix: string,
  absoluteFilePath: string,
): string {
  const normalizedRoot = normalizePath(appRoot);
  const normalizedFile = normalizePath(absoluteFilePath);
  const relativePath = normalizedFile.startsWith(`${normalizedRoot}/`)
    ? normalizedFile.slice(normalizedRoot.length + 1)
    : normalizedFile;
  return `${aliasPrefix}/${relativePath}`;
}

function runPageModuleBinding(
  phase: 'init' | 'build' | 'watch',
  routeManifest: ResolvedNetScriptRouteManifestOptions,
  appRoot: string,
  aliasPrefix: string,
): void {
  const result = writeNetScriptPageModuleBindingsSync(routeManifest, {
    manifestImportSpecifier: toAliasImportSpecifier(
      appRoot,
      aliasPrefix,
      routeManifest.manifestOutputPath,
    ),
    routesImportSpecifier: toAliasImportSpecifier(
      appRoot,
      aliasPrefix,
      routeManifest.routesOutputPath,
    ),
  });

  for (const warning of result.warnings) {
    console.warn(`[vite-plugin-netscript] ${phase}: ${warning}`);
  }
}

function logRouteManifestResult(
  _phase: 'init' | 'build' | 'watch',
  _result: {
    changed: boolean;
    manifestChanged: boolean;
    routesChanged: boolean;
    manifestOutputPath: string;
    routesOutputPath: string;
    routeCount: number;
    boundRouteCount: number;
  },
  logLevel: 'silent' | 'changes' | 'verbose',
): void {
  if (logLevel === 'silent') {
    return;
  }
}

const PRUNED_SERVER_CACHE_ID = '\0netscript:pruned-server-cache';
const DEFINE_FRESH_APP_IMPORTER_RE = /\/runtime\/server\/define-fresh-app\.ts(?:$|\?)/;

function pruneDefaultServerCachePlugin() {
  return {
    name: 'netscript:prune-server-cache',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      if (
        (source === './default-server-cache.ts' || source.endsWith('/default-server-cache.ts')) &&
        importer !== undefined &&
        DEFINE_FRESH_APP_IMPORTER_RE.test(importer.replaceAll('\\', '/'))
      ) {
        return PRUNED_SERVER_CACHE_ID;
      }
      return null;
    },
    load(id: string) {
      if (id === PRUNED_SERVER_CACHE_ID) {
        return 'export function installDefaultServerCache() { return false; }\n';
      }
      return null;
    },
  };
}

/** Create the NetScript Fresh Vite plugin for aliases, env mapping, and route manifests. */
export function createNetScriptVitePlugin(
  options:
    & NetScriptVitePluginOptions
    & ({ islandSpecifiers: readonly string[] } | { unifiedRuntime: object }),
): NonNullable<NonNullable<Parameters<(typeof Vite)['createBuilder']>[0]>['plugins']>;
/** Create the standalone manifest plugin for tooling without an application build. */
export function createNetScriptVitePlugin(
  options?: NetScriptVitePluginOptions & {
    islandSpecifiers?: undefined;
    unifiedRuntime?: undefined;
  },
): NetScriptVitePlugin;
/** Support options assembled by a consuming Vite configuration. */
export function createNetScriptVitePlugin(
  options: NetScriptVitePluginOptions,
):
  | NetScriptVitePlugin
  | NonNullable<NonNullable<Parameters<(typeof Vite)['createBuilder']>[0]>['plugins']>;
export function createNetScriptVitePlugin(
  options: NetScriptVitePluginOptions = {},
):
  | NetScriptVitePlugin
  | NonNullable<NonNullable<Parameters<(typeof Vite)['createBuilder']>[0]>['plugins']> {
  const integrated = options.islandSpecifiers || options.unifiedRuntime;
  const appRoot = resolveConfigPath(options.appRoot ?? Deno.cwd());
  const workspaceRoot = resolveConfigPath(options.workspaceRoot ?? defaultWorkspaceRoot(appRoot));
  const aliasPrefix = options.aliasPrefix ?? '@app';
  // Vite's own alias step takes the first match, so list the most specific entry first.
  const aliasEntries = [
    ...options.aliasEntries ??
      createAliasEntries(appRoot, options.aliasDirectories ?? [], aliasPrefix),
  ].sort((left, right) => right.find.length - left.find.length);
  const routeManifest = options.routeManifest && options.routeManifest.enabled !== false
    ? resolveNetScriptRouteManifestOptions(appRoot, options.routeManifest)
    : undefined;
  const signalsImporter = createSignalsImporter(appRoot);
  const pageModuleRouteBinding = options.pageModuleRouteBinding !== false;
  const allowFsPaths = dedupe([
    ...(options.includeWorkspaceRootInFsAllow === false ? [] : [normalizePath(workspaceRoot)]),
    ...(options.allowFsPaths ?? []).map((value) => normalizePath(value)),
  ]);

  if (routeManifest) {
    const result = writeNetScriptRouteManifestSync(routeManifest);
    logRouteManifestResult('init', result, routeManifest.logLevel);
    if (pageModuleRouteBinding) {
      runPageModuleBinding('init', routeManifest, appRoot, aliasPrefix);
    }
  }

  const plugin: Plugin = {
    name: 'vite-plugin-netscript',
    enforce: 'pre',
    config(_config: UserConfig, _env: ConfigEnv) {
      const define = {
        ...buildDefineEntries(options.envMappings ?? [], options.env ?? {}),
      };
      const config: UserConfig = {};
      if (integrated && _config.publicDir === undefined) config.publicDir = 'static';
      if (integrated && _config.publicDir !== 'public') {
        // Nitro turns this copy off, because it copies `public` itself. It knows no other folder.
        const copyPublicDir = _config.environments?.client?.build?.copyPublicDir ??
          _config.build?.copyPublicDir ?? true;
        config.environments = { client: { build: { copyPublicDir } } };
      }

      config.resolve = {
        ...(aliasEntries.length > 0 ? { alias: aliasEntries } : {}),
        // Dedupe selects one installed Preact runtime for linked/peer graphs.
        // The resolve hook below additionally canonicalizes slash variants of
        // final Windows module IDs and resolves both Signals packages from the
        // app, because Deno gives each linked plugin its own dependency graph.
        dedupe: ['preact', '@preact/signals', '@preact/signals-core'],
      };

      // Keep generated deployments out of HMR even when the app root is watched.
      config.server = {
        ...(allowFsPaths.length > 0 ? { fs: { allow: allowFsPaths } } : {}),
        ...(_config.server?.watch === null ? {} : {
          watch: { ignored: ['**/.fresh/**', '**/.nitro/**', '**/.output/**'] },
        }),
      };

      if (Object.keys(define).length > 0) {
        config.define = define;
      }

      // The integrated runtime resolves externals against each importer's Deno
      // graph. A blanket Rollup rule here would lose workspace catalog ranges.
      if (integrated) return config;

      // Keep dynamic CommonJS requires external in both dev and production SSR.
      config.ssr = {
        external: SERVER_ONLY_PREFIXES,
      };

      // Keep external rules inside SSR so they cannot merge with Nitro's
      // own function-valued Rolldown external option.
      config.environments = {
        client: {},
        ssr: {
          build: {
            rolldownOptions: {
              external: SERVER_EXTERNALS,
            },
          },
        },
      };

      return config;
    },
    async resolveId(source, importer, resolveOptions) {
      // Nitro follows SSR imports with a separate resolver. Return before the
      // runtime plugin turns the request into a path inside node_modules.
      if (
        !integrated && SERVER_EXTERNALS.some((pattern) => pattern.test(source)) &&
        this.environment.mode !== 'dev' &&
        this.environment.config.consumer === 'server'
      ) return { id: source, external: true };
      const aliasImport = resolveAliasImport(source, aliasEntries);
      if (aliasImport) return aliasImport;
      const signals = parseSignalsImport(source);
      // Standalone plugins leave the core package to the composed runtime.
      const owned = integrated || signals?.name === '@preact/signals' ? signals : undefined;
      if (!owned && !PREACT_IMPORT_PATTERN.test(source)) return null;

      const from = owned && integrated ? await signalsImporter(owned, importer) : importer;
      const resolved = await this.resolve(owned?.specifier ?? source, from, {
        ...resolveOptions,
        skipSelf: true,
      });
      if (!resolved) return null;

      return { ...resolved, id: normalizePath(resolved.id) };
    },
    buildStart() {
      if (routeManifest) {
        const result = writeNetScriptRouteManifestSync(routeManifest);
        logRouteManifestResult('build', result, routeManifest.logLevel);
        if (pageModuleRouteBinding) {
          runPageModuleBinding('build', routeManifest, appRoot, aliasPrefix);
        }
      }
    },
    configureServer(server: ViteDevServer) {
      let routeManifestTimer: ReturnType<typeof setTimeout> | undefined;

      for (const path of options.watchPaths ?? []) {
        server.watcher.add(path);
      }

      if (routeManifest) {
        server.watcher.add(routeManifest.routesDir);
        server.watcher.on('all', (_event: string, filePath: string) => {
          const watchedFilePath = resolveWatchedFilePath(appRoot, filePath);
          if (!isRouteManifestWatchPath(watchedFilePath, routeManifest)) {
            return;
          }

          if (routeManifestTimer) {
            clearTimeout(routeManifestTimer);
          }

          routeManifestTimer = setTimeout(() => {
            const result = writeNetScriptRouteManifestSync(routeManifest);
            logRouteManifestResult('watch', result, routeManifest.logLevel);
            if (pageModuleRouteBinding) {
              runPageModuleBinding('watch', routeManifest, appRoot, aliasPrefix);
            }
            if (result.changed) {
              server.ws.send({ type: 'full-reload' });
            }
          }, ROUTE_MANIFEST_WATCH_DEBOUNCE_MS);
        });
      }
    },
  };

  if (integrated) {
    return [
      plugin,
      // Before Fresh, whose resolver would look for a stylesheet on disk.
      stylesheetPlugin(),
      ...(options.unifiedRuntime ? [unifiedRuntimePlugin(appRoot)] : []),
      ...(options.unifiedRuntime?.serverCache === false ? [pruneDefaultServerCachePlugin()] : []),
      fresh({
        serverDir: options.unifiedRuntime?.serverDir,
        preset: options.unifiedRuntime?.preset,
        fetchEntry: options.unifiedRuntime?.fetchEntry,
        serverExternals: SERVER_EXTERNALS,
        outputDir: options.outputDir,
        islandSpecifiers: options.islandSpecifiers,
        ignore: options.ignore,
      }),
    ];
  }
  return plugin as NetScriptVitePlugin;
}
