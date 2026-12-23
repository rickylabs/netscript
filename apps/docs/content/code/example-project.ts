import { dirname, join, relative, resolve } from '@std/path';
import { resolveWorkspaceSurface } from '../../../../.llm/tools/docs/snippet-workspace.ts';

/** Folder of the files that the pages show, below the content. */
export const EXAMPLE_DIR = 'docs/content/_example';
const SCHEMA = 'database/sqlite/spaces/app/schema.ts';
/** What the project keeps from the CLI. The packages come from the checkout instead. */
const KEPT = ['apps', 'contracts', 'database', 'plugins', 'services'];

/** The example project of the documentation on the disk. */
export interface ExampleProject {
  readonly root: string;
  /** Paths of the files in `docs/content/_example/` that the compiler checks. */
  readonly files: readonly string[];
  /** Changes when a file of the project, a package, the lock file or the checker changes. */
  readonly version: string;
}

/**
 * Create the project whose files the pages show.
 *
 * The CLI of this checkout writes the project, and the files in `docs/content/_example/` go on top.
 * So a page shows what a reader gets with the same version. The project has one `deno.json` that
 * takes the packages from the checkout, because the compiler needs a minute to read a workspace
 * with a copy of every package. A project is created again only when the CLI changes.
 */
export async function createExampleProject(
  repoRoot: string,
  cacheDir: string,
): Promise<ExampleProject> {
  const example = join(repoRoot, EXAMPLE_DIR);
  const files = await listFiles(example);
  const surface = await resolveWorkspaceSurface(repoRoot, {});
  // The CLI reads the schema, and it names each route by the path of its file.
  // Workspace imports, exports and catalog entries shape the flattened deno.json.
  const read = [
    Deno.readFile(new URL(import.meta.url)),
    Deno.readFile(join(example, SCHEMA)),
    Deno.readFile(join(repoRoot, 'deno.lock')),
    hashFiles(join(repoRoot, 'packages/cli'), /\.(?:ts|tsx|json)$/).then(encode),
  ];
  const root = join(
    cacheDir,
    `example-${await hash([
      ...await Promise.all(read),
      encode(files.join()),
      encode(JSON.stringify(surface)),
    ])}`,
  );
  const copyFiles = async (to: string) => {
    for (const file of files) {
      await Deno.mkdir(dirname(join(to, file)), { recursive: true });
      await Deno.copyFile(join(example, file), join(to, file));
    }
  };
  if (!await exists(join(root, 'deno.json'))) await scaffold(repoRoot, root, surface, copyFiles);
  await copyFiles(root);
  const sources = await Promise.all([
    hashFiles(example, /./),
    hashFiles(join(repoRoot, 'packages'), /\.(?:ts|tsx)$|deno\.json$/),
    hashFiles(import.meta.dirname!, /^(?:checker|language-server|names|place)\.ts$/),
  ]);
  return {
    root,
    files: files.filter((file) => /\.tsx?$/.test(file)),
    version: await hash([encode(root), ...sources.map(encode)]),
  };
}

