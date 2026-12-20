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
import { builtinModules, createRequire, findPackageJSON, isBuiltin } from 'node:module';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { cwd, env as processEnv } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import prefresh from '@prefresh/vite';
import * as Vite from 'vite';
import { DenoGraph } from './deno-graph.ts';
import { clientEntries, frameworkEntry, serviceEntry, virtualModules } from './codegen.ts';
import { frameworkRuntime, type FrameworkSources, resolveSource } from './framework-sources.ts';
import { projectPath, readConfig, runtimeManifest, scanRoutes } from './fs-routes.ts';
import { transformIsland } from './island-transform.ts';
import { type NitroOptions, nitroPreset } from './nitro-preset.ts';
import { generateTypes } from './types-codegen.ts';

/** File route and deployment options for the Fresh plugin. */
export interface FreshPluginOptions extends NitroOptions {
  /** Exclude matching route files or directories before registration. */
  ignore?: readonly RegExp[];
  /** Extra island modules in addition to file-discovered islands. */
  islandSpecifiers?: readonly string[];
  /** Additional directories mounted alongside routes, relative to the Vite root. */
  additionalRouteRoots?: readonly string[];
  /** Packages with native CommonJS loading that must stay external on the server. */
  serverExternals?: readonly RegExp[];
}

const runtime = '@netscript/fresh-runtime';
const browserEntries = new Set(['runtime', 'signals', 'events', 'serializable', 'internal/client']);
const serverEntries = new Set(['internal/server', 'errors', 'types', 'nitro', 'vite']);

function packageManifest(id: string, parent: string): string | undefined {
  try {
    return findPackageJSON(id, parent);
  } catch {
    // Deno can throw for absent optional peers or a file with no package ancestor.
    return undefined;
  }
}

// Vite's dev runner evaluates internal modules as ESM. Let the host load CommonJS
// after export selection, even when an ESM wrapper imports it by a relative path.
function devCommonJs(file: string) {
  if (!isAbsolute(file)) return undefined;
  // Anchor package lookup on disk. This plugin can have an HTTPS JSR URL.
  const manifest = file.endsWith('.js') && packageManifest(file, file);
  if (file.endsWith('.cjs') || (manifest && createRequire(file)(manifest).type !== 'module')) {
    return { id: pathToFileURL(file).href + '?fresh-cjs', external: true };
  }
  return undefined;
}

const serverOnly =
  /^(?:node:|(?:vite|nitro|rolldown|@prefresh\/vite|magic-string|srvx|rou3|h3|preact-render-to-string|preact\/compat\/server)(?:@|\/|$))/;

function denoImport(
  id: string,
  imports: Record<string, unknown>,
  root: string,
  client: boolean,
  resolveNpm: (specifier: string) => string,
  edge?: { target: string; packageRoot?: string },
): string | { request: string; file: string } | undefined {
  // JSR rewrites package imports to absolute npm: specifiers. Consumer aliases
  // still come from the application's deno.json and retain its version selection.
  let target = edge?.target ?? id;
  if (!edge && !id.startsWith('npm:')) {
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
    // Transitive versions can lack a top-level npm: mapping. Anchor Vite
    // at the exact installed package chosen for this edge, including peers.
    if (edge?.packageRoot) return { request, file: join(edge.packageRoot, 'package.json') };
    const url = resolveNpm(target);
    if (!url.startsWith('file:')) throw new Error('Unresolved Fresh npm import: ' + id);
    return { request, file: fileURLToPath(url) };
  }
  return undefined;
}

// Deno links installed packages from its shared npm cache. Another workspace's
// install can then trigger HMR and register Preact's Signals hooks twice.
async function npmCachePattern(root: string): Promise<RegExp> {
  const info = await new Deno.Command(Deno.execPath(), {
    args: ['info', '--json', '--frozen'],
    cwd: root,
  }).output();
  const decoder = new TextDecoder();
  if (!info.success) {
    throw new Error('Cannot locate Deno npm cache: ' + decoder.decode(info.stderr));
  }
  const { npmCache }: { npmCache: string } = JSON.parse(decoder.decode(info.stdout));
  return new RegExp('^' + RegExp.escape(Vite.normalizePath(npmCache)) + '(?:/|$)');
}

