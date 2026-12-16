// Adapted from @frsh/fresh dist/build/vite-plugin.js. See THIRD_PARTY_NOTICES.md.
// Materialize the generated server's npm dependencies in Deno's managed cache.
// Without this edge a packed consumer gets npm: URLs where Vite needs file paths.
import '../entrypoints/internal-server.ts';
import { createRequire, isBuiltin } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { cwd } from 'node:process';
import { fileURLToPath } from 'node:url';
import prefresh from '@prefresh/vite';
import * as Vite from 'vite';
import { clientEntries, frameworkEntry, serviceEntry, virtualModules } from './codegen.ts';
import { projectPath, readConfig, runtimeManifest, scanRoutes } from './fs-routes.ts';
import { transformIsland } from './island-transform.ts';
import { type NitroOptions, nitroPreset } from './nitro-preset.ts';
import { generateTypes } from './types-codegen.ts';

/** File route and deployment options for the Fresh plugin. */
export interface FreshPluginOptions extends NitroOptions {
  /** Additional directories mounted alongside routes, relative to the Vite root. */
  additionalRouteRoots?: readonly string[];
}

const runtime = '@netscript/fresh-runtime';
const browserEntries = new Set(['runtime', 'signals', 'events', 'serializable', 'internal/client']);
const serverEntries = new Set(['internal/server', 'errors', 'types', 'nitro', 'vite']);
const serverOnly =
  /^(?:node:|(?:vite|nitro|rolldown|@prefresh\/vite|magic-string|srvx|rou3|h3|preact-render-to-string|preact\/compat\/server)(?:@|\/|$))/;

function denoImport(
  id: string,
  imports: Record<string, unknown>,
  root: string,
  client: boolean,
): string | { request: string; file: string } | undefined {
  const matches = Object.keys(imports).filter((key) =>
    key === id || key.endsWith('/') && id.startsWith(key)
  );
  const key = matches.sort((a, b) => b.length - a.length)[0];
  if (!key || typeof imports[key] !== 'string') return undefined;
  const target = imports[key] + id.slice(key.length);
  if (target.startsWith('.') || isAbsolute(target)) return resolve(root, target);
  if (target.startsWith('file:')) return fileURLToPath(target);
  if (target.startsWith('npm:')) {
    // Strip the version from the package name only, preserving scope and subpath.
    const request = target.slice(4).replace(/^((?:@[^/]+\/)?[^@/]+)@[^/]+/, '$1');
    if (client && serverOnly.test(request)) {
      throw new Error('Server-only import in Fresh client: ' + id);
    }
    const url = import.meta.resolve(target);
    if (!url.startsWith('file:')) throw new Error('Unresolved npm mapping in deno.json: ' + id);
    return { request, file: fileURLToPath(url) };
  }
  return undefined;
}

/** Build a Fresh application through Vite's client, SSR and Nitro environments. */
export function fresh(
  options: FreshPluginOptions = {},
): NonNullable<NonNullable<Parameters<(typeof Vite)['createBuilder']>[0]>['plugins']> {
  let root: string;
  let modules: Map<string, string>;
  let islands: Set<string>;
  let routeFiles: Set<string>;
  let imports: Record<string, unknown> = {};
  const plugin: Vite.Plugin = {
    name: 'netscript:fresh',
    enforce: 'pre',
    sharedDuringBuild: true,
    async config(user) {
      root = resolve(user.root ?? cwd());
      const config = await readConfig(join(root, 'deno.json'));
      if (config?.imports && typeof config.imports === 'object') {
        imports = Object.fromEntries(Object.entries(config.imports));
      }
      const graph = await scanRoutes(root, options.additionalRouteRoots);
      await generateTypes(graph);
      islands = new Set(graph.islands.map(Vite.normalizePath));
      routeFiles = new Set(graph.routes.map((route) => Vite.normalizePath(route.file)));
      modules = virtualModules(graph, await runtimeManifest(root));
      const input: Record<string, string> = {};
      let index = 0;
      for (const [name, file] of clientEntries(graph)) {
        const key = name === 'fresh/internal/client'
          ? 'fresh.boot'
          : 'fresh-' + index++ + '-' + name.split('/').at(-1);
        input[key] = file;
      }
      return {
        oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
        environments: {
          client: {
            build: {
              manifest: true,
              rolldownOptions: { input, preserveEntrySignatures: 'allow-extension' },
            },
          },
          ssr: { consumer: 'server', build: { rolldownOptions: { input: serviceEntry } } },
        },
      };
    },
    async resolveId(id, importer, options) {
      const client = this.environment.name === 'client';
      if (
        client &&
        (serverOnly.test(id.replace(/^npm:/, '')) || isBuiltin(id) || id === runtime ||
          id.startsWith('fresh:internal/'))
      ) {
        throw new Error('Server-only import in Fresh client: ' + id);
      }
      if (modules?.has(id)) return '\0' + id;
      if (id.startsWith('./$') && importer && routeFiles.has(importer)) {
        return '\0fresh:internal/define';
      }
      if (id === runtime) return frameworkEntry('.');
      if (id.startsWith(runtime + '/')) {
        const entry = id.slice(runtime.length + 1);
        if (browserEntries.has(entry)) return frameworkEntry(entry);
        if (client || !serverEntries.has(entry)) throw new Error('Unsupported Fresh import: ' + id);
        return frameworkEntry(entry);
      }
      if (id.startsWith('preact/') || id === 'preact' || id === 'rou3') {
        return fileURLToPath(import.meta.resolve(id));
      }
      if (!importer || !isAbsolute(importer) || !/^[@a-zA-Z]/.test(id) || isBuiltin(id)) return;
      let mapped = denoImport(id, imports, root, client);
      if (typeof mapped === 'string') return mapped;
      if (!mapped) {
        if (id.includes(':') || id.startsWith('nitro/')) return;
        try {
          mapped = { request: id, file: createRequire(importer).resolve(id) };
        } catch {
          return;
        }
      }
      if (!client) return mapped.file;
      // Deno selects the installed version. Resolve a package self-reference from that
      // entry so Vite applies client export conditions even without a node_modules tree.
      return await this.resolve(mapped.request, mapped.file, {
        skipSelf: true,
        kind: options.kind,
      }) ??
        mapped.file;
    },
    load(id) {
      return id.startsWith('\0') ? modules.get(id.slice(1)) : undefined;
    },
    transform(code, id) {
      if (this.environment.name === 'ssr' && islands.has(id)) {
        return transformIsland(code, id, projectPath(root, id));
      }
      return undefined;
    },
  };
  return [plugin, ...nitroPreset(options), prefresh().then((plugin) => [plugin])];
}