async function scaffold(
  repoRoot: string,
  root: string,
  surface: Awaited<ReturnType<typeof resolveWorkspaceSurface>>,
  copyFiles: (to: string) => Promise<void>,
): Promise<void> {
  const work = `${root}-new`;
  await Deno.remove(work, { recursive: true }).catch(ignoreMissing);
  const project = join(work, 'my-app');
  const netscript = (cwd: string, ...args: string[]) =>
    run(cwd, 'run', '-A', join(repoRoot, 'packages/cli/bin/netscript-dev.ts'), ...args);
  await Deno.mkdir(work, { recursive: true });
  const service = ['--service', 'true', '--service-name', 'members'];
  await netscript(
    repoRoot,
    ...['init', 'my-app', '--db', 'sqlite', ...service, '--yes', '--no-git', '--path', work],
  );
  await copyFiles(project);
  await Promise.all([
    netscript(project, 'db', 'generate', '--offline'),
    netscript(project, 'generate', 'routes'),
  ]);

  const flat = join(work, 'flat');
  const imports: Record<string, string> = {};
  await Deno.mkdir(flat);
  for (const path of [...KEPT, 'deno.json']) {
    await Deno.rename(join(project, path), join(flat, path));
  }
  for (const file of await listFiles(flat)) {
    if (!file.endsWith('deno.json')) continue;
    Object.assign(imports, await readMember(flat, file));
    await Deno.remove(join(flat, file));
  }
  // Only the app of the project uses Preact, and its compiler options hold for every file.
  const config = {
    compilerOptions: {
      strict: true,
      jsx: 'precompile',
      jsxImportSource: 'preact',
      types: ['vite/client'],
      lib: ['dom', 'dom.asynciterable', 'dom.iterable', 'deno.ns', 'deno.unstable'],
    },
    imports: { ...imports, ...surface.imports },
    scopes: surface.scopes,
    catalog: surface.catalog,
  };
  await Deno.copyFile(join(repoRoot, 'deno.lock'), join(flat, 'deno.lock'));
  await Deno.writeTextFile(join(flat, 'deno.json'), JSON.stringify(config, null, 2));
  await Deno.remove(root, { recursive: true }).catch(ignoreMissing);
  await Deno.rename(flat, root);
  for await (const { name } of Deno.readDir(dirname(root))) {
    // The projects of earlier versions of the CLI, and the folder of this run.
    const path = join(dirname(root), name);
    if (name.startsWith('example-') && path !== root) await Deno.remove(path, { recursive: true });
  }
}

/** The imports of a member and the names of its exports, with paths from the root. */
async function readMember(root: string, file: string): Promise<Record<string, string>> {
  const directory = dirname(join(root, file));
  const config = JSON.parse(await Deno.readTextFile(join(root, file))) as {
    name?: string;
    imports?: Record<string, string>;
    exports?: string | Record<string, string>;
  };
  const local = (path: string) => {
    const found = `./${relative(root, resolve(directory, path)).replaceAll('\\', '/')}`;
    return path.endsWith('/') ? `${found.replace(/\/$/, '')}/` : found;
  };
  const imports = Object.entries(config.imports ?? {})
    .filter(([name]) => !name.startsWith('@netscript/'))
    .map(([name, target]) => [name, /^\.{0,2}\//.test(target) ? local(target) : target]);
  const entries = typeof config.exports === 'string' ? { '.': config.exports } : config.exports;
  const exported = Object.entries(entries ?? {})
    .map(([name, path]) => [(config.name ?? '') + name.slice(1), local(path)]);
  return Object.fromEntries([...imports, ...exported].filter(([name]) => name));
}

async function run(cwd: string, ...args: string[]): Promise<void> {
  const output = await new Deno.Command(Deno.execPath(), { args, cwd, stdin: 'null' }).output();
  if (output.success) return;
  const text = new TextDecoder().decode(output.stdout) + new TextDecoder().decode(output.stderr);
  throw new Error(
    `The example project of the documentation was not created. "deno ${args.join(' ')}" stopped ` +
      `with code ${output.code}. Correct the error below and build again.\n${text}`,
  );
}

/** Paths of every file below a folder, in a stable order. */
async function listFiles(root: string, below = ''): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(join(root, below))) {
    const path = below ? `${below}/${entry.name}` : entry.name;
    if (entry.name === 'node_modules') continue;
    if (entry.isDirectory) files.push(...await listFiles(root, path));
    else if (entry.isFile) files.push(path);
  }
  return files.sort();
}

export async function hashFiles(root: string, name: RegExp): Promise<string> {
  const files = (await listFiles(root)).filter((file) => name.test(file));
  const contents = await Promise.all(files.map((file) => Deno.readFile(join(root, file))));
  return await hash(contents.flatMap((content, index) => [encode(files[index]), content]));
}

/** A short hash of several contents. */
export async function hash(contents: readonly Uint8Array<ArrayBuffer>[]): Promise<string> {
  const each = await Promise.all(
    contents.map((content) => crypto.subtle.digest('SHA-256', content)),
  );
  const digest = await crypto.subtle.digest('SHA-256', await new Blob(each).arrayBuffer());
  return new Uint8Array(digest).toHex().slice(0, 16);
}

export function encode(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}

async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, () => false);
}

function ignoreMissing(error: unknown): void {
  if (!(error instanceof Deno.errors.NotFound)) throw error;
}
