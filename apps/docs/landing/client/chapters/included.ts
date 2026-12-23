/** What is included: a cell of the comparison shows the answers of both frameworks. */
import { type Comparison, FIRST_ANSWER, levelOf, longOrigin } from '../../data/included.ts';
import { byId, narrow, whenNarrowChanges } from '../motion.ts';
import { textMark } from '../text-mark.ts';

/** A cell: the index of its feature and of its framework. */
interface Cell {
  readonly feature: number;
  readonly framework: number;
}

/** Steps through the features and the frameworks. */
const STEPS: Readonly<Record<string, readonly [down: number, right: number]>> = {
  ArrowDown: [1, 0],
  ArrowUp: [-1, 0],
  ArrowRight: [0, 1],
  ArrowLeft: [0, -1],
};

const wrap = (index: number, length: number) => (index + length) % length;

export async function start(section: HTMLElement): Promise<void> {
  const { base } = byId('main').dataset;
  const response = await fetch(`${base}landing-files/comparison.json`);
  const { features, frameworks }: Comparison = await response.json();

  const figure = section.querySelector<HTMLElement>('.matrix')!;
  const table = figure.querySelector('table')!;
  const answers = figure.querySelector<HTMLElement>('.matrix__answers')!;
  const rows = [...table.querySelectorAll<HTMLElement>('tbody tr')].map((row) => ({
    row,
    name: row.querySelector<HTMLButtonElement>('.matrix__feature')!,
    cells: [...row.querySelectorAll<HTMLButtonElement>('button.matrix__cell')],
  }));
  const heads = [...table.querySelectorAll<HTMLElement>('thead th')].slice(-frameworks.length);
  const write = connectAnswers(answers);

  const first: Cell = {
    feature: features.findIndex(({ name }) => name === FIRST_ANSWER.feature),
    framework: frameworks.indexOf(FIRST_ANSWER.framework),
  };
  /** The cell that the reader picked last. The pointer shows others for a moment. */
  let picked = first;
  let shown: Cell | undefined;

  function fill({ feature, framework }: Cell): void {
    write(features[feature], frameworks[framework], framework, rows[feature].row.dataset.page!);
  }

  function mark({ feature, framework }: Cell, on: boolean): void {
    const { row, cells } = rows[feature];
    row.toggleAttribute('data-on', on);
    heads[framework].toggleAttribute('data-on', on);
    cells[framework].toggleAttribute('data-picked', on);
    cells[framework].tabIndex = on ? 0 : -1;
  }

  function show(cell: Cell): void {
    if (shown) mark(shown, false);
    mark(cell, true);
    shown = cell;
    fill(cell);
  }

  /** Every place in a row counts. Outside of a cell it is the framework that was picked last. */
  function cellAt(target: EventTarget | null): Cell | undefined {
    if (!(target instanceof Element)) return;
    const feature = rows.findIndex(({ row }) => row.contains(target));
    if (feature < 0) return;
    const framework = rows[feature].cells.findIndex((cell) => cell.parentElement!.contains(target));
    return { feature, framework: framework < 0 ? picked.framework : framework };
  }

  // On a phone the answers open under the row.
  const slot = document.createElement('tr');
  slot.className = 'matrix__slot';
  slot.append(document.createElement('td'));

  function close(): void {
    slot.remove();
    for (const { name } of rows) name.ariaExpanded = 'false';
  }

  function toggle(feature: number): void {
    const { row, name } = rows[feature];
    const wasOpen = name.ariaExpanded === 'true';
    const { top } = name.getBoundingClientRect();
    close();
    if (!wasOpen) {
      name.ariaExpanded = 'true';
      fill({ feature, framework: picked.framework });
      slot.firstElementChild!.append(answers);
      row.after(slot);
    }
    // The row stays under the finger when an open one above it closes.
    const moved = name.getBoundingClientRect().top - top;
    if (moved) scrollBy({ top: moved, behavior: 'instant' });
  }

  function arrange(): void {
    for (const { name } of rows) name.tabIndex = narrow.matches ? 0 : -1;
    if (narrow.matches) {
      if (shown) mark(shown, false);
      shown = undefined;
      close();
      return;
    }
    slot.remove();
    for (const { name } of rows) name.removeAttribute('aria-expanded');
    table.after(answers);
    show(picked);
  }

  table.addEventListener('click', ({ target }) => {
    const cell = cellAt(target);
    if (!cell) return;
    if (narrow.matches) return toggle(cell.feature);
    picked = cell;
    show(picked);
  });
  table.addEventListener('pointerover', ({ target, pointerType }) => {
    if (narrow.matches || pointerType !== 'mouse') return;
    const cell = cellAt(target);
    if (cell) show(cell);
  });
  table.addEventListener('pointerleave', () => {
    if (!narrow.matches) show(picked);
  });
  table.addEventListener('keydown', (event) => {
    const step = STEPS[event.key];
    if (!step || narrow.matches) return;
    event.preventDefault();
    const from = shown ?? picked;
    picked = {
      feature: wrap(from.feature + step[0], features.length),
      framework: wrap(from.framework + step[1], frameworks.length),
    };
    show(picked);
    rows[picked.feature].cells[picked.framework].focus();
  });

  const list = figure.querySelector('select')!;
  const moveMark = textMark(list.parentElement!, list);
  const pickFramework = () => {
    picked = { ...picked, framework: frameworks.indexOf(list.value) };
    for (
      const column of [
        heads,
        ...rows.map(({ cells }) => cells.map((cell) => cell.parentElement!)),
      ]
    ) {
      for (const [index, cell] of column.entries()) {
        cell.toggleAttribute('data-rival', index === picked.framework);
      }
    }
    moveMark();
    if (narrow.matches) close();
  };
  list.addEventListener('change', pickFramework);
  // A browser keeps the choice when the reader comes back to the page.
  if (list.value !== FIRST_ANSWER.framework) pickFramework();

  whenNarrowChanges(arrange);
  arrange();
}

/** Returns a function that writes both answers. */
function connectAnswers(
  answers: HTMLElement,
): (feature: Comparison['features'][number], name: string, at: number, page: string) => void {
  const [question, us, rival] = answers.children;
  const [gives, leaves] = rival.querySelectorAll('p');
  const [, name, origin] = rival.querySelector('b')!.childNodes;
  return (feature, framework, at, page) => {
    const answer = feature.rivals[at];
    question.firstElementChild!.textContent = feature.name;
    question.lastElementChild!.textContent = feature.question;
    us.querySelector('p')!.textContent = feature.answer;
    us.querySelector('a')!.href = page;
    rival.querySelector<HTMLElement>('.level')!.dataset.level = levelOf(answer);
    name.textContent = framework;
    origin.textContent = longOrigin(answer);
    gives.textContent = answer.gives;
    leaves.textContent = answer.leaves ?? '';
    rival.querySelector('a')!.href = answer.source;
  };
}
