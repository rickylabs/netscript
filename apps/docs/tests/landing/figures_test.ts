/** The figures that run on the landing page behave like the software that they show. */
import { assert, assertEquals } from '@std/assert';
import { indexFunctions, searchFunctions, wordsOf } from '../../landing/client/agents/search.ts';
import { drawMachines, gapsOf } from '../../landing/client/deploy/machines.ts';
import { processes } from '../../landing/client/desktop/processes.ts';
import {
  ANSWERS,
  LINKS,
  NARROW,
  PART_IDS,
  PARTS,
  ROUTES,
  STAGES,
  type Step,
  STILL,
  TRAFFIC,
  WIDE,
} from '../../landing/client/hero/model.ts';
import { type Attempt, type Job, JobSystem } from '../../landing/client/jobs/model.ts';
import { ChangeLog, isDelivered, RECEIVERS } from '../../landing/client/live/model.ts';
import { seam } from '../../landing/client/plugins/seam.ts';
import { TARGETS } from '../../landing/data/deploy.ts';
import { WINDOW_KINDS } from '../../landing/data/desktop.ts';

const isDrawable = (source: string) => source.length > 20 && !/NaN|undefined|Infinity/.test(source);

/** Run the system in steps of a tenth of a second. */
function run(system: JobSystem, seconds: number): void {
  for (let i = 0; i < seconds * 10; i++) system.step(.1);
}

Deno.test('a job of a stopped worker waits for the end of its lease, then the other one runs it', () => {
  const ended: [Job, Attempt][] = [];
  const system = new JobSystem((job, attempt) => ended.push([job, attempt]));
  system.enqueue();
  run(system, 4);
  const { worker, job } = system.stopWorker();
  assertEquals(job?.number, 1);
  run(system, 50);
  assertEquals(ended.length, 0);
  assert(system.isWaiting);
  run(system, 25);
  const [[, attempt]] = ended;
  assertEquals(attempt.end, 'done');
  assert(attempt.worker !== worker);
  // The API has seen this call before, so it gives its first answer again.
  assertEquals(system.calls.map(({ repeated }) => repeated), [false, true]);
});

Deno.test('a worker tries a refused call three more times, and the job fails after that', () => {
  const ends: (string | undefined)[] = [];
  const system = new JobSystem((_, { end }) => ends.push(end));
  system.refuseCalls();
  system.enqueue();
  run(system, 20);
  assertEquals(ends, ['failed']);
  assertEquals(system.calls.length, 4);
  system.acceptCalls();
  system.enqueue();
  run(system, 20);
  assertEquals(ends, ['failed', 'done']);
});

