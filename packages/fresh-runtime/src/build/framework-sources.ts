import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { normalizePath } from 'vite';

interface FrameworkSource {
  code: string;
  path: string;
}

export type FrameworkSources = Map<string, FrameworkSource>;

export interface FrameworkRuntime {
  sources: FrameworkSources;
  dependencies: Map<string, string>;
}

interface CachedModule {
  specifier: string;
  local?: string;
  size?: number;
  dependencies?: { specifier: string; code?: { specifier?: string } }[];
}

/** File-shaped module IDs keep Vite's transforms and Nitro's ?assets references in agreement. */
export function sourceId(root: string, path: string): string {
  return normalizePath(join(root, '.fresh/runtime', path));
}

/** Use only the installed graph of this exact plugin, never URLs from application imports. */
export async function frameworkRuntime(root: string, entry: URL): Promise<FrameworkRuntime> {
  const sources: FrameworkSources = new Map();
  const dependencies = new Map<string, string>();
  if (entry.protocol === 'file:') return { sources, dependencies };
  if (!['http:', 'https:'].includes(entry.protocol)) {
    throw new TypeError('Unsupported Fresh module origin: ' + entry.protocol);
  }
  const decoder = new TextDecoder();
  // Deno info has no --cached-only. Require the same frozen graph to be complete offline first.
  async function graph(args: string[]) {
    const output = await new Deno.Command(Deno.execPath(), {
      args: [...args, '--frozen', entry.href],
      cwd: root,
    }).output();
    if (!output.success) {
      throw new Error('Cannot read installed Fresh runtime: ' + decoder.decode(output.stderr));
    }
    return decoder.decode(output.stdout);
  }
  await graph(['install', '--cached-only', '--entrypoint']);
  const { modules, redirects }: {
    modules: CachedModule[];
    redirects?: Record<string, string>;
  } = JSON.parse(await graph(['info', '--json']));
  const base = new URL('../../', entry).href;
  for (const { specifier, local, size, dependencies: edges } of modules) {
    if (!specifier.startsWith(base)) continue;
    const path = specifier.slice(base.length);
    if (!/^(?:mod|src\/(?:[\w-]+\/)+[\w-]+(?:\.generated)?)\.[jt]s$/.test(path)) continue;
    if (!local || size === undefined || !Number.isSafeInteger(size) || size < 0) {
      throw new Error('Missing installed Fresh module: ' + path);
    }
    // Deno cache files may append HTTP response metadata. Only expose the source bytes.
    const bytes = await readFile(local);
    if (bytes.length < size) throw new Error('Truncated Fresh module: ' + path);
    sources.set(sourceId(root, path), { code: decoder.decode(bytes.subarray(0, size)), path });
    for (const edge of edges ?? []) {
      const raw = edge.code?.specifier;
      if (!raw) continue;
      const target = redirects?.[raw] ?? raw;
      if (!target.startsWith('npm:')) continue;
      const npmSpecifier = target.replace(/^npm:\//, 'npm:');
      const bare = npmSpecifier.slice(4).replace(/^((?:@[^/]+\/)?[^@/]+)@[^/]+/, '$1');
      dependencies.set(bare, npmSpecifier);
    }
  }
  if (!sources.has(sourceId(root, entry.href.slice(base.length)))) {
    throw new Error('Missing installed Fresh /vite entry');
  }
  return { sources, dependencies };
}

/** Read only the installed framework source files for this plugin entry. */
export async function frameworkSources(root: string, entry: URL): Promise<FrameworkSources> {
  return (await frameworkRuntime(root, entry)).sources;
}

export function resolveSource(
  sources: FrameworkSources,
  id: string,
  importer: string | undefined,
): string | undefined {
  if (!sources.size) return;
  const relative = importer && sources.has(importer) && id.startsWith('.');
  const path = relative ? normalizePath(resolve(dirname(importer), id)) : id;
  const file = path.replace(/\?assets=client$/, '');
  if (!sources.has(file)) {
    if (relative) throw new Error('Missing installed Fresh import: ' + id);
    return;
  }
  return path;
}
