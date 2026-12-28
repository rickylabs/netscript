/** Plugins: the parts of the picked one reach into the app, and a name has one owner. */
import { checkServiceName, LAYERS, PLUGINS } from '../../data/plugins.ts';
import { press } from '../controls.ts';
import { calm, narrow, player } from '../motion.ts';
import { writeCommand } from '../paint.ts';
import { seam } from '../plugins/seam.ts';
import { textMark } from '../text-mark.ts';

export function start(section: HTMLElement): void {
  startMap(section.querySelector<HTMLElement>('.plugin-map')!);
  startNameTest(section.querySelector<HTMLElement>('.name-test')!);
}

function startMap(figure: HTMLElement): void {
  const buttons = figure.querySelectorAll<HTMLButtonElement>('.words button');
  const shape = figure.querySelector<HTMLElement>('.plugin-map__shape')!;
  const app = shape.querySelector<HTMLElement>('.plugin-map__app')!;
  const plugin = shape.querySelector<HTMLElement>('.plugin-map__plugin')!;
  const rows = [...shape.querySelectorAll<HTMLElement>('dl > div')];
  const name = shape.querySelector('.plugin-map__name b')!;
  const source = shape.querySelector('[data-package]')!;
  const command = shape.querySelector('.field code')!;
  const play = player();

  function draw(): void {
    const { clientWidth: width, clientHeight: height } = shape;
    const nameWidth = parseFloat(getComputedStyle(rows[0]).paddingRight);
    const paths = seam({
      width,
      height,
      row: rows[0].offsetHeight,
      nameWidth,
      narrow: narrow.matches,
      edges: rows.map((row) =>
        row.hasAttribute('data-on')
          ? width - nameWidth - (row.lastElementChild as HTMLElement).offsetWidth
          : undefined
      ),
    });
    app.style.clipPath = `path("${paths.app}")`;
    plugin.style.clipPath = `path("${paths.plugin}")`;
  }

  function show(index: number): void {
    const picked = PLUGINS[index];
    for (const [at, row] of rows.entries()) {
      const parts = picked.parts[LAYERS[at]] ?? [];
      row.toggleAttribute('data-on', parts.length > 0);
      row.lastElementChild!.replaceChildren(...parts.map((part) => {
        const element = document.createElement('span');
        element.textContent = part;
        return element;
      }));
    }
    name.textContent = picked.name ?? picked.label;
    source.textContent = picked.package;
    writeCommand(command, picked.command);
    draw();
  }

  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => {
      press(buttons, button.value);
      if (calm.matches) return show(index);
      // The words go before the shape moves, and come back when it has arrived.
      figure.toggleAttribute('data-turns', true);
      play(async (pause) => {
        await pause(130);
        show(index);
        figure.removeAttribute('data-turns');
      });
    });
  }
  new ResizeObserver(draw).observe(shape);
  document.fonts.ready.then(draw);
}

function startNameTest(figure: HTMLElement): void {
  const field = figure.querySelector('input')!;
  const examples = figure.querySelectorAll('button');
  const text = figure.querySelector('.name-test__answer p')!;
  const error = figure.querySelector('.name-test__answer code')!;
  const moveMark = textMark(field.parentElement!, field);

  function check(): void {
    const name = field.value.trim();
    const answer = checkServiceName(name);
    press(examples, name);
    figure.toggleAttribute('data-taken', answer.error !== undefined);
    text.textContent = answer.text;
    error.textContent = answer.error ?? '';
    moveMark();
  }

  field.addEventListener('input', check);
  field.addEventListener('keydown', ({ key }) => {
    if (key === 'Enter') field.blur();
  });
  for (const example of examples) {
    example.addEventListener('click', () => {
      field.value = example.value;
      check();
    });
  }
  // A browser keeps the text of the field when the reader comes back to the page.
  check();
}
