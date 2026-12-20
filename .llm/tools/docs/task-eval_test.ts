import { assert, assertEquals } from '@std/assert';
import { dirname, join } from '@std/path';
import { AGENT_TASKS } from '../../../packages/mcp/benchmarks/agent-eval.ts';
import type { ExampleWorkspace } from './example-workspace.ts';
import type { Reader } from './reader.ts';
import { taskEval, type TaskHost } from './task-eval.ts';
import { callFileTool, loadTask } from './tasks.ts';

const JOB = 'workers/jobs/send-invitation.ts';

async function project(): Promise<ExampleWorkspace> {
  const work = await Deno.makeTempDir();
  const root = join(work, 'my-app');
  await Deno.mkdir(dirname(join(root, JOB)), { recursive: true });
  await Deno.mkdir(join(root, 'packages/mcp'), { recursive: true });
  await Deno.writeTextFile(join(root, JOB), 'the solution');
  await Deno.writeTextFile(join(root, 'deno.json'), '{}');
  await Deno.writeTextFile(join(root, 'packages/mcp/mod.ts'), 'framework');
  await Deno.writeTextFile(join(work, 'secret.txt'), 'outside');
  await Deno.symlink(work, join(root, 'workers/link'));
  return {
    root,
    shell: () => Promise.reject(new Error('not used')),
    remove: () => Deno.remove(work, { recursive: true }),
  };
}

Deno.test('the file tools stay in the project and write only where the task allows it', async () => {
  const task = await loadTask('T1');
  const { root, remove } = await project();
  const call = (name: string, path?: string, content?: string) =>
    callFileTool(task, root, name, { path, content });
  try {
    assertEquals((await call('list_files')).split('\n'), ['deno.json', JOB]);
    assertEquals(await call('read_file', JOB), 'the solution');
    for (
      const path of [
        '../secret.txt',
        join(root, '../secret.txt'),
        'workers/link/secret.txt',
        'workers/link/my-app/packages/mcp/mod.ts',
        'packages/mcp/mod.ts',
        'workers/../packages/mcp/mod.ts',
        '.env',
        '',
      ]
    ) {
      assert((await call('read_file', path)).includes('not a file of the project'), path);
      assert((await call('write_file', path, 'x')).includes('not a file of the project'), path);
    }
    assert((await call('write_file', 'deno.json', 'x')).includes('only below workers/'));
    assertEquals(await Deno.readTextFile(join(root, 'deno.json')), '{}');
    assertEquals(
      await call('write_file', 'workers/jobs/new/a.ts', 'x'),
      'workers/jobs/new/a.ts is written.',
    );
    assert((await call('read_file', 'workers/none.ts')).includes('does not exist'));
  } finally {
    await remove();
  }
});

Deno.test('each run starts without the solution, stops at the limit and is stored', async () => {
  const dir = await Deno.makeTempDir();
  const prompts: string[] = [];
  let created = 0, removed = 0, solving = true;
  const reader: Reader = {
    model: 'reader',
    turn(prompt) {
      prompts.push(prompt);
      const { history } = JSON.parse(prompt);
      const text = solving && history.length === 1
        ? '```json\n{"done":true}\n```'
        : JSON.stringify({ name: 'read_file', arguments: { path: JOB } });
      return Promise.resolve({ text, tokens: 3 });
    },
  };
  const host: TaskHost = {
    reader,
    async createWorkspace() {
      created++;
      const workspace = await project();
      return { ...workspace, remove: () => (removed++, workspace.remove()) };
    },
    grade: () => Promise.resolve({ passed: solving, output: 'private output' }),
  };
  try {
    assertEquals(await taskEval({ tasks: AGENT_TASKS, dir, dryRun: true }, host), {
      model: 'reader',
      pending: 3,
      stored: 0,
    });
    assertEquals(
      (await taskEval({ tasks: AGENT_TASKS, dir, group: 0, dryRun: true }, host)).pending,
      0,
    );
    // deno-lint-ignore no-explicit-any
    const first: any = await taskEval({ tasks: AGENT_TASKS, dir }, host);
    assertEquals([created, removed, prompts.length], [3, 3, 6]);
    assertEquals(first.results[0].side, 'without-docs');
    assertEquals(first.results[0].passed, true);
    assertEquals(first.results[0].runs[0].stopped, 'done');
    assertEquals(first.results[0].runs[0].tokens, 6);
    assert(!JSON.stringify(first).includes('private output'));
    assert(prompts.every((p) => !p.includes('the solution') && !p.includes('find_guidance')));
    await taskEval({ tasks: AGENT_TASKS, dir }, host);
    assertEquals(created, 3, 'stored runs are not repeated');

    // Changing task limits invalidates the cache key so the task re-runs.
    const stricter = AGENT_TASKS.map((t) => ({ ...t, maxToolCalls: t.maxToolCalls - 1 }));
    await taskEval({ tasks: stricter, dir }, host);
    assertEquals(created, 6, 'changed limits must invalidate cached task runs');

    solving = false;
    // deno-lint-ignore no-explicit-any
    const limited: any = await taskEval({ tasks: AGENT_TASKS, dir }, {
      ...host,
      reader: { ...reader, model: 'slow' },
    });
    assertEquals(limited.results[0].passed, false);
    assertEquals(limited.results[0].runs[0].toolCalls, 40);
    assertEquals(limited.results[0].runs[0].stopped, 'calls');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('the benchmark command plans the tasks and the hard questions', async () => {
  const root = new URL('../../../', import.meta.url).pathname;
  const dir = await Deno.makeTempDir();
  const plan = async (...args: string[]) => {
    const { code, stdout } = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--allow-env',
        'packages/mcp/benchmarks/agent-eval.ts',
        '--dry-run',
        '--runs',
        dir,
        ...args,
      ],
      cwd: root,
    }).output();
    assertEquals(code, 0, args.join(' '));
    return JSON.parse(new TextDecoder().decode(stdout)).pending;
  };
  try {
    await Deno.writeTextFile(join(dir, 'index.md'), '# Start\n\nA page.\n');
    assertEquals(await plan('--tasks', '--without-docs'), 3);
    assertEquals(await plan('--tasks', '--old', dir, '--new', dir), 6);
    assertEquals(await plan('--hard', '--new', dir), 120 + 63);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
