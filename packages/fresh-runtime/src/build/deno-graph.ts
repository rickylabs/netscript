import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizePath } from 'vite';
import { sourceId } from './framework-sources.ts';
import type { RouteGraph } from './fs-routes.ts';

interface Module {
  specifier: string;
  npmPackage?: string;
  local?: string;
  size?: number;
  dependencies?: { specifier: string; code?: { specifier?: string } }[];
}

interface GraphInfo {
  modules: Module[];
  redirects: Record<string, string>;
  npmPackages?: Record<string, { localPath?: string }>;
}

interface Edge {
  target: string;
  /** Original Deno dependency requirement, including its locked range and subpath. */
  requirement?: string;
  packageRoot?: string;
}

export interface IndexOptions {
  /** Allow updating an incomplete or stale deno.lock during Vite dev serve. */
  allowLockUpdate?: boolean;
}

/** Deno owns workspace, scope, catalog and JSR resolution. Keep each edge scoped to
 * its actual importer, including two packages using different versions of the same name. */
export class DenoGraph {
  #edges = new Map<string, Map<string, Edge>>();
  #sources = new Map<string, Module>();
  #pending = new Map<string, Promise<void>>();
  #aliases = new Map<string, string>();
  #root = '';
  #allowLockUpdate = false;
  #lockUpdate: Promise<unknown> = Promise.resolve();

  constructor(private readonly registry: string | undefined = Deno.env.get('JSR_URL')) {}

  async index(
    graph: RouteGraph,
    extra: readonly string[],
    options: IndexOptions = {},
  ): Promise<void> {
    this.#edges.clear();
    this.#sources.clear();
    this.#aliases.clear();
    this.#root = graph.root;
    this.#allowLockUpdate = options.allowLockUpdate ?? false;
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
      await this.#indexFile(entry);
      // Resolve package islands from the application's own import map,
      // including JSR exports that cannot be converted to a local file URL.
      for (const specifier of islands) {
        const file = this.#edges.get(normalizePath(entry))?.get(specifier)?.target;
        if (!file || !isAbsolute(file)) throw new Error('Unresolved island module: ' + specifier);
        if (!graph.islands.includes(file)) graph.islands.push(file);
      }
    } finally {
      await Deno.remove(entry);
    }
  }

  async #indexFile(entry: string): Promise<void> {
    // Deno info does not inherit the parent process's import permissions.
    // A configured JSR mirror needs its exact host and port, even offline.
    const mirror = this.registry && URL.parse(this.registry);
    const permissions = mirror && ['http:', 'https:'].includes(mirror.protocol)
      ? ['--allow-import=' + mirror.host]
      : [];
    const run = (frozen: boolean) =>
      new Deno.Command(Deno.execPath(), {
        args: ['info', '--json', frozen ? '--frozen' : '--frozen=false', ...permissions, entry],
        cwd: this.#root,
      }).output();
    let result = await run(true);
    const decoder = new TextDecoder();
    if (!result.success) {
      const stderr = decoder.decode(result.stderr);
      if (this.#allowLockUpdate && /lockfile is out of date/i.test(stderr)) {
        const retry = this.#lockUpdate.then(() => run(false), () => run(false));
        this.#lockUpdate = retry;
        result = await retry;
      } else {
        throw new Error('Cannot resolve app graph: ' + stderr);
      }
    }
    if (!result.success) {
      throw new Error('Cannot resolve app graph: ' + decoder.decode(result.stderr));
    }
    const { modules, redirects, npmPackages }: GraphInfo = JSON.parse(
      decoder.decode(result.stdout),
    );
    const runtime = new URL('../../', import.meta.url);
    const ids = new Map<string, Edge>();
    for (const mod of modules) {
      const url = mod.specifier;
      if (url.startsWith('file:')) {
        ids.set(url, { target: normalizePath(fileURLToPath(url)) });
      } else if (mod.npmPackage) {
        ids.set(url, {
          target: url.replace(/^npm:\//, 'npm:'),
          packageRoot: npmPackages?.[mod.npmPackage]?.localPath,
        });
      } else if (runtime.protocol !== 'file:' && url.startsWith(runtime.href)) {
        // The generated router and JSR application must use one runtime instance.
        ids.set(url, { target: sourceId(this.#root, url.slice(runtime.href.length)) });
      } else if (/^https?:\/\//.test(url) && mod.local && mod.size !== undefined) {
        const { origin, pathname } = new URL(url);
        const target = normalizePath(
          join(this.#root, '.fresh/jsr', encodeURIComponent(origin), pathname),
        );
        ids.set(url, { target });
        this.#sources.set(target, mod);
      }
    }
    for (const mod of modules) {
      const id = ids.get(mod.specifier)?.target;
      if (!id || mod.npmPackage) continue;
      const edges = new Map<string, Edge>();
      for (const edge of mod.dependencies ?? []) {
        const url = edge.code?.specifier;
        if (!url) continue;
        const resolved = ids.get(redirects[url] ?? url);
        if (resolved) {
          edges.set(
            edge.specifier,
            url.startsWith('npm:') ? { ...resolved, requirement: url } : resolved,
          );
        } else if (url.startsWith('npm:')) {
          const requirement = url.replace(/^npm:\//, 'npm:');
          edges.set(edge.specifier, { target: requirement, requirement });
        }
      }
      this.#edges.set(id, edges);
    }
  }

  invalidate(file: string): void {
    const key = normalizePath(file.split('?', 1)[0]);
    this.#edges.delete(this.#aliases.get(key) ?? key);
    this.#aliases.delete(key);
  }

  async resolve(id: string, importer: string): Promise<Edge | undefined> {
    const key = normalizePath(importer.split('?', 1)[0]);
    importer = this.#aliases.get(key) ?? key;
    // A Vite alias can introduce a source file outside the initial Deno graph.
    // Index that subtree exactly once, even during concurrent client and SSR loads.
    if (
      this.#root && !this.#edges.has(importer) && /\.[cm]?[jt]sx?$/.test(importer) &&
      !/\/(?:node_modules|\.fresh|\.nitro|\.output)\//.test(importer)
    ) {
      // With preserveSymlinks Vite can name the link, while Deno indexes
      // the real file and resolves dependencies in its own workspace scope.
      importer = normalizePath(await Deno.realPath(importer));
      if (importer !== key) this.#aliases.set(key, importer);
      if (this.#edges.has(importer)) return this.#edges.get(importer)?.get(id);
      let loading = this.#pending.get(importer);
      if (!loading) {
        loading = this.#indexFile(importer).finally(() => this.#pending.delete(importer));
        this.#pending.set(importer, loading);
      }
      await loading;
    }
    return this.#edges.get(importer)?.get(id);
  }

  hasSource(id: string): boolean {
    return this.#sources.has(id);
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
