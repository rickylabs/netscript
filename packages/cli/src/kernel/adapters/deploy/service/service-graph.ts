import { dirname, fromFileUrl, isAbsolute, join, relative, resolve, toFileUrl } from '@std/path';
import { extractModuleReferences } from '../compile/compile-worker-includes.ts';

interface GraphModule {
  specifier: string;
  error?: string;
  npmPackage?: string;
  dependencies?: {
    specifier: string;
    code?: { specifier?: string; error?: string };
    type?: { specifier?: string; error?: string };
  }[];
}

interface NpmPackage {
  name: string;
  version: string;
  dependencies: string[];
}

interface ModuleGraph {
  modules: GraphModule[];
  npmPackages?: Record<string, NpmPackage>;
  redirects: Record<string, string>;
}

export interface ServiceGraph {
  readonly npm: Map<string, NpmPackage>;
  readonly files: Set<string>;
  readonly scopes: Record<string, Record<string, string>>;
  readonly workers: Set<string>;
  readonly remotes: Set<string>;
  readonly diagnostics: string[];
}

/** No ambient runtime flags, exporter credentials or .env file enter a build. */
export function compilerEnvironment(otel: boolean): Record<string, string> {
  const env: Record<string, string> = { OTEL_DENO: String(otel), DENO_NO_UPDATE_CHECK: '1' };
  for (
    const key of [
      'PATH',
      'HOME',
      'USERPROFILE',
      'LOCALAPPDATA',
      'SystemRoot',
      'TEMP',
      'TMP',
      'TMPDIR',
      'DENO_DIR',
      'XDG_CACHE_HOME',
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'NO_PROXY',
    ]
  ) {
    const value = Deno.env.get(key);
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export async function denoGraphCommand(cwd: string, args: string[]): Promise<string> {
  const result = await new Deno.Command('deno', {
    cwd,
    args,
    clearEnv: true,
    env: compilerEnvironment(false),
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
    signal: AbortSignal.timeout(120_000),
  }).output();
  const decoder = new TextDecoder();
  if (!result.success) {
    throw new Error(
      `Cannot verify the service graph. Check the project lock and cache.\n${
        decoder.decode(result.stderr)
      }`,
    );
  }
  return decoder.decode(result.stdout);
}

export function localPath(root: string, path: string): string {
  const rel = relative(root, resolve(root, path));
  if (!rel || rel === '..' || /^\.\.[/\\]/.test(rel) || isAbsolute(rel)) {
    throw new Error(`Expected a file inside ${root}: ${path}`);
  }
  return rel.replaceAll('\\', '/');
}

export async function requireFile(root: string, path: string, hint: string): Promise<void> {
  try {
    const file = await Deno.realPath(join(root, path));
    localPath(root, file);
    if ((await Deno.stat(file)).isFile) return;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  throw new Error(`Missing file ${path}. ${hint}`);
}

/** deno info includes unrelated locked npm packages. Walk only roots in modules and their edges. */
function retainPackage(graph: ServiceGraph, info: ModuleGraph, id: string): void {
  if (graph.npm.has(id)) return;
  const pkg = info.npmPackages?.[id];
  if (!pkg) throw new Error(`Missing npm resolution for ${id}`);
  graph.npm.set(id, pkg);
  for (const dependency of pkg.dependencies) retainPackage(graph, info, dependency);
}

export async function inspectGraph(
  root: string,
  entry: string,
  config: string,
  lock: string,
): Promise<ModuleGraph> {
  const data: ModuleGraph = JSON.parse(
    await denoGraphCommand(root, [
      'info',
      '--json',
      '--no-check',
      '--node-modules-dir=none',
      '--vendor=false',
      '--unstable-raw-imports',
      '--frozen',
      '--lock=' + lock,
      '--config=' + config,
      toFileUrl(join(root, entry)).href,
    ]),
  );
  if (!data.modules.length) throw new Error(`Empty graph for ${entry}`);
  return data;
}

// A scope per importing module preserves workspace aliases without importing other
// members' configs, tasks or permissions into the isolated project.
export function stageImports(
  root: string,
  mod: GraphModule,
  info: ModuleGraph,
): Record<string, string> {
  const imports: Record<string, string> = Object.create(null);
  for (const { specifier, code, type } of mod.dependencies ?? []) {
    const edge = code ?? type;
    if (edge?.error) throw new Error(edge.error);
    const resolved = edge?.specifier;
    if (!resolved) continue;
    if (resolved.startsWith('file:')) {
      const path = localPath(root, fromFileUrl(resolved));
      if (specifier.startsWith('.') && new URL(specifier, mod.specifier).href === resolved) {
        continue;
      }
      imports[specifier] = './' + path;
    } else if (resolved.startsWith('npm:')) {
      const exact = info.redirects[resolved] ?? resolved;
      if (!exact.startsWith('npm:/')) throw new Error(`Missing exact resolution for ${resolved}`);
      imports[specifier] = exact.replace('npm:/', 'npm:');
    } else if (resolved.startsWith('jsr:')) {
      const url = info.redirects[resolved] ?? '';
      const match = /^https:\/\/jsr.io\/(@[^/]+\/[^/]+)\/([^/]+)\//.exec(url);
      if (!match) throw new Error(`Missing exact resolution for ${resolved}`);
      const subpath = resolved.replace(/^jsr:\/?@[^/]+\/[^/]+/, '');
      imports[specifier] = `jsr:${match[1]}@${match[2]}${subpath}`;
    } else if (specifier !== resolved) {
      imports[specifier] = resolved;
    }
  }
  return imports;
}

export async function stageServiceGraph(
  root: string,
  dir: string,
  entry: string,
  workers: string[],
  config: string,
  lock: string,
  unstableNet: boolean,
  target: string,
  bundle = true,
): Promise<ServiceGraph> {
  const graph: ServiceGraph = {
    npm: new Map(),
    files: new Set(),
    scopes: Object.create(null),
    workers: new Set(workers),
    remotes: new Set(),
    diagnostics: [],
  };
  // Only the service is bundled after worker entry files become side-effect stubs.
  // Worker bundles and type-only imports do not depend on those files' runtime exports.
  const serviceImports = new Set<string>();
  const pending = new Set([entry, ...workers]);
  const aliases = new Set<string>();
  for (const path of pending) {
    await requireFile(root, path, 'Check the entrypoint or --worker path.');
    const info = await inspectGraph(root, path, config, lock);
    for (const mod of info.modules) {
      if (mod.npmPackage) retainPackage(graph, info, mod.npmPackage);
      if (/^https?:/.test(mod.specifier)) graph.remotes.add(mod.specifier);
      if (!mod.specifier.startsWith('file:')) {
        if (mod.error) throw new Error(mod.error);
        continue;
      }
      const file = localPath(root, fromFileUrl(mod.specifier));
      if (bundle && path === entry) {
        for (const dependency of mod.dependencies ?? []) {
          const specifier = dependency.code?.specifier;
          if (specifier?.startsWith('file:')) {
            serviceImports.add(localPath(root, fromFileUrl(specifier)));
          }
        }
      }
      if (graph.files.has(file)) continue;
      if (mod.error) {
        // The scaffold normally creates this sibling after prisma generate.
        // Only synthesize it for a generated client, inside the disposable tree.
        if (file.endsWith('/client.server.ts') && mod.error.includes('Module not found')) {
          const original = file.replace(/client\.server\.ts$/, 'client.ts');
          await requireFile(root, original, 'Generate the Prisma client first.');
          const client = await Deno.readTextFile(join(root, original));
          if (client.includes('PrismaClient') && /generated by Prisma/i.test(client)) {
            aliases.add(file);
            pending.add(original);
            continue;
          }
        }
        throw new Error(mod.error + ' Check local imports and generated assets.');
      }
      await requireFile(root, file, 'Check local imports and generated assets.');
      graph.files.add(file);
      const staged = join(dir, file);
      await Deno.mkdir(dirname(staged), { recursive: true });
      const imports = stageImports(root, mod, info);
      if (Object.keys(imports).length) graph.scopes['./' + file] = imports;
      await Deno.copyFile(join(root, file), staged);
      if (!/\.[cm]?[jt]sx?$/i.test(file)) continue;
      const source = await Deno.readTextFile(staged);
      if (/(?:^|\/)client(?:\.server)?\.ts$/.test(file) && /generated by Prisma/i.test(source)) {
        // Preserve the generated client's directory after it moves into a sibling bundle.
        // The deploy verifier rebases literal URLs using the original source map.
        const name = file.split('/').at(-1);
        const patched = source.replace(
          /globalThis\[['"]__dirname['"]\] = path\.dirname\(fileURLToPath\(import\.meta\.url\)\)/,
          `globalThis['__dirname'] = path.dirname(fileURLToPath(new URL("./${name}", import.meta.url)))`,
        );
        if (patched !== source) {
          await Deno.writeTextFile(staged, patched);
        } else if (bundle) {
          throw new Error(
            `Unrecognized generated Prisma client in ${file}. Verify the generator output or use --no-bundle.`,
          );
        }
      }
      if (!/\b(?:Worker|workerUrl)\b/.test(source)) continue;
      const refs = extractModuleReferences(source, /x$/i.test(file));
      if (refs.dynamicWorker && !workers.length) {
        throw new Error(`Dynamic worker in ${file}. Declare its entrypoint with --worker <path>.`);
      }
      let offset = 0;
      let line = 1;
      for (const start of refs.dynamicWorkerOffsets) {
        while (offset < start) if (source[offset++] === '\n') line++;
        graph.diagnostics.push(
          `Dynamic worker at ${file}:${line}. Check every possible target against --worker declarations.`,
        );
      }
      if (refs.clusterUrl && (!unstableNet || target.includes('windows'))) {
        throw new Error(`Cluster worker in ${file} requires --unstable-net and a POSIX target`);
      }
      for (const spec of [...refs.urlWorkerSpecs, ...refs.stringWorkerSpecs]) {
        const url = new URL(spec, mod.specifier);
        const worker = localPath(root, fromFileUrl(url));
        pending.add(worker);
        graph.workers.add(worker);
      }
    }
  }
  for (const alias of aliases) {
    await Deno.writeTextFile(join(dir, alias), "export * from './client.ts';\n");
    graph.files.add(alias);
    graph.diagnostics.push(`Created ${alias} from the generated Prisma client in staging only.`);
  }
  if (graph.workers.has(entry)) throw new Error('A worker cannot be the service entrypoint');
  for (const worker of graph.workers) {
    if (serviceImports.has(worker)) {
      throw new Error(
        `Worker ${worker} is also imported by the service. Move shared exports to a separate module or use --no-bundle.`,
      );
    }
  }
  return graph;
}
