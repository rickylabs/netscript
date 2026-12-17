// Adapted from @frsh/fresh dist/build/fs-routes.js. See THIRD_PARTY_NOTICES.md.
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export interface FileRoute {
  path: string;
  file: string;
  layouts: string[];
  middleware: string[];
  shell?: string;
}

export interface RouteGraph {
  root: string;
  routes: FileRoute[];
  islands: string[];
  client?: string;
  server?: string;
}

export function projectPath(root: string, file: string): string {
  return relative(root, file).split(sep).join('/');
}

export async function readConfig(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('Invalid configuration: ' + path);
    }
    return value;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

const extension = /\.[jt]sx?$/;
function pattern(segments: string[]): string {
  const parts = segments.filter((s) => !/^\(.+\)$/.test(s));
  if (parts.at(-1) === 'index') parts.pop();
  return '/' + parts.map((s) =>
    s.replace(/^\[\.\.\.(\w+)\]$/, '**:$1')
      .replace(/^\[\[(\w+)\]\]$/, ':$1?').replace(/\[(\w+)\]/g, ':$1')
  ).join('/');
}

export async function scanRoutes(
  root: string,
  extras: readonly string[] = [],
  ignore: readonly RegExp[] = [],
): Promise<RouteGraph> {
  const graph: RouteGraph = { root, routes: [], islands: [] };
  const seen = new Map<string, string>();
  async function entries(dir: string) {
    return (await readdir(dir, { withFileTypes: true })).filter((item) =>
      !item.name.startsWith('.') &&
      !ignore.some((expression) =>
        expression.test(join(dir, item.name) + (item.isDirectory() ? sep : ''))
      ) &&
      (item.isFile() && extension.test(item.name) &&
          !/(?:\.d|_test|\.test)\.[jt]sx?$/.test(item.name) ||
        item.isDirectory() && item.name !== 'node_modules')
    ).sort((a, b) => a.name.localeCompare(b.name));
  }
  const files = await entries(root);
  function single(matches: string[]): string | undefined {
    if (matches.length > 1) throw new Error('Duplicate Fresh modules: ' + matches.join(', '));
    return matches[0];
  }
  function entry(name: string) {
    return single(
      files.filter((item) => item.isFile() && item.name.replace(extension, '') === name).map(
        (item) => join(root, item.name),
      ),
    );
  }
  graph.client = entry('entry.client') ?? entry('client');
  graph.server = entry('entry.server') ?? entry('main');

  async function islands(dir: string): Promise<void> {
    for (const item of await entries(dir)) {
      const file = join(dir, item.name);
      if (item.isDirectory()) await islands(file);
      else graph.islands.push(file);
    }
  }
  async function walk(
    dir: string,
    parts: string[],
    parents: Pick<FileRoute, 'layouts' | 'middleware' | 'shell'>,
  ): Promise<void> {
    const children = await entries(dir);
    const special = (name: string) =>
      single(
        children.filter((c) => c.isFile() && c.name.replace(extension, '') === name).map((c) =>
          join(dir, c.name)
        ),
      );
    const layout = special('_layout');
    const mid = special('_middleware');
    const inherited = {
      shell: parts.length === 0 ? special('_app') : parents.shell,
      layouts: layout ? [...parents.layouts, layout] : parents.layouts,
      middleware: mid ? [...parents.middleware, mid] : parents.middleware,
    };
    for (const item of children) {
      const file = join(dir, item.name);
      if (item.name === '(_islands)' && item.isDirectory()) await islands(file);
      else if (item.name.startsWith('_') || item.name.startsWith('(_')) continue;
      else if (item.isDirectory()) await walk(file, [...parts, item.name], inherited);
      else {
        const path = pattern([...parts, item.name.replace(extension, '')]);
        // Parameter spelling does not distinguish two patterns in the trie.
        const key = path.replace(/:\w+/g, ':');
        if (seen.has(key)) throw new Error(`Duplicate route ${path}: ${seen.get(key)}, ${file}`);
        seen.set(key, file);
        graph.routes.push({ path, file, ...inherited });
      }
    }
  }
  if (files.some((item) => item.isDirectory() && item.name === 'islands')) {
    await islands(join(root, 'islands'));
  }
  const roots = files.some((item) => item.isDirectory() && item.name === 'routes')
    ? ['routes', ...extras]
    : extras;
  for (const dir of roots) await walk(resolve(root, dir), [], { layouts: [], middleware: [] });
  return graph;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

// Keep credentials and arbitrary settings out of the build. Mirror the scaffold's persisted
// linking identity, including its official-source fallback, without a dependency on the CLI.
export async function runtimeManifest(root: string): Promise<object> {
  let dir = root;
  let settings: Record<string, unknown> | undefined;
  while (true) {
    settings = await readConfig(join(dir, 'appsettings.json')) ??
      await readConfig(join(dir, 'dotnet/AppHost/appsettings.json'));
    if (settings || dir === dirname(dir)) break;
    dir = dirname(dir);
  }
  if (!settings) return { resources: [], plugins: [] };
  const config = record(settings.NetScript);
  const names = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((name) => typeof name === 'string') : [];
  const apps = Object.entries(record(config.Apps)).map(([name, app]) => ({
    name,
    references: names(record(app).PluginReferences),
  })).filter((app) => app.references.length);
  const resources = ['Services', 'Plugins', 'BackgroundProcessors'].flatMap((group) =>
    Object.entries(record(config[group])).map(([name, value]) => {
      const attributes = record(value);
      const references = names(attributes.PluginReferences);
      return {
        group,
        name,
        enabled: attributes.Enabled !== false,
        ...(references.length ? { references } : {}),
      };
    })
  );
  const plugins = [];
  for (const parent of [dir, join(dir, 'plugins')]) {
    const entries = await readdir(parent, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      },
    );
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const file = join(parent, entry.name, 'scaffold.plugin.json');
      const manifest = await readConfig(file);
      if (!manifest) continue;
      const identity = record(manifest.linking ?? manifest.officialSource);
      const name = identity.canonicalName;
      const key = identity.resourceConfigKey ?? identity.serviceConfigKey ??
        basename(dirname(file));
      if (typeof name === 'string' && typeof key === 'string') {
        const consumers = names(record(identity.consumers).apps);
        plugins.push({ name, key, ...(consumers.length ? { consumers } : {}) });
      }
    }
  }
  return {
    resources,
    ...(apps.length ? { apps } : {}),
    plugins: plugins.sort((a, b) => a.name.localeCompare(b.name)),
  };
}
