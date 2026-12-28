/** Desktop: the buttons of the window work, and the processes divide. */
import { processes } from '../desktop/processes.ts';
import { calm, clamp, easeOut, whenSeen } from '../motion.ts';

const RESTART_MS = 620;
const GROW_MS = 420;
const DIVIDE_MS = 1100;
const EASING = 'cubic-bezier(.2, 0, 0, 1)';

export function start(section: HTMLElement): void {
  startWindow(section.querySelector<HTMLElement>('.desktop')!);
  startProcesses(section.querySelector<HTMLElement>('.processes')!);
}

function startWindow(figure: HTMLElement): void {
  const app = figure.querySelector<HTMLElement>('.window')!;
  const update = figure.querySelector<HTMLElement>('.window__update')!;
  const open = figure.querySelector<HTMLButtonElement>('.desktop__open')!;
  const text = figure.querySelector<HTMLElement>('.desktop__text')!;

  let starting: ReturnType<typeof setTimeout> | undefined;
  function restart(ready: () => void): void {
    clearTimeout(starting);
    app.toggleAttribute('data-off', true);
    starting = setTimeout(() => {
      ready();
      app.removeAttribute('data-off');
    }, calm.matches ? 0 : RESTART_MS);
  }

  /** The window takes the whole width, or goes back. */
  function resize(button: HTMLButtonElement): void {
    const from = app.getBoundingClientRect();
    button.ariaPressed = `${figure.toggleAttribute('data-wide')}`;
    [button.ariaLabel, button.dataset.other] = [button.dataset.other!, button.ariaLabel!];
    if (calm.matches) return;
    const to = app.getBoundingClientRect();
    const move = `translate(${from.left - to.left}px, ${from.top - to.top}px)`;
    const scale = `scale(${from.width / to.width}, ${from.height / to.height})`;
    app.animate([
      { transformOrigin: '0 0', transform: `${move} ${scale}` },
      { transformOrigin: '0 0', transform: 'none' },
    ], { duration: GROW_MS, easing: EASING });
    text.animate([{ opacity: 0 }, { opacity: 0, offset: .4 }, { opacity: 1 }], { duration: 560 });
  }

  const actions: Readonly<Record<string, (button: HTMLButtonElement) => void>> = {
    hide() {
      clearTimeout(starting);
      app.toggleAttribute('data-hidden', true);
      open.hidden = false;
      open.focus({ preventScroll: true });
    },
    maximise: resize,
    update() {
      restart(() => {
        update.toggleAttribute('data-done', true);
        app.querySelector('button')!.focus({ preventScroll: true });
      });
    },
  };
  for (const button of app.querySelectorAll('button')) {
    button.addEventListener('click', () => actions[button.value](button));
  }
  open.addEventListener('click', () => {
    open.hidden = true;
    app.removeAttribute('data-hidden');
    update.removeAttribute('data-done');
    restart(() => app.querySelector('button')!.focus({ preventScroll: true }));
  });
}

function startProcesses(list: HTMLElement): void {
  const figures = [...list.querySelectorAll('svg')].map((figure) => ({
    figure,
    kind: { processes: +figure.dataset.processes!, memory: +figure.dataset.memory! },
  }));
  const draw = (time: number) => {
    for (const { figure, kind } of figures) figure.innerHTML = processes(kind, time);
  };
  if (calm.matches) return;
  draw(0);
  whenSeen(list, () => {
    const from = performance.now();
    const step = (now: number) => {
      const time = clamp((now - from) / DIVIDE_MS);
      draw(easeOut(time));
      if (time < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, .6);
}
