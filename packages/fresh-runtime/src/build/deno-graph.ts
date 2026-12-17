import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizePath } from 'vite';
import { sourceId } from './framework-sources.ts';
import type { RouteGraph } from './fs-routes.ts';

interface Module {
  specifier: string;
  local?: string;
  size?: number;
  dependencies?: { specifier: string; code?: { specifier?: string } }[];
}

/** Deno owns workspace, scope, catalog and JSR resolution. Keep each edge scoped to
 * its actual importer, including two packages using different versions of the same name. */
export class DenoGraph {
  #edges = new Map<string, Map<string, string>>();
  #sources = new Map<string, Module>();

  async index(graph: RouteGraph, extra: readonly string[]): Promise<void> {
    this.#edges.clear();
    this.#sources.clear();
    const runtime = new URL('../../', import.meta.url);
    const islands = extra.map((id) =>
      id.startsWith('.') || isAbsolute(id) ? pathToFileURL(resolve(graph.root, id)).href : id
    );
    const roots = new Set([
      graph.server,
      graph.client,
      ...graph.islands,
      ...graph.routes.flatMap((r) => [r.file, r.shell, ...r.layouts, ...r.middleware]),
    ]);
    const entry = await Deno.makeTempFile({ dir: join(graph.root, '.fresh'), suffix: '.ts' });
    try {
      const code = [...roots].flatMap((file) =>
        file ? ['import ' + JSON.stringify(pathToFileURL(file).href) + ';'] : []
      );
      for (const id of islands) code.push('import ' + JSON.stringify(id) + ';');
      await Deno.writeTextFile(entry, code.join('\n'));
      const result = await new Deno.Command(Deno.execPath(), {
        args: ['info', '--json', '--frozen', entry],
        cwd: graph.root,
      }).output();
      const decoder = new TextDecoder();
      if (!result.success) {
        throw new Error('Cannot resolve app graph: ' + decoder.decode(result.stderr));
      }
      const { modules, redirects }: { modules: Module[]; redirects: Record<string, string> } = JSON
        .parse(decoder.decode(result.stdout));
      const ids = new Map<string, string>();
      for (const mod of modules) {
        const url = mod.specifier;
        if (url.startsWith('file:')) ids.set(url, normalizePath(fileURLToPath(url)));
        // A consumer and the generated router must use one runtime instance.
        if (runtime.protocol !== 'file:' && url.startsWith(runtime.href)) {
          ids.set(url, sourceId(graph.root, url.slice(runtime.href.length)));
        } else if (url.startsWith('https://jsr.io/') && mod.local && mod.size !== undefined) {
          const id = normalizePath(join(graph.root, '.fresh/jsr', new URL(url).pathname));
          ids.set(url, id);
          this.#sources.set(id, mod);
        }
      }
      for (const mod of modules) {
        const id = ids.get(mod.specifier);
        if (!id) continue;
        const edges = new Map<string, string>();
        for (const edge of mod.dependencies ?? []) {
          const url = edge.code?.specifier;
          if (!url) continue;
          const target = ids.get(redirects[url] ?? url);
          if (target) edges.set(edge.specifier, target);
          else if (url.startsWith('npm:')) {
            edges.set(edge.specifier, url.replace(/^npm:\//, 'npm:'));
          }
        }
        this.#edges.set(id, edges);
      }
      // Resolve package islands from the application's own import map,
      // including JSR exports that cannot be converted to a local file URL.
      for (const specifier of islands) {
        const file = this.resolve(specifier, normalizePath(entry));
        if (!file || !isAbsolute(file)) throw new Error('Unresolved island module: ' + specifier);
        if (!graph.islands.includes(file)) graph.islands.push(file);
      }
    } finally {
      await Deno.remove(entry);
    }
  }

  resolve(id: string, importer: string): string | undefined {
    return this.#edges.get(importer)?.get(id);
  }

  async load(id: string): Promise<string | undefined> {
    const source = this.#sources.get(id);
    if (!source?.local || source.size === undefined) return;
    const bytes = await readFile(source.local);
    if (!Number.isSafeInteger(source.size) || source.size < 0 || bytes.length < source.size) {
      throw new Error('Incomplete JSR module: ' + source.specifier);
    }
    return new TextDecoder().decode(bytes.subarray(0, source.size));
  }
}
