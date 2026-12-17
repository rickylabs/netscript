// Adapted from @frsh/fresh dist/build/codegen.js. See THIRD_PARTY_NOTICES.md.
import { fileURLToPath } from 'node:url';
import { extname } from 'node:path';
import { sourceId } from './framework-sources.ts';
import { projectPath, type RouteGraph } from './fs-routes.ts';

export const serviceEntry = 'fresh:internal/server-entrypoint';
const pkg = '@netscript/fresh-runtime';

export function frameworkEntry(name: string, root: string): string {
  const base = new URL('../../', import.meta.url);
  const path = (name === '.' ? 'mod' : 'src/entrypoints/' + name.replace('/', '-')) +
    extname(new URL(import.meta.url).pathname);
  return base.protocol === 'file:' ? fileURLToPath(new URL(path, base)) : sourceId(root, path);
}

export function clientEntries(graph: RouteGraph): Map<string, string> {
  const entries = new Map([
    ['fresh/internal/client', frameworkEntry('internal/client', graph.root)],
    [pkg + '/events', frameworkEntry('events', graph.root)],
    [pkg + '/signals', frameworkEntry('signals', graph.root)],
  ]);
  if (graph.client) entries.set('entry.client', graph.client);
  for (const file of graph.islands) entries.set(projectPath(graph.root, file), file);
  return entries;
}

const quote = JSON.stringify;
function assetModule(graph: RouteGraph): string {
  const imports: string[] = [];
  const entries: string[] = [];
  const sources: string[] = [];
  function descriptor(file: string, environment: string) {
    const name = 'asset' + imports.length;
    imports.push(`import ${name} from ${quote(file + '?assets=' + environment)};`);
    sources.push(name);
    return name;
  }
  for (const [key, file] of clientEntries(graph)) {
    entries.push(`${quote(key)}:${descriptor(file, 'client')}.entry`);
  }
  const sourcesSSR = new Set(
    graph.routes.flatMap((r) => [r.file, ...r.layouts, ...(r.shell ? [r.shell] : [])]),
  );
  for (const file of sourcesSSR) descriptor(file, 'ssr');
  return [
    ...imports,
    `export const assets={${entries.join(',')}};`,
    `export const styles=[...new Set([${
      sources.join(',')
    }].flatMap(asset=>asset.css.map(css=>css.href)))];`,
  ].join('\n');
}

function router(graph: RouteGraph): string {
  const imports = [
    `import {App,fileApp} from "${pkg}/internal/server";`,
    'import {assets,styles} from "fresh:internal/islands";',
  ];
  const modules = new Map<string, string>();
  function load(file: string): string {
    const existing = modules.get(file);
    if (existing) return existing;
    const name = 'mod' + modules.size;
    modules.set(file, name);
    imports.push(`import * as ${name} from ${quote(file)};`);
    return name;
  }
  const entry = graph.server && load(graph.server);
  const code = [
    `const source=${entry ? `${entry}.default ?? ${entry}.app` : 'new App()'};`,
    'const {app,prefix}=source.bindAssets(assets);',
  ];
  const groups = new Map<string, string>();
  for (const route of graph.routes) {
    const key = route.shell ?? '';
    if (!groups.has(key)) {
      const name = 'files' + groups.size;
      groups.set(key, name);
      code.push(
        `const ${name}=fileApp(assets,styles,${key ? load(key) + '.default' : 'undefined'},app);`,
      );
    }
    const layouts = route.layouts.map((path) => load(path) + '.default');
    const middleware = route.middleware.map((path) => {
      const module = load(path);
      return '(' + module + '.default ?? ' + module + '.handler)';
    });
    const mod = load(route.file);
    // Builders expose the same function as both page and default. Retain
    // callback rendering for these pages, including promise-returning builders.
    code.push(
      `${groups.get(key)}.route(${
        quote(route.path)
      },{...${mod},...(${mod}.page && ${mod}.default === ${mod}.page ? {default:undefined} : {}),layouts:[${
        layouts.join(',')
      }],middleware:[${middleware.join(',')}].flat()});`,
    );
  }
  for (const name of groups.values()) code.push(`if(prefix!==false)app.use(prefix,${name});`);
  return [...imports, ...code, 'export { source };', 'export default app;'].join('\n');
}

export function virtualModules(graph: RouteGraph, manifest: object): Map<string, string> {
  return new Map([
    // Asset binding forks the router. Lifecycle ownership stays on the composition root.
    [
      serviceEntry,
      'import app,{source} from "fresh:internal/router"; export default { fetch: app.fetch, [Symbol.asyncDispose]: source[Symbol.asyncDispose]?.bind(source) };',
    ],
    ['fresh:internal/router', router(graph)],
    ['fresh:internal/islands', assetModule(graph)],
    ['fresh:internal/runtime-manifest', `export default ${quote(manifest)};`],
    ['fresh:internal/define', 'export const handler=fn=>fn, handlers=handler, page=handler;'],
  ]);
}
