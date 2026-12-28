/** Background jobs: a timeline that runs, a transaction, and four kinds of work. */
import { COMMAND_REQUESTS, JOB_NEWS } from '../../data/jobs.ts';
import { connectTabs, press } from '../controls.ts';
import { type Attempt, type Job, JobSystem } from '../jobs/model.ts';
import { Timeline } from '../jobs/timeline.ts';
import { calm, narrow, whenSeen } from '../motion.ts';
import { rail } from '../rail.ts';

/** Seconds of the system in one second. The time runs faster while a job waits for a lease. */
const SPEED = 4;
const WAITING_SPEED = 22;
const STEP = .1;
/** The first job starts here, and its worker stops here. */
const FIRST_JOB = 1.4;
const FIRST_STOP = 7;
/** The lanes go on for so long before the next job comes. */
const PAUSE = 1.5;

export function start(section: HTMLElement): void {
  startTimeline(section.querySelector<HTMLElement>('.timeline')!);
  startCommand(section.querySelector<HTMLElement>('.command')!);

  const texts = section.querySelectorAll<HTMLElement>('.kinds > .words__text');
  const figures = section.querySelectorAll<HTMLElement>('.kinds .facts');
  connectTabs(section.querySelector<HTMLElement>('.kinds [role=tablist]')!, (index) => {
    for (const [other, text] of texts.entries()) text.hidden = other !== index;
    for (const [other, figure] of figures.entries()) figure.hidden = other !== index;
  });
}

function startTimeline(figure: HTMLElement): void {
  const drawing = figure.querySelector('svg')!;
  const timeline = new Timeline(drawing);
  const news = figure.querySelector('p')!;
  const [enqueue, workers, api] = figure.querySelectorAll('button');
  let isUsed = false;
  let stopsSoon = false;
  let frame = 0;
  let last = 0;

  const example = (listener?: typeof ended) => {
    const system = new JobSystem(listener);
    system.time = FIRST_JOB;
    system.enqueue();
    return system;
  };

  // The first picture: a worker stops while its call is open.
  let system = example();
  while (system.time < FIRST_STOP) system.step(STEP);
  system.stopWorker();
  while (system.isBusy) system.step(STEP);
  system.startWorkers();
  timeline.draw(system, false);

  function ended(job: Job, { end }: Attempt): void {
    news.textContent = end === 'failed'
      ? JOB_NEWS.failed
      : job.attempts.length > 1
      ? JOB_NEWS.doneAgain
      : JOB_NEWS.done;
  }

  function stopWorker(): void {
    const { worker, job } = system.stopWorker();
    news.textContent = (job ? JOB_NEWS.stopped : JOB_NEWS.idleStopped)(worker + 1);
  }

  function label(): void {
    workers.textContent = system.allUp ? 'Stop the worker' : 'Start the worker';
    api.textContent = system.accepts ? 'Fail the API' : 'Restore the API';
    api.ariaPressed = `${!system.accepts}`;
  }

  function run(now: number): void {
    let left = Math.min(.05, (now - last) / 1000) * (system.isWaiting ? WAITING_SPEED : SPEED);
    last = now;
    for (; left > 0; left -= STEP) system.step(Math.min(STEP, left));
    if (stopsSoon && system.time >= FIRST_STOP) {
      stopsSoon = false;
      stopWorker();
      label();
    }
    timeline.draw(system, true);
    if (system.isBusy) {
      frame = requestAnimationFrame(run);
      return;
    }
    frame = 0;
    if (!isUsed) system.startWorkers();
    label();
    timeline.draw(system, false);
  }

  function play(): void {
    if (frame || !system.isBusy) return;
    last = performance.now();
    frame = requestAnimationFrame(run);
  }

  /** The first press ends the example. */
  function use(change: () => void): void {
    if (!isUsed && !frame) system = new JobSystem(ended);
    isUsed = true;
    stopsSoon = false;
    change();
    label();
    timeline.draw(system, frame > 0);
    play();
  }

  /** Time goes on a little, so the next job does not touch the last one. */
  function enqueueAfterPause(): void {
    if (!system.isBusy) system.time += PAUSE;
    system.enqueue();
  }

  enqueue.addEventListener('click', () =>
    use(() => {
      enqueueAfterPause();
      news.textContent = system.accepts ? JOB_NEWS.queued : JOB_NEWS.queuedWithoutApi;
    }));
  workers.addEventListener('click', () =>
    use(() => {
      if (system.allUp) return stopWorker();
      system.startWorkers();
      news.textContent = JOB_NEWS.started;
    }));
  api.addEventListener('click', () =>
    use(() => {
      if (system.accepts) system.refuseCalls();
      else system.acceptCalls();
      news.textContent = system.accepts ? JOB_NEWS.accepted : JOB_NEWS.refused;
      // Without a job on the queue nothing would fail, so one comes with it.
      if (!system.accepts && !system.isBusy) enqueueAfterPause();
    }));

  if (!calm.matches) {
    whenSeen(drawing, () => {
      if (isUsed) return;
      system = example(ended);
      stopsSoon = true;
      news.textContent = JOB_NEWS.start;
      play();
    }, .6);
  }
  new ResizeObserver(() => {
    if (drawing.clientWidth !== timeline.width) timeline.draw(system, frame > 0);
  }).observe(drawing);
}

/** The records are bodies on the strand from BEGIN to COMMIT. It fills as far as a request comes. */
function startCommand(figure: HTMLElement): void {
  const choices = figure.querySelectorAll<HTMLButtonElement>('.toggle button');
  const writes = figure.querySelector<HTMLElement>('.command__writes')!;
  const records = [...writes.querySelectorAll('li')];
  const [begin, commit] = writes.querySelectorAll('.command__edge');
  const after = figure.querySelector('.command__after')!;
  let [request] = COMMAND_REQUESTS;

  const way = rail([...writes.querySelectorAll('svg')], {
    speed: 8,
    tell: (index, full) => records[index - 1]?.toggleAttribute('data-full', full),
  });

  function run(now = false): void {
    // The last body is the commit.
    const isWhole = request.reaches === records.length;
    way.to(isWhole ? records.length + 1 : request.reaches, now);
  }

  function place(): void {
    if (!writes.offsetParent) return;
    const { top } = writes.getBoundingClientRect();
    const at = (element: Element, middle: number) =>
      element.getBoundingClientRect().top - top + middle;
    const [r, middle] = narrow.matches ? [15, 13] : [17, 14];
    way.set(
      [
        { at: at(begin, 12), r: 6, phi: .9 },
        ...records.map((record) => ({ at: at(record, middle), r })),
        { at: at(commit, 12), r: 6, phi: .9 },
      ],
      18,
      { tall: true, half: 2.6, drop: 9 },
    );
    run(true);
  }

  for (const choice of choices) {
    choice.addEventListener('click', () => {
      request = COMMAND_REQUESTS[Number(choice.value)];
      press(choices, choice.value);
      for (const [index, record] of records.entries()) {
        record.lastElementChild!.textContent = request.writes[index];
        record.toggleAttribute('data-off', index >= request.reaches);
      }
      after.textContent = request.after;
      run();
    });
  }
  new ResizeObserver(place).observe(writes);
  void document.fonts.ready.then(place);
}
