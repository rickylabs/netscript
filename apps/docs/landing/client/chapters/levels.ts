/** Architecture: the same service on four levels, and which line gives what. */
import { detailOn, FEATURES, type LevelNumber, LEVELS } from '../../data/levels.ts';
import { choiceMark } from '../choice-mark.ts';
import { highlight } from '../highlight.ts';
import { whenSeen } from '../motion.ts';
import { branches } from './branches.ts';

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export function start(section: HTMLElement): void {
  const figure = section.querySelector<HTMLElement>('.levels')!;
  const tabs = [...figure.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  const panel = figure.querySelector<HTMLElement>('[role=tabpanel]')!;
  const codes = [...figure.querySelectorAll<HTMLElement>('[data-level]')];
  const text = figure.querySelector<HTMLElement>('.levels__text')!;
  const rows = [...figure.querySelectorAll<HTMLElement>('.levels__features li')];
  let current: LevelNumber = 3;

  const lineOf = (name: string) =>
    codes.find((code) => code.dataset.level === `${current}`)!
      .querySelector<HTMLElement>(`.ln[data-k~='${name}']`) ?? undefined;
  const drawn = branches(figure, lineOf);
  const { light } = highlight(figure, drawn.light);

  function show(level: LevelNumber): void {
    current = level;
    figure.dataset.at = `${level}`;
    light([]);
    for (const tab of tabs) {
      const isCurrent = tab.value === `${level}`;
      tab.ariaSelected = `${isCurrent}`;
      tab.tabIndex = isCurrent ? 0 : -1;
      if (isCurrent) panel.setAttribute('aria-labelledby', tab.id);
    }
    for (const code of codes) {
      code.hidden = code.dataset.level !== `${level}`;
      code.toggleAttribute('data-in', !code.hidden);
    }
    for (const [index, feature] of FEATURES.entries()) {
      const isMissing = !lineOf(feature.line);
      rows[index].toggleAttribute('data-off', isMissing);
      rows[index].querySelector('code')!.textContent = isMissing
        ? feature.from ?? ''
        : detailOn(feature, level);
    }
    text.textContent = LEVELS.find((item) => item.level === level)!.description;
    // On a phone the panel stands under its tab.
    panel.style.order = `${(3 - level) * 2 + 1}`;
    drawn.draw();
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => {
      // The tab stays under the finger when a panel above it closes.
      const { top } = tab.getBoundingClientRect();
      show(Number(tab.value) as LevelNumber);
      scrollBy({ top: tab.getBoundingClientRect().top - top, behavior: 'instant' });
    });
    tab.addEventListener('keydown', (event) => {
      const step = STEPS[event.key];
      if (!step) return;
      event.preventDefault();
      const next = tabs[(index + step + tabs.length) % tabs.length];
      show(Number(next.value) as LevelNumber);
      next.focus();
    });
  }
  choiceMark(figure, {
    height: 3.5,
    bead: 5.5,
    spot: ({ x, y, width }) => [x + 1.75, y, x + width - 1.75, y],
  });

  const redraw = () => drawn.draw(true);
  new ResizeObserver(redraw).observe(figure);
  void document.fonts.ready.then(redraw);
  // The branches grow once, when the figure comes into view.
  drawn.svg.dataset.grow = 'wait';
  whenSeen(figure, () => {
    drawn.svg.dataset.grow = 'run';
    setTimeout(() => delete drawn.svg.dataset.grow, 1800);
  });
}
