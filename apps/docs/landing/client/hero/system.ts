/**
 * The first screen: a running system. It grows from one app to a cluster on its own, and stops
 * doing that as soon as the visitor touches it.
 */
import { calm, clamp } from '../motion.ts';
import { Drawing } from './drawing.ts';
import { ANSWERS, PART_IDS, type PartId, STAGES, TRAFFIC } from './model.ts';
import { scale } from './scale.ts';
import { originalOf, Signals } from './signals.ts';
import { Simulation } from './simulation.ts';

/** When the system grows on its own, in milliseconds. */
const TOUR = [1100, 3000, 5600];
/** The traffic rests when nobody has moved, scrolled or typed for this long. */
const QUIET_AFTER = 8000;

export function startSystem(net: HTMLElement): void {
  const host = net.querySelector<HTMLElement>('.net__in')!;
  const text = net.querySelector<HTMLElement>('.net__say')!;
  const simulation = new Simulation();
  const drawing = new Drawing(host, simulation);
  const signals = new Signals(simulation, drawing);
  let isOnTour = true;
  let isVisible = false;
  let lastSeen = performance.now();
  let frame = 0;
  let last = 0;
  let clock = 0;
  let nextSignal = 0;
  let told = -1;

  const bar = scale(net.querySelector<HTMLElement>('.net__bar')!, {
    choose(stage, press) {
      isOnTour = false;
      go(stage);
      if (press) showText();
    },
    drag(stage) {
      isOnTour = false;
      simulation.stage = stage;
      bar.to(stage);
      if (calm.matches) paint();
      else wake();
    },
  });

  function mark(): void {
    const stage = Math.round(simulation.stage);
    if (stage === told) return;
    told = stage;
    bar.mark(stage);
    text.textContent = STAGES[stage].text;
  }

  /** The sentence that answers a press comes into view. */
  function showText(): void {
    const over = text.getBoundingClientRect().bottom + 14 - innerHeight;
    if (over > 0) scrollBy({ top: over, behavior: calm.matches ? 'auto' : 'smooth' });
  }

  function go(stage: number): void {
    lastSeen = performance.now();
    drawing.light();
    simulation.stage = stage;
    bar.to(stage);
    if (calm.matches) paint();
    else wake();
  }

  /** Draw the system at rest. */
  function paint(): void {
    if (calm.matches) simulation.time = simulation.stage;
    simulation.settle(0);
    drawing.draw();
    signals.rest(calm.matches);
    mark();
  }

  function wake(): void {
    if (frame || !isVisible || calm.matches) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  function step(now: number): void {
    const dt = clamp((now - last) / 1000, .001, .034);
    last = now;
    clock += dt;
    const left = simulation.stage - simulation.time;
    const pace = dt * (.9 + 1.2 * Math.max(0, Math.abs(left) - 1)) * (bar.isHeld ? 8 : 1);
    simulation.time += clamp(left, -pace, pace);
    if (Math.abs(simulation.stage - simulation.time) < .002) simulation.time = simulation.stage;
    simulation.settle(dt);

    const isSettled = simulation.time === simulation.stage && !simulation.held;
    const isQuiet = now - lastSeen > QUIET_AFTER && isSettled;
    if (clock > nextSignal && isSettled && !isQuiet) {
      const { every, routes } = TRAFFIC[Math.round(simulation.time)];
      signals.send(routes[Math.random() * routes.length | 0]);
      nextSignal = clock + every * (.6 + Math.random() * .8);
    }
    signals.move(dt);
    drawing.draw(dt);
    mark();
    const isDone = isQuiet && signals.isEmpty && drawing.isStill;
    frame = isVisible && !isDone ? requestAnimationFrame(step) : 0;
  }

  for (const type of ['pointermove', 'pointerdown', 'keydown', 'scroll', 'touchmove']) {
    addEventListener(type, () => {
      lastSeen = performance.now();
      wake();
    }, { passive: true });
  }

  let wasDragged = false;
  const partOf = (target: EventTarget | null) =>
    (target as Element).closest<HTMLButtonElement>('button[data-id]');

  host.addEventListener('click', ({ target, detail }) => {
    const id = partOf(target)?.dataset.id as PartId | undefined;
    // A click with the keys has no count, and it never ends a drag.
    if (!id || (wasDragged && detail > 0)) return;
    isOnTour = false;
    const [route, answer] = ANSWERS[originalOf(id)]!;
    text.textContent = answer;
    net.dataset.pressed = '';
    drawing.light(id);
    showText();
    if (calm.matches) return;
    simulation.nodes[id].beat = 1;
    signals.fade();
    nextSignal = clock + 2.6;
    if (!signals.send(route, true)) signals.send('request', true);
  });

  // The parts are one stop for the keyboard, and the arrow keys go from part to part.
  const setStop = (id: PartId) => {
    for (const part of PART_IDS) drawing.nameOf(part).tabIndex = part === id ? 0 : -1;
  };
  setStop('web');
  host.addEventListener('focusin', ({ target }) => {
    const id = partOf(target)?.dataset.id;
    if (id) setStop(id as PartId);
  });
  host.addEventListener('keydown', (event) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const current = partOf(event.target);
    if (!by || !current) return;
    event.preventDefault();
    const names = PART_IDS.map((id) => drawing.nameOf(id)).filter((name) => !name.hidden);
    const next = names.indexOf(current) + by + names.length;
    names[next % names.length].focus({ preventScroll: true });
  });

  // A body follows the pointer and springs back. On a phone a vertical move still scrolls the page.
  host.addEventListener('pointerdown', ({ target, pointerId, clientX, clientY }) => {
    const button = partOf(target);
    if (!button || calm.matches) return;
    const node = simulation.nodes[button.dataset.id as PartId];
    const listening = new AbortController();
    const { signal } = listening;
    wasDragged = false;
    button.setPointerCapture(pointerId);
    button.addEventListener('pointermove', (event) => {
      const [x, y] = [event.clientX - clientX, event.clientY - clientY];
      if (!simulation.held && Math.hypot(x, y) < 6) return;
      simulation.held = node;
      wasDragged = true;
      node.pullX = x;
      node.pullY = y;
      wake();
    }, { signal });
    const release = () => {
      listening.abort();
      simulation.held = null;
    };
    button.addEventListener('pointerup', release, { signal });
    button.addEventListener('pointercancel', release, { signal });
  });

  function fit(): void {
    const { width, height, left } = host.getBoundingClientRect();
    if (!width) return;
    simulation.resize(width, height, left);
    drawing.resize();
    paint();
  }

  simulation.time = simulation.stage = calm.matches ? 2 : 0;
  bar.to(simulation.stage);
  new ResizeObserver(fit).observe(host);
  void document.fonts.ready.then(fit);
  new IntersectionObserver((entries) => {
    isVisible = entries.at(-1)!.isIntersecting;
    if (isVisible) wake();
  }).observe(host);

  if (calm.matches) return;
  for (const [index, time] of TOUR.entries()) {
    setTimeout(() => {
      if (isOnTour) go(index + 1);
    }, time);
  }
}
