import { assert, assertEquals, assertRejects } from '@std/assert';
import { dirname, join } from '@std/path';
import { stageServiceGraph } from './service-graph.ts';
import { prepareServiceLock } from './service-lock.ts';

const linux = 'x86_64-unknown-linux-gnu';

async function project(
  files: Record<string, string>,
  run: (root: string, stage: string) => Promise<void>,
) {
  const temp = await Deno.makeTempDir();
  try {
    const root = join(temp, 'app');
    const dir = join(temp, 'stage');
    await Deno.mkdir(dir);
    for (
      const [name, contents] of Object.entries({
        'deno.json': '{}',
        'deno.lock': '{"version":"5"}',
        ...files,
      })
    ) {
      const file = join(root, name);
      await Deno.mkdir(dirname(file), { recursive: true });
      await Deno.writeTextFile(file, contents);
    }
    await run(root, dir);
    for (const [file, contents] of Object.entries(files)) {
      assertEquals(await Deno.readTextFile(join(root, file)), contents);
    }
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
}

function stage(root: string, dir: string, workers: string[] = [], bundle = true) {
  return stageServiceGraph(
    root,
    dir,
    'main.ts',
    workers,
    'deno.json',
    'deno.lock',
    true,
    linux,
    bundle,
  );
}

const shared = {
  'main.ts':
    'import {x} from "./shared.ts"; export const read=()=>x; export const start=()=>new Worker(new URL("./w.ts",import.meta.url));',
  'shared.ts': 'export {x} from "./w.ts";',
  'w.ts': 'export const x=42;',
};

Deno.test('bundle refuses an imported worker before replacing the module', () =>
  project(shared, async (root, dir) => {
    await assertRejects(() => stage(root, dir), Error, 'w.ts is also imported');
    assertEquals(await Deno.readTextFile(join(dir, 'w.ts')), shared['w.ts']);
  }));

Deno.test('direct compilation preserves an imported worker', () =>
  project(shared, async (root, dir) => {
    const g = await stage(root, dir, [], false);
    assert(g.workers.has('w.ts'));
    assertEquals(await Deno.readTextFile(join(dir, 'w.ts')), shared['w.ts']);
  }));

Deno.test('type-only import and supervised fragment keep a single local worker', () =>
  project({
    'main.ts':
      'import type { X } from "./w.ts"; export const opts={workerUrl:new URL("./w.ts#netscript-cluster-v1",import.meta.url)};',
    'w.ts': 'export type X = number;',
  }, async (root, dir) => {
    const g = await stage(root, dir);
    assertEquals([...g.workers], ['w.ts']);
  }));

Deno.test('every dynamic worker site is reported even with a declaration', () =>
  project({
    'main.ts':
      'export const a=(x:string)=>new Worker(x);\nexport const b=(y:string)=>new Worker(y);',
    'w.ts': 'export {};',
  }, async (root, dir) => {
    const g = await stage(root, dir, ['w.ts']);
    assertEquals([...g.workers], ['w.ts']);
    assert(g.diagnostics?.some((m) => m.includes('main.ts:1') && m.includes('--worker')));
    assert(g.diagnostics?.some((m) => m.includes('main.ts:2') && m.includes('--worker')));
  }));

Deno.test('dynamic worker without any declaration remains an error', () =>
  project({
    'main.ts': 'export const a=(x:string)=>new Worker(x);',
  }, async (root, dir) => {
    await assertRejects(() => stage(root, dir), Error, 'Dynamic worker in main.ts');
  }));

Deno.test('missing local module fails closed during staging', () =>
  project({
    'main.ts': 'export { missing } from "./missing.ts";',
  }, async (root, dir) => {
    await assertRejects(() => stage(root, dir), Error, 'Check local imports and generated assets');
  }));

Deno.test('ambiguous peer sets are refused before dependency resolution', () =>
  project({
    'main.ts': 'export {};',
  }, async (root, dir) => {
    const g = await stage(root, dir);
    const ids = ['p@1.0.0_q@1.0.0', 'p@1.0.0_q@2.0.0'];
    const npm: Record<string, { integrity: string }> = {};
    for (const id of ids) {
      g.npm.set(id, { name: 'p', version: '1.0.0', dependencies: [] });
      npm[id] = { integrity: 'synthetic' };
    }
    await assertRejects(
      () => prepareServiceLock(dir, 'main.ts', {}, JSON.stringify({ version: '5', npm }), g),
      Error,
      'Ambiguous npm peer resolution',
    );
  }));
