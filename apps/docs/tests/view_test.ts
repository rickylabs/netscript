/** The drawings, run with the real engine on a small fake DOM. They guard the order of movements. */
import { deepStrictEqual as same, ok, strictEqual as is } from 'node:assert/strict';
import { type Frame, mount, type View } from '../client/drawings/engine.ts';
import * as jobs from '../client/drawings/jobs.model.ts';
import { jobsView, rate } from '../client/drawings/jobs.view.ts';
import * as stream from '../client/drawings/stream.model.ts';
import { streamView } from '../client/drawings/stream.view.ts';
import type { Fact, Model } from '../client/drawings/types.ts';
import * as workflow from '../client/drawings/workflow.model.ts';
import { workflowView } from '../client/drawings/workflow.view.ts';
import { element, Figure, install, type Node_ } from './dom.ts';

install();
function open<S extends { t: number; log: readonly Fact[] }>(
  id: string,
  controls: string[],
  model: Model<S>,
  view: (f: Frame) => View<S>,
) {
  const root = new Figure(id, controls), live = root.querySelector('.live');
  const { sim } = mount(element(root), model, view);
  /** Every solid with this class that is still wanted on the stage. */
  const solids = (c: string) =>
    live.all().filter((e) =>
      (e.attrs.get('class') ?? '').startsWith('o ' + c) && e.attrs.get('data-gone') === '0'
    );
  return { root, sim, solids };
}
const openJobs = () => open('jobs', ['order', 'mail', 'worker', 'key', 'long'], jobs, jobsView);
const place = (e: Node_) =>
  e.attrs.get('transform')!.match(/-?[\d.]+/g)!.map(Number) as [number, number];

Deno.test('a failed envelope leaves the stage after the last job has failed', () => {
  const { sim, solids } = openJobs();
  sim.act({ k: 'mail' });
  sim.act({ k: 'order' });
  let seen = 0;
  // One job, four attempts, then nothing is left to do.
  for (let i = 0; i < 4000 && !sim.state().dead.length; i++) {
    sim.run(16);
    seen = Math.max(seen, solids('mail bad').length);
  }
  is(sim.state().dead.length, 1);
  ok(seen > 0, 'the failed email is drawn');
  sim.run(8000);
  is(sim.state().queue.length, 0);
  is(solids('mail bad').length, 0);
  is(rate(sim.state()), 0, 'and then the clock rests');
});

Deno.test('the box leaves the pile after the card of the order has landed', () => {
  const { sim, solids } = open(
    'workflow',
    ['order', 'pay', 'clock', 'process', 'refund'],
    workflow,
    workflowView,
  );
  sim.run(700);
  const boxes = () => solids('box').map((b) => place(b)[0]);
  const pile = Math.min(...boxes());
  sim.act({ k: 'order' });
  let card = NaN;
  for (let i = 0; i < 400 && Math.min(...boxes()) > pile - 2; i++) {
    sim.run(16);
    card = place(solids('card')[0] ?? solids('box')[0])[0];
  }
  ok(Math.min(...boxes()) <= pile - 2, 'the box took off');
  sim.run(4000);
  const seat = place(solids('card')[0])[0];
  ok(Math.abs(card - seat) < 8, `the card was ${Math.abs(card - seat)} px from its seat`);
});

Deno.test('start over clears what was waiting to be read out, and the speed', async () => {
  const { root, sim } = openJobs(), aria = root.querySelector('[role=status]');
  const slow = root.querySelector('.slow'), speed = root.querySelector('.slow span');
  sim.act({ k: 'order' });
  slow.onclick?.();
  is(speed.textContent, 'Speed ½×');
  ok(root.querySelector('ol').innerHTML.includes('Invitation 42'));
  sim.reset();
  is(speed.textContent, 'Speed 1×');
  is(root.querySelector('.words').innerHTML, 'Hint');
  is(sim.state().queue.length, 0);
  // The old sentence was due 600 ms after the press.
  await new Promise((done) => setTimeout(done, 750));
  is(aria.textContent, '');
  // A new run speaks again.
  sim.act({ k: 'order' });
  await new Promise((done) => setTimeout(done, 750));
  is(aria.textContent, 'Invitation 42 stored. Its email job is in the queue.');
});

Deno.test('with reduced motion a drawing does not depend on the frames before it', () => {
  const draw = (step: number) => {
    const { root, sim } = openJobs();
    sim.act({ k: 'order' });
    sim.run(1600, step);
    return ['.live', '.mine'].flatMap((q) =>
      root.querySelector(q).all().map((e) => [...e.attrs].join(' '))
    );
  };
  const { matchMedia } = globalThis;
  Object.assign(globalThis, { matchMedia: () => ({ matches: true }) });
  // One frame of 1.6 seconds draws the same as a hundred frames of 16 ms.
  const a = draw(16), b = draw(1600);
  Object.assign(globalThis, { matchMedia });
  same(a, b);
});

Deno.test('the last skipped email stays for three seconds, and then the clock rests', () => {
  const { sim, solids } = openJobs();
  for (const k of ['key', 'order']) sim.act({ k });
  sim.run(2300);
  for (const k of ['worker', 'worker']) sim.act({ k }); // a crash after the email, and a restart
  let from = 0, to = 0;
  for (let ms = 0; ms < 20_000; ms += 16) {
    sim.run(16);
    if (!solids('mail same').length) continue;
    from ||= ms;
    to = ms;
  }
  ok(to - from > 2_900 && to - from < 3_200, `${to - from} ms`);
  is(rate(sim.state()), 0);
});

Deno.test('at most three updates are in the air while the page catches up', () => {
  const { sim, solids } = open('stream', ['s0', 's1', 's2', 'line', 'reload'], stream, streamView);
  sim.act({ k: 'line' });
  for (let i = 0; i < 9; i++) sim.act({ k: 's' + i % 3 });
  sim.act({ k: 'line' });
  let most = 0, drawn = 0;
  for (let i = 0; i < 1500 && sim.state().page.pos < 9; i++) {
    sim.run(16);
    most = Math.max(most, sim.state().flights.length);
    drawn = Math.max(drawn, solids('ev run').length);
  }
  is(sim.state().page.pos, 9);
  ok(most > 1 && most <= 3, `${most} in the air`);
  ok(drawn > 1 && drawn <= 3, `${drawn} drawn`);
});
