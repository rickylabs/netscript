/** Measure 4 of `docs:agent-eval`: the reader solves each task in a fresh project, three times. */
import { join } from '@std/path';
// Types only: `agent-eval.ts` waits for this module, so an import of a value never ends.
import type {
  AgentTaskDefinition,
  corpusFromSnapshot,
  FrozenDocsSnapshot,
} from '../../../packages/mcp/benchmarks/agent-eval.ts';
import { createExampleWorkspace, type ExampleWorkspace } from './example-workspace.ts';
import { digest, type DocsTools, docsTools, type Side } from './model-eval.ts';
import { commandReader, type Reader } from './reader.ts';
import {
  callFileTool,
  FILE_TOOLS,
  gradeTask,
  loadTask,
  prepareTask,
  type Task,
  taskGraderFiles,
  taskIds,
} from './tasks.ts';

const RUNS = 3;
const RUNS_WITHOUT_ASKING = 50;
const GRADER_VERSION = 2;

export type TaskSpec =
  & Omit<AgentTaskDefinition, 'maxToolCalls' | 'timeoutMinutes'>
  & {
    readonly maxToolCalls: number;
    readonly timeoutMinutes: number;
  };

export interface TaskOptions {
  readonly tasks: readonly TaskSpec[];
  /** Without `old` and `new`, the agent has no documentation tools. */
  readonly old?: FrozenDocsSnapshot;
  readonly new?: FrozenDocsSnapshot;
  readonly corpusFromSnapshot?: typeof corpusFromSnapshot;
  readonly group?: number;
  readonly dir: string;
  readonly dryRun?: boolean;
  readonly yes?: boolean;
}

/** Everything that a test replaces. */
export interface TaskHost {
  readonly reader: Reader;
  createWorkspace(): Promise<ExampleWorkspace>;
  grade(task: Task, workspace: ExampleWorkspace): Promise<{ passed: boolean; output: string }>;
}

interface Run {
  readonly task: string;
  readonly side: Side | 'without-docs';
  readonly run: number;
  readonly model: string;
  readonly date: string;
  tokens: number;
  minutes: number;
  toolCalls: number;
  readonly history: { name: string; arguments: unknown; result: unknown }[];
  /** Why the agent stopped. */
  stopped: 'done' | 'calls' | 'time' | 'no-json';
  passed: boolean;
  output: string;
}

async function work(
  task: Task,
  root: string,
  run: Run,
  reader: Reader,
  docs: DocsTools | undefined,
  limits: { toolCalls: number; minutes: number },
): Promise<void> {
  const start = performance.now();
  const minutes = () => (performance.now() - start) / 60_000;
  const tools = [...FILE_TOOLS, ...(docs?.tools ?? [])];
  run.stopped = 'calls';
  while (run.toolCalls < limits.toolCalls) {
    if (minutes() >= limits.minutes) {
      run.stopped = 'time';
      break;
    }
    const { text, tokens } = await reader.turn(JSON.stringify({
      task: task.prompt,
      tools,
      remaining: limits.toolCalls - run.toolCalls,
      history: run.history,
      instructions:
        'Work in the project with the tools. Return only JSON: one call as {"name":"read_file","arguments":{"path":"..."}}, or {"done":true} when the task is finished.',
    }));
    run.tokens += tokens;
    let message;
    try {
      message = JSON.parse(text.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/g, ''));
    } catch {
      run.stopped = 'no-json';
      break;
    }
    if (typeof message?.name !== 'string') {
      run.stopped = message?.done === true ? 'done' : 'no-json';
      break;
    }
    run.toolCalls++;
    const { name } = message;
    const args = message.arguments ?? {};
    const result = FILE_TOOLS.some((tool) => tool.name === name)
      ? await callFileTool(task, root, name, args)
      : await docs?.call(name, args) ?? 'Unknown tool. Use a listed tool.';
    run.history.push({ name, arguments: args, result });
  }
  run.minutes = minutes();
}

async function readRun(path: string): Promise<Run | undefined> {
  try {
    return JSON.parse(await Deno.readTextFile(path));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

export async function taskEval(
  o: TaskOptions,
  host: TaskHost = {
    reader: commandReader(),
    createWorkspace: createExampleWorkspace,
    grade: gradeTask,
  },
): Promise<Record<string, unknown>> {
  const { reader } = host;
  const sides: Run['side'][] = (['old', 'new'] as const).filter((side) => o[side]);
  if (sides.length === 0) sides.push('without-docs');
  const jobs = [];
  for (const id of await taskIds()) {
    const limits = o.tasks.find((task) => task.id === id);
    if (!limits) throw new Error(`AGENT_TASKS has no entry for the folder of ${id}.`);
    if (o.group !== undefined && limits.group > o.group) continue;
    const task = await loadTask(id);
    const graderFiles = await taskGraderFiles(id);
    for (const side of sides) {
      const pages = side === 'without-docs'
        ? []
        : o[side]!.documents.map((page) => [page.slug, page.content]);
      const key = await digest([
        GRADER_VERSION,
        reader.model,
        side,
        task,
        { maxToolCalls: limits.maxToolCalls, timeoutMinutes: limits.timeoutMinutes },
        graderFiles,
        pages,
      ]);
      for (let run = 1; run <= RUNS; run++) {
        const path = join(o.dir, `task-${key}-${run}.json`);
        jobs.push({ task, limits, side, run, path, stored: await readRun(path) });
      }
    }
  }
  const pending = jobs.filter((job) => !job.stored).length;
  const plan = { model: reader.model, pending, stored: jobs.length - pending };
  if (o.dryRun) return plan;
  if (pending > RUNS_WITHOUT_ASKING && !o.yes) {
    throw new Error(`${pending} model runs remain. Pass --yes to start them.`);
  }
  await Deno.mkdir(o.dir, { recursive: true, mode: 0o700 });

  const runs: Run[] = [];
  for (const { task, limits, side, run: number, path, stored } of jobs) {
    if (stored) {
      runs.push(stored);
      continue;
    }
    const run: Run = {
      task: task.id,
      side,
      run: number,
      model: reader.model,
      date: new Date().toISOString(),
      tokens: 0,
      minutes: 0,
      toolCalls: 0,
      history: [],
      stopped: 'done',
      passed: false,
      output: '',
    };
    const docs = side === 'without-docs'
      ? undefined
      : await docsTools(o[side]!, o.corpusFromSnapshot!);
    const workspace = await host.createWorkspace();
    try {
      await prepareTask(task, workspace.root);
      await work(task, workspace.root, run, reader, docs, {
        toolCalls: limits.maxToolCalls,
        minutes: limits.timeoutMinutes,
      });
      Object.assign(run, await host.grade(task, workspace));
    } finally {
      await workspace.remove();
    }
    await Deno.writeTextFile(`${path}.tmp`, JSON.stringify(run), { mode: 0o600 });
    await Deno.rename(`${path}.tmp`, path);
    runs.push(run);
  }
  const results = sides.flatMap((side) =>
    [...new Set(runs.map((run) => run.task))].map((task) => {
      const own = runs.filter((run) => run.side === side && run.task === task);
      return {
        side,
        task,
        passed: own.filter((run) => run.passed).length >= 2,
        runs: own.map(({ history: _history, output: _output, ...run }) => run),
      };
    })
  );
  return { ...plan, results };
}
