/** The example project of the documentation, created by the CLI of this checkout. */
import { dirname, fromFileUrl, join } from '@std/path';

export const REPO_ROOT: string = fromFileUrl(new URL('../../..', import.meta.url))
  .replace(/\/$/, '');
const CLI = join(REPO_ROOT, 'packages/cli/bin/netscript-dev.ts');
const EXAMPLE = join(REPO_ROOT, 'docs/content/_example');
const SHELL = `netscript() { deno run -A "$NETSCRIPT_CLI" "$@"; }\n`;

export interface Output {
  readonly code: number;
  readonly text: string;
}

export interface ExampleWorkspace {
  readonly root: string;
  /** Run a POSIX shell script in the project. `netscript` is the CLI of this checkout. */
  shell(script: string, timeoutMs?: number): Promise<Output>;
  remove(): Promise<void>;
}

/** Paths of all files below a folder, sorted. A missing folder has none. */
export async function listFiles(root: string, below = ''): Promise<string[]> {
  const files: string[] = [];
  try {
    for await (const entry of Deno.readDir(join(root, below))) {
      const path = below ? `${below}/${entry.name}` : entry.name;
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      if (entry.isDirectory) files.push(...await listFiles(root, path));
      else if (entry.isFile) files.push(path);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return files.sort();
}

/** Copy every file of a folder into the project. */
export async function copyFiles(from: string, to: string): Promise<string[]> {
  const files = await listFiles(from);
  for (const file of files) {
    await Deno.mkdir(dirname(join(to, file)), { recursive: true });
    await Deno.copyFile(join(from, file), join(to, file));
  }
  return files;
}

async function shell(cwd: string, script: string, timeoutMs = 120_000): Promise<Output> {
  const { code, stdout, stderr } = await new Deno.Command('sh', {
    args: ['-c', SHELL + script],
    cwd,
    env: { NETSCRIPT_CLI: CLI, NO_COLOR: '1', DENO_NO_UPDATE_CHECK: '1' },
    stdin: 'null',
    signal: AbortSignal.timeout(timeoutMs),
  }).output();
  const decode = new TextDecoder();
  return { code, text: decode.decode(stdout) + decode.decode(stderr) };
}

/**
 * Create the project with its service, its two plugins and the files that the pages show.
 * The CLI copies the packages from this checkout, so the project has to be inside it.
 */
export async function createExampleWorkspace(): Promise<ExampleWorkspace> {
  const parent = join(REPO_ROOT, '.llm/tmp');
  await Deno.mkdir(parent, { recursive: true });
  const work = await Deno.makeTempDir({ dir: parent, prefix: 'docs-example-' });
  const root = join(work, 'my-app');
  const remove = () => Deno.remove(work, { recursive: true });
  const step = async (cwd: string, script: string) => {
    const { code, text } = await shell(cwd, script);
    if (code !== 0) {
      throw new Error(
        `The example project was not created. "${script}" ended with ${code}.\n${text}`,
      );
    }
  };
  try {
    await step(
      work,
      'netscript init my-app --db sqlite --service true --service-name members --yes --no-git --path .',
    );
    await step(root, 'netscript plugin install stream --name streams');
    await step(root, 'netscript plugin install worker --name workers');
    await copyFiles(EXAMPLE, root);
    await step(root, 'netscript generate plugins');
  } catch (error) {
    await remove();
    throw error;
  }
  return { root, shell: (script, timeoutMs) => shell(root, script, timeoutMs), remove };
}