/** Build a Fresh application through Vite's client, SSR and Nitro environments. */
export function fresh(
  options: FreshPluginOptions = {},
): NonNullable<NonNullable<Parameters<(typeof Vite)['createBuilder']>[0]>['plugins']> {
  let root: string;
  let npmCache: RegExp | undefined;
  const serverExternals = options.serverExternals;
  const denoServer = (options.preset ?? processEnv.NITRO_PRESET ?? 'deno-server') === 'deno-server';
  const deno = new DenoGraph();
  let clientEntry: string | undefined;
  let modules: Map<string, string>;
  let sources: FrameworkSources = new Map();
  let runtimeDeps = new Map<string, string>();
  // deno publish rewrites static imports to npm: specifiers, not import.meta.resolve() literals.
  // Use the framework's own installed npm specifiers when loaded from an HTTP(S) origin.
  const resolveUrl = import.meta.resolve;
  const resolveRuntime = (id: string): string => resolveUrl(runtimeDeps.get(id) ?? id);
  let islands: Set<string>;
  let routeFiles: Set<string>;
  let imports: Record<string, unknown> = {};
  const plugin: Vite.Plugin = {
    name: 'netscript:fresh',
    enforce: 'pre',
    sharedDuringBuild: true,
    async config(user, env) {
      root = resolve(user.root ?? cwd());
      npmCache = env.command === 'serve' ? await npmCachePattern(root) : undefined;
      const extension = extname(new URL(import.meta.url).pathname);
      const loaded = await frameworkRuntime(
        root,
        new URL('../entrypoints/vite' + extension, import.meta.url),
      );
      sources = loaded.sources;
      runtimeDeps = loaded.dependencies;
      const config = await readConfig(join(root, 'deno.json'));
      if (config?.imports && typeof config.imports === 'object') {
        imports = Object.fromEntries(Object.entries(config.imports));
      }
      const graph = await scanRoutes(root, options.additionalRouteRoots, options.ignore);
      await generateTypes(graph);
      await deno.index(graph, options.islandSpecifiers ?? [], {
        allowLockUpdate: env.command === 'serve',
      });
      clientEntry = graph.client;
      islands = new Set(graph.islands.map(Vite.normalizePath));
      routeFiles = new Set(graph.routes.map((route) => Vite.normalizePath(route.file)));
      modules = virtualModules(graph, await runtimeManifest(root));
      const input: Record<string, string> = {};
      let index = 0;
      for (const [name, file] of clientEntries(graph)) {
        const key = name === 'fresh/internal/client'
          ? 'fresh.boot'
          : graph.islands.includes(file)
          ? 'fresh-island__' + index++ + '-' + name.replace(/[^a-zA-Z0-9_-]/g, '-')
          : 'fresh-' + index++ + '-' + name.split('/').at(-1);
        input[key] = file;
      }
      const prefreshRequire = createRequire(resolveRuntime('@prefresh/vite'));
      const nitroVite = env.command === 'serve' ? resolveRuntime('nitro/vite') : undefined;
      const nitroRequire = nitroVite ? createRequire(nitroVite) : undefined;
      return {
        resolve: {
          alias: {
            '@prefresh/core': prefreshRequire.resolve('@prefresh/core'),
            '@prefresh/utils': prefreshRequire.resolve('@prefresh/utils'),
          },
        },
        server: env.command === 'serve' && nitroVite && nitroRequire
          ? {
            ...(!npmCache || user.server?.watch === null ? {} : { watch: { ignored: [npmCache] } }),
            fs: {
              allow: [
                root,
                dirname(fileURLToPath(nitroVite)),
                dirname(dirname(nitroRequire.resolve('srvx/deno'))),
                dirname(dirname(nitroRequire.resolve('h3'))),
                dirname(fileURLToPath(resolveRuntime('rou3'))),
              ],
            },
          }
          : undefined,
        // Bundling one import style and externalizing the other splits singleton
        // state between SSR and Nitro (Preact options and OpenTelemetry ROOT_CONTEXT).
        ssr: {
          // Vite dev caches externalization by bare name before calling resolveId.
          // A package installed beside the app may also be imported from a linked
          // workspace with no node_modules. Let Deno resolve each importer first.
          noExternal: env.command === 'serve' ? true : [
            '@opentelemetry/api',
            'preact',
            'preact-render-to-string',
            '@preact/signals',
            '@preact/signals-core',
          ],
        },
        // Keep Preact and its subpaths together even when the dev scanner
        // cannot see the virtual runtime entry in installed JSR packages.
        optimizeDeps: { exclude: ['preact'] },
        oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
        environments: {
          client: {
            build: {
              manifest: true,
              rolldownOptions: { input, preserveEntrySignatures: 'allow-extension' },
            },
          },
          ssr: {
            consumer: 'server',
            resolve: { builtins: [...builtinModules, /^node:/, /^file:\/\/.*\?fresh-cjs$/] },
            build: { rolldownOptions: { input: serviceEntry } },
          },
        },
      };
    },
    hotUpdate({ file }) {
      deno.invalidate(file);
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
      // Vite's scanner reads files without calling load(). Mark installed
      // modules as virtual during scanning, preserving physical entries and normal URLs.
      const resolvedId = (file: string) => {
        if (!('scan' in options && options.scan)) return file;
        const path = file.replace(/\?assets=client$/, '');
        return sources.has(path) || deno.hasSource(path) ? '\0' + file : file;
      };
      if (client && this.environment.mode === 'dev' && id.startsWith('/.fresh/')) {
        const file = Vite.normalizePath(join(root, id));
        // Boot and island URLs are root-relative. Only claim installed sources.
        if (sources.has(file) || (islands.has(file) && deno.hasSource(file))) {
          return resolvedId(file);
        }
      }
      const source = resolveSource(sources, id, importer);
      if (source) return resolvedId(source);
      // Package islands enter Rolldown without an importer. Their graph IDs and Nitro
      // asset references have no file on disk for Vite's default resolver to find.
      if (deno.hasSource(id.replace(/\?assets=client$/, ''))) return resolvedId(id);
      if (id === runtime) return resolvedId(frameworkEntry('.', root));
      if (id.startsWith(runtime + '/')) {
        const entry = id.slice(runtime.length + 1);
        if (!browserEntries.has(entry) && (client || !serverEntries.has(entry))) {
          throw new Error('Unsupported Fresh import: ' + id);
        }
        return resolvedId(frameworkEntry(entry, root));
      }
      // Literal specifiers let Deno publish preserve the package's own dependency versions.
      if (id === 'react' || id === 'react-dom') id = 'preact/compat';
      if (id === 'react/jsx-runtime' || id === 'react/jsx-dev-runtime') id = 'preact' + id.slice(5);
      if (id === 'preact' || id.startsWith('preact/')) {
        const preact = fileURLToPath(resolveRuntime('preact'));
        // Resolve dev core and lazy subpaths from the same runtime package
        // even when the consumer has no Preact mapping of its own.
        if (id === 'preact' && (!client || this.environment.mode !== 'dev')) return preact;
        return await this.resolve(id, preact, { skipSelf: true, kind: options.kind }) ??
          (id === 'preact' ? preact : createRequire(preact).resolve(id));
      }
      if (!importer || !isAbsolute(importer) || !/^[@a-zA-Z.]/.test(id) || isBuiltin(id)) return;
      const devServer = !client && this.environment.mode === 'dev';
      if (
        devServer && id.startsWith('.') &&
        (importer.includes('/node_modules/') || npmCache?.test(importer))
      ) {
        const selected = await this.resolve(id, importer, { skipSelf: true, kind: options.kind });
        if (selected) return devCommonJs(selected.id) ?? selected;
        return;
      }
      const edge = await deno.resolve(id, importer);
      if (
        !client && this.environment.mode !== 'dev' &&
        serverExternals?.some((pattern) => pattern.test(id))
      ) {
        // Preserve the importing workspace member's npm requirement in the
        // Deno bundle. The generated app need not have the member's import map.
        return { id: denoServer ? edge?.requirement ?? id : id, external: true };
      }
      if (!edge && id === 'rou3') return fileURLToPath(resolveRuntime('rou3'));
      let mapped = denoImport(id, imports, root, client, import.meta.resolve, edge);
      if (typeof mapped === 'string') return resolvedId(mapped);
      if (!mapped) {
        if (id.startsWith('.') || id.includes(':') || id.startsWith('nitro/')) return;
        try {
          mapped = { request: id, file: createRequire(importer).resolve(id) };
        } catch {
          // ESM-only packages can omit a require condition. Anchor the self
          // reference at the importing package's resolved dependency.
          const file = packageManifest(id, importer);
          if (!file) return;
          return await this.resolve(id, file, { skipSelf: true, kind: options.kind });
        }
      }

      // Deno selects the installed version. Resolve a package self-reference from that
      // entry so Vite applies client export conditions even without a node_modules tree.
      const selected = await this.resolve(mapped.request, mapped.file, {
        skipSelf: true,
        kind: options.kind,
      }) ??
        {
          id: edge?.packageRoot ? createRequire(mapped.file).resolve(mapped.request) : mapped.file,
        };
      return devServer ? devCommonJs(selected.id) ?? selected : selected;
    },
    load(id) {
      if (id.startsWith('\0')) return modules.get(id.slice(1));
      const source = sources.get(id);
      // Guard the final ID too, including paths reached through a consumer alias.
      const prefix = Vite.normalizePath(dirname(frameworkEntry('.', root))) + '/';
      const path = source?.path ??
        (id.startsWith(prefix) ? id.slice(prefix.length).split('?')[0] : undefined);
      if (
        this.environment.name === 'client' && path &&
        (path.startsWith('src/') || /^mod\.[jt]s$/.test(path))
      ) {
        const entry = /^src\/entrypoints\/([\w-]+)\.[jt]s$/.exec(path)?.[1];
        const allowed = entry
          ? browserEntries.has(entry.replace('internal-', 'internal/'))
          : /^src\/(?:client|runtime)\//.test(path);
        if (!allowed) throw new Error('Server-only import in Fresh client: ' + path);
      }
      return source?.code ?? deno.load(id);
    },
    transform(code, id) {
      if (
        this.environment.name === 'client' && clientEntry &&
        id === Vite.normalizePath(frameworkEntry('internal/client', root))
      ) {
        // Include the application's startup module in the boot chunk's content hash.
        return 'import ' + JSON.stringify(clientEntry) + ';\n' + code;
      }
      if (this.environment.name === 'ssr' && islands.has(id)) {
        return transformIsland(code, id, projectPath(root, id));
      }
      return undefined;
    },
  };
  return [plugin, ...nitroPreset(options), prefresh().then((plugin) => [plugin])];
}
