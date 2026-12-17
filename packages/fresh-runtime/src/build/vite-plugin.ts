// Adapted from @frsh/fresh dist/build/vite-plugin.js. See THIRD_PARTY_NOTICES.md.
// Include generated entrypoints in Deno's installed graph even when only /vite is imported.
import '../../mod.ts';
import '../entrypoints/events.ts';
import '../entrypoints/internal-client.ts';
import '../entrypoints/internal-server.ts';
import '../entrypoints/nitro.ts';
import '../entrypoints/runtime.ts';
import '../entrypoints/signals.ts';
import '../entrypoints/types.ts';
import { createRequire, isBuiltin } from 'node:module';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { cwd } from 'node:process';
import { fileURLToPath } from 'node:url';
import prefresh from '@prefresh/vite';
import * as Vite from 'vite';
import { clientEntries, frameworkEntry, serviceEntry, virtualModules } from './codegen.ts';
import { type FrameworkSources, frameworkSources, resolveSource } from './framework-sources.ts';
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
  resolveNpm: (specifier: string) => string,
): string | { request: string; file: string } | undefined {
  // JSR rewrites package imports to absolute npm: specifiers. Consumer aliases
  // still come from the application's deno.json and retain its version selection.
  let target = id;
  if (!id.startsWith('npm:')) {
    const matches = Object.keys(imports).filter((key) =>
      key === id || key.endsWith('/') && id.startsWith(key)
    );
    const key = matches.sort((a, b) => b.length - a.length)[0];
    if (!key || typeof imports[key] !== 'string') return;
    target = imports[key] + id.slice(key.length);
  }
  if (target.startsWith('.') || isAbsolute(target)) return resolve(root, target);
  if (target.startsWith('file:')) return fileURLToPath(target);
  if (target.startsWith('npm:')) {
    // Strip the version from the package name only, preserving scope and subpath.
    const request = target.slice(4).replace(/^((?:@[^/]+\/)?[^@/]+)@[^/]+/, '$1');
    if (client && serverOnly.test(request)) {
      throw new Error('Server-only import in Fresh client: ' + id);
    }
    // Only absolute npm: requests reach the runtime resolver. They require no JSR rewrite.
    const url = resolveNpm(target);
    if (!url.startsWith('file:')) throw new Error('Unresolved Fresh npm import: ' + id);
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
  let sources: FrameworkSources = new Map();
  let islands: Set<string>;
  let routeFiles: Set<string>;
  let imports: Record<string, unknown> = {};
  const plugin: Vite.Plugin = {
    name: 'netscript:fresh',
    enforce: 'pre',
    sharedDuringBuild: true,
    async config(user) {
      root = resolve(user.root ?? cwd());
      const extension = extname(new URL(import.meta.url).pathname);
      sources = await frameworkSources(
        root,
        new URL('../entrypoints/vite' + extension, import.meta.url),
      );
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
      const source = resolveSource(sources, id, importer);
      if (source) return source;
      if (id === runtime) return frameworkEntry('.', root);
      if (id.startsWith(runtime + '/')) {
        const entry = id.slice(runtime.length + 1);
        if (browserEntries.has(entry)) return frameworkEntry(entry, root);
        if (client || !serverEntries.has(entry)) throw new Error('Unsupported Fresh import: ' + id);
        return frameworkEntry(entry, root);
      }
      // Literal specifiers let Deno publish preserve the package's own dependency versions.
      if (id === 'preact' || id.startsWith('preact/')) {
        const preact = fileURLToPath(import.meta.resolve('preact'));
        if (id === 'preact') return preact;
        return await this.resolve(id, preact, { skipSelf: true, kind: options.kind }) ??
          createRequire(preact).resolve(id);
      }
      if (id === 'rou3') return fileURLToPath(import.meta.resolve('rou3'));
      if (!importer || !isAbsolute(importer) || !/^[@a-zA-Z]/.test(id) || isBuiltin(id)) return;
      let mapped = denoImport(id, imports, root, client, import.meta.resolve);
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
      if (id.startsWith('\0')) return modules.get(id.slice(1));
      const source = sources.get(id);
      if (!source) return;
      // Guard the final ID too, including paths reached through a consumer alias.
      if (this.environment.name === 'client') {
        const entry = /^src\/entrypoints\/([\w-]+)\.[jt]s$/.exec(source.path)?.[1];
        const allowed = entry
          ? browserEntries.has(entry.replace('internal-', 'internal/'))
          : /^src\/(?:client|runtime)\//.test(source.path);
        if (!allowed) throw new Error('Server-only import in Fresh client: ' + source.path);
      }
      return source.code;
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
