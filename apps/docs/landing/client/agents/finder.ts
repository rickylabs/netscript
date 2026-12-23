/** The search of the MCP server for a function. It has every function with a description. */
import type { FunctionEntry } from '../../data/agents.ts';
import { readFile } from '../files.ts';
import { whenNear } from '../motion.ts';
import { textMark } from '../text-mark.ts';
import { type Indexed, indexFunctions, searchFunctions, wordsOf } from './search.ts';

const EMPTY = 'Type a word, for example queue, cookie or trace.';
const NOT_FOUND =
  'No function has this name. The agent then searches the guides, the examples and the commands.';

export function startFinder(figure: HTMLElement): void {
  const field = figure.querySelector('input')!;
  const examples = [...figure.querySelectorAll<HTMLButtonElement>('.words button')];
  const list = figure.querySelector('ol')!;
  const moveMark = textMark(figure.querySelector('label')!, field);
  let entries: readonly Indexed[] | undefined;

  function show(): void {
    const text = field.value.trim();
    for (const button of examples) button.ariaPressed = `${button.value === text.toLowerCase()}`;
    moveMark();
    if (!entries) return;
    const found = searchFunctions(entries, text);
    list.replaceChildren(
      ...found.length > 0
        ? found.map(({ entry }) => resultOf(entry, wordsOf(text)))
        : [item(paragraph(text ? NOT_FOUND : EMPTY))],
    );
  }

  field.addEventListener('input', show);
  field.addEventListener('keydown', ({ key }) => {
    // On a phone this closes the keyboard.
    if (key === 'Enter') field.blur();
  });
  for (const button of examples) {
    button.addEventListener('click', () => {
      field.value = button.value;
      show();
    });
  }
  whenNear(figure, async () => {
    const functions = await readFile<readonly FunctionEntry[]>('functions.json').catch(() => []);
    if (functions.length === 0) return;
    entries = indexFunctions(functions);
    show();
  });
  show();
}

function item(...children: Element[]): HTMLLIElement {
  const element = document.createElement('li');
  element.append(...children);
  return element;
}

function paragraph(text: string): HTMLParagraphElement {
  const element = document.createElement('p');
  element.textContent = text;
  return element;
}

function resultOf([module, name, text]: FunctionEntry, words: readonly string[]): HTMLLIElement {
  const title = document.createElement('b');
  const parts = words.length > 0 ? name.split(new RegExp(`(${words.join('|')})`, 'i')) : [name];
  title.append(...parts.map((part, index) => {
    if (index % 2 === 0) return part;
    const mark = document.createElement('mark');
    mark.textContent = part;
    return mark;
  }));
  const source = document.createElement('code');
  source.textContent = `@netscript/${module}`;
  return item(title, paragraph(text), source);
}