Deno.test('many jobs end once each, whatever happens to the workers', () => {
  const ended: number[] = [];
  const system = new JobSystem(({ number }) => ended.push(number));
  for (let i = 0; i < 12; i++) system.enqueue();
  run(system, 9);
  system.stopWorker();
  run(system, 30);
  system.startWorkers();
  run(system, 200);
  assertEquals(ended.toSorted((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
  assert(!system.isBusy);
});

Deno.test('the log keeps the commits in order until each receiver has them', () => {
  const log = new ChangeLog();
  const waiting = log.behind;
  assertEquals(log.deliver(), undefined);
  log.write();
  assertEquals(log.behind, waiting + 1);
  log.isStreamUp = true;
  const receivers: number[] = [];
  for (let next = log.deliver(); next; next = log.deliver()) receivers.push(next.receiver);
  assertEquals(
    receivers,
    Array.from({ length: waiting + 1 }, () => RECEIVERS.map((_, i) => i)).flat(),
  );
  assertEquals(log.behind, 0);
  assert(log.entries(6).every(isDelivered));
});

Deno.test('the last place of the log counts the commits that do not fit', () => {
  const log = new ChangeLog();
  for (let i = 0; i < 20; i++) log.write();
  const entries = log.entries(5);
  assertEquals(entries.length, 5);
  assertEquals(entries.at(-1)!.id, 'more');
  assert(/^\d+ more$/.test(entries.at(-1)!.sql));
});

Deno.test('every signal of the first screen follows a connection between parts that are there', () => {
  const has = (from: string, to: string) => LINKS.some(([a, b]) => a === from && b === to);
  const endsOf = (step: Step | `${string}>${string}`) => {
    const [a, b] = step.split(/[<>]/);
    return [a, b];
  };
  const stageOf = (id: string) => id in PARTS ? PARTS[id as keyof typeof PARTS].from : 0;
  for (const [name, steps] of Object.entries(ROUTES)) {
    for (const step of steps) assert(has(...endsOf(step) as [string, string]), `${name}: ${step}`);
  }
  assertEquals(TRAFFIC.length, STAGES.length);
  assertEquals(STILL.length, STAGES.length);
  for (const [stage, { routes }] of TRAFFIC.entries()) {
    for (const step of [...routes.flatMap((route) => ROUTES[route]), ...STILL[stage]]) {
      const [a, b] = endsOf(step);
      assert(has(a, b), step);
      assert(Math.max(stageOf(a), stageOf(b)) <= stage, `${step} in ${STAGES[stage].name}`);
    }
  }
  for (const id of PART_IDS) assert(ANSWERS[PARTS[id].copyOf ?? id], `${id} answers nothing`);
});

Deno.test('the parts of the first screen never cover each other', () => {
  for (const field of [WIDE, NARROW]) {
    // In the first stages a part still leaves its neighbour, so only the later ones stand apart.
    for (const stage of [2, 3]) {
      const spots = PART_IDS.flatMap((id) => {
        const spot = field.parts[id][stage];
        return spot ? [{ id, spot }] : [];
      });
      for (const [index, { id, spot: [x, y, r] }] of spots.entries()) {
        for (const { id: other, spot } of spots.slice(index + 1)) {
          const distance = Math.hypot(x - spot[0], y - spot[1]);
          const joined = [id, other].includes('ai') && [id, other].includes('web');
          assert(joined || distance > r + spot[2], `${id} and ${other} in stage ${stage}`);
        }
      }
    }
  }
});

Deno.test('a machine has the processes that its target puts on it', () => {
  for (const { name, machines } of TARGETS) {
    assertEquals(machines.reduce((sum, [, first, last]) => sum + last - first + 1, 0), 4, name);
    assertEquals(gapsOf(machines).filter(Boolean).length, machines.length - 1, name);
    for (const width of [280, 351, 746, 1000]) {
      const { height, body } = drawMachines({ width, machines });
      assert(isDrawable(body) && height > 150 && height < 460, `${name} at ${width}: ${height}`);
    }
  }
});

Deno.test('the area of the bodies is the memory of the window', () => {
  const areaOf = (source: string) =>
    [...source.matchAll(/ r="([\d.]+)"/g)].reduce((sum, [, r]) => sum + Number(r) ** 2, 0);
  const [first, ...others] = WINDOW_KINDS;
  const unit = areaOf(processes(first, 1)) / first.memory;
  for (const kind of others) {
    const source = processes(kind, 1);
    assertEquals([...source.matchAll(/<circle/g)].length, kind.processes);
    assert(Math.abs(areaOf(source) / kind.memory / unit - 1) < .02, `${kind.memory} MB`);
    // The first moment has one body with all of the memory.
    assert(isDrawable(processes(kind, 0)));
  }
});

Deno.test('the plugin and the app share a seam at every width', () => {
  for (const narrow of [false, true]) {
    for (const edges of [[undefined, 200, 220], [120, undefined, undefined], [90, 90, 90]]) {
      const { app, plugin } = seam({
        width: narrow ? 351 : 1296,
        height: narrow ? 320 : 180,
        row: 60,
        edges,
        nameWidth: narrow ? 0 : 400,
        narrow,
      });
      assert(isDrawable(app) && isDrawable(plugin));
    }
  }
});

Deno.test('the search finds a function by its name, by a word of it and by what it does', () => {
  assertEquals(wordsOf('createServiceClient'), ['create', 'service', 'client']);
  const index = indexFunctions([
    ['sdk/client', 'createServiceClient', 'Create a typed client for a service'],
    ['queue', 'createQueue', 'Create a queue with the adapter of the environment'],
    ['plugin-workers', 'defineJobHandler', 'Define a job that a worker runs from the queue'],
  ]);
  const names = (text: string) => searchFunctions(index, text).map(({ entry }) => entry[1]);
  assertEquals(names('queue'), ['createQueue', 'defineJobHandler']);
  assertEquals(names('typed cli'), ['createServiceClient']);
  assertEquals(names('nothing like this'), []);
  assertEquals(names(' '), []);
});
