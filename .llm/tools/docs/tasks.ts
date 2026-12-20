/** Tasks of `docs:agent-eval --tasks`: the files of a task, the tools of the agent, the hidden test. */
import { dirname, isAbsolute, join, relative, resolve } from '@std/path';
import { copyFiles, type ExampleWorkspace, listFiles, REPO_ROOT } from './example-workspace.ts';

export const TASKS_DIR: string = join(REPO_ROOT, 'packages/mcp/benchmarks/tasks');
const EXAMPLE_DIR: string = join(REPO_ROOT, 'docs/content/_example');
const READ_LIMIT = 40_000;
/** Copied packages, installed packages and local state. They are not files of the project. */
const HIDDEN = /^(?:packages|node_modules|\.git|\.llm|\.env[^/]*)(?:\/|$)|\/node_modules(?:\/|$)/;

export interface Task {
  readonly id: string;
  readonly prompt: string;
  /** Files of the example project that already solve the task. */
  readonly remove: readonly string[];
  /** Folders in which the agent can write. */
  readonly write: readonly string[];
}

const folderOf = (id: string) => join(TASKS_DIR, id.toLowerCase());

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
}

/** Names of the tasks that have a folder, such as `T1`. */
export async function taskIds(): Promise<string[]> {
  const ids: string[] = [];
  for await (const entry of Deno.readDir(TASKS_DIR)) {
    if (entry.isDirectory) ids.push(entry.name.toUpperCase());
  }
  return ids.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

export async function loadTask(id: string): Promise<Task> {
  const { remove, write } = JSON.parse(await Deno.readTextFile(join(folderOf(id), 'task.json')));
  return { id, remove, write, prompt: await Deno.readTextFile(join(folderOf(id), 'prompt.md')) };
}

/** Take the solution out of a fresh project. */
export async function prepareTask(task: Task, root: string): Promise<void> {
  for (const file of task.remove) await Deno.remove(join(root, file));
}

/** Copy a solution into the project: the right one, or one that the hidden test has to refuse. */
export async function solveTask(
  task: Task,
  root: string,
  solution: 'reference' | 'wrong',
): Promise<void> {
  await copyFiles(join(folderOf(task.id), solution), root);
}

/** Contents of the hidden test and example fixture so cache keys invalidate when either changes. */
export async function taskGraderFiles(id: string): Promise<[string, string][]> {
  const entries: [string, string][] = [];
  for (
    const [prefix, dir] of [
      ['check', join(folderOf(id), 'check')],
      ['example', EXAMPLE_DIR],
    ] as const
  ) {
    for (const file of await listFiles(dir)) {
      entries.push([`${prefix}/${file}`, await Deno.readTextFile(join(dir, file))]);
    }
  }
  return entries;
}

/** Add the hidden test after the agent stopped, and run it without access to the internet. */
export async function gradeTask(
  task: Task,
  workspace: ExampleWorkspace,
): Promise<{ passed: boolean; stage: 'generate' | 'test'; output: string }> {
  const generate = await workspace.shell('netscript generate plugins');
  if (generate.code !== 0) return { passed: false, stage: 'generate', output: generate.text };
  await copyFiles(join(folderOf(task.id), 'check'), workspace.root);
  const test = await workspace.shell(
    'deno test --cached-only --no-prompt --allow-env --allow-net=127.0.0.1 --allow-run=deno check.ts',
    300_000,
  );
  return { passed: test.code === 0, stage: 'test', output: test.text };
}

export const FILE_TOOLS: readonly ToolDefinition[] = [
  {
    name: 'list_files',
    description: 'List the files of the project.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_file',
    description: 'Read a text file of the project.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: 'Create or replace a text file of the project.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
];

/** The real path of the nearest existing parent, so that a link cannot lead out of the project. */
async function realParent(path: string): Promise<string> {
  try {
    return await Deno.realPath(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return realParent(dirname(path));
  }
}

async function projectPath(root: string, path: unknown): Promise<string> {
  const full = resolve(root, typeof path === 'string' ? path : '');
  const inside = relative(root, full);
  const real = relative(await Deno.realPath(root), await realParent(full));
  const leaves = (way: string) => way === '..' || way.startsWith('../') || isAbsolute(way);
  if (!inside || leaves(inside) || leaves(real) || HIDDEN.test(inside) || HIDDEN.test(real)) {
    throw new Error('This path is not a file of the project. Call list_files.');
  }
  return inside;
}

/** Run one file tool. The answer of a refused call tells the agent what to do. */
export async function callFileTool(
  task: Task,
  root: string,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  try {
    if (name === 'list_files') {
      return (await listFiles(root)).filter((file) => !HIDDEN.test(file)).join('\n');
    }
    const path = await projectPath(root, args.path);
    if (name === 'read_file') {
      const text = await Deno.readTextFile(join(root, path));
      return text.length > READ_LIMIT
        ? `${text.slice(0, READ_LIMIT)}\n[The file is longer.]`
        : text;
    }
    if (!task.write.some((folder) => path.startsWith(folder))) {
      return `You can write only below ${task.write.join(', ')}.`;
    }
    if (typeof args.content !== 'string') return 'Pass the text of the file as `content`.';
    await Deno.mkdir(dirname(join(root, path)), { recursive: true });
    await Deno.writeTextFile(join(root, path), args.content);
    return `${path} is written.`;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return 'The file does not exist. Call list_files.';
    return error instanceof Error ? error.message.replaceAll(root, '.') : 'The call failed.';
  }
}
