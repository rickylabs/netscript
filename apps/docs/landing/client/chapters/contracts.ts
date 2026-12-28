/** Contracts: a request runs through the steps, and stops where the contract stops it. */
import { FIRST_REQUEST, REQUESTS } from '../../data/contracts.ts';
import { calm, narrow } from '../motion.ts';
import { writeCode } from '../paint.ts';
import { rail, type Station } from '../rail.ts';

export function start(section: HTMLElement): void {
  const figure = section.querySelector<HTMLElement>('.gate')!;
  const choices = [...figure.querySelectorAll<HTMLButtonElement>('.words button')];
  const track = figure.querySelector<HTMLElement>('.gate__track')!;
  const steps = [...track.querySelectorAll('span')];
  const [status, code, text, input, answer] = figure.querySelectorAll(
    '.gate__status, .gate__out h3, .gate__out h3 + p, .gate__wire dd',
  );
  const lines = section.querySelectorAll<HTMLElement>('.gate__code .ln[data-k]');
  let current = FIRST_REQUEST;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const way = rail([...track.querySelectorAll('svg')], {
    core: 7.5,
    tell: (index, full) => steps[index]?.toggleAttribute('data-on', full),
  });

  /** The five bodies stand in a row or, on a phone, in a column. */
  function place(): void {
    const isTall = narrow.matches;
    const r = isTall ? 14 : 24;
    const half = isTall ? 2.6 : 4;
    const length = isTall ? track.clientHeight : track.clientWidth;
    const stations: Station[] = steps.map((step, index) => ({
      at: isTall ? (index + .5) * length / steps.length : step.offsetLeft + r,
      r: r - 2,
    }));
    // The answer leaves at the right.
    if (!isTall) stations.push({ at: length - half, r: half, phi: 1.4 });
    way.set(stations, r, { tall: isTall, half, drop: isTall ? 10 : 13 });
    track.style.setProperty('--rail', isTall ? '0px' : `${r * 2}px`);
  }

  function show(index: number): void {
    const before = REQUESTS[current].passes;
    const request = REQUESTS[current = index];
    for (const [i, choice] of choices.entries()) choice.ariaPressed = `${i === index}`;
    way.to(request.passes);
    for (const line of lines) line.toggleAttribute('data-lit', line.dataset.k === request.line);

    // The answer comes when the drop has reached its step.
    clearTimeout(timer);
    const wait = calm.matches ? 0 : Math.min(420, 110 * Math.abs(request.passes - before));
    figure.toggleAttribute('data-wait', wait > 0);
    timer = setTimeout(() => {
      figure.removeAttribute('data-wait');
      status.textContent = `${request.status}`;
      code.textContent = request.code;
      text.textContent = request.text;
      writeCode(input, request.input);
      writeCode(answer, request.answer);
    }, wait);
  }

  for (const [index, choice] of choices.entries()) {
    choice.addEventListener('click', () => show(index));
  }
  new ResizeObserver(() => {
    place();
    way.to(REQUESTS[current].passes, true);
  }).observe(track);
  place();
  show(current);
}
