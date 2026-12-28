/** The model writes a view line by line, and the view grows with it. */
import { VIEWS } from '../../data/agents.ts';
import { press } from '../controls.ts';
import { calm, type Pause, player, whenSeen } from '../motion.ts';
import { writeCode } from '../paint.ts';
import { ViewFrame } from './view-frame.ts';

/** What the views send. The code shows the first two as well, so a change there goes into it. */
const values = { email: 'jonas@example.com', role: 'admin', desk: 'B4' };

/** The event that a button of a view sends to the server. */
const EVENTS: Readonly<Record<string, () => string>> = {
  report: () => 'remind { ids: ["c5a6ab52", "9f1e07d4"] }',
  form: () => `invite { email: "${values.email}", role: ["${values.role}"] }`,
  app: () => `office__move_desk { desk: "${values.desk}" }`,
};

export function startViews(figure: HTMLElement): void {
  const buttons = figure.querySelectorAll<HTMLButtonElement>('.words button');
  const question = figure.querySelector('.chat__text')!;
  const author = figure.querySelector('[data-author]')!;
  const source = figure.querySelector('[data-source]')!;
  const event = figure.querySelector('.views__event')!;
  const codes = [...figure.querySelectorAll<HTMLElement>('.views__code > pre')];
  const sizes = new Map(codes.map((code) => [code, sizeOf(code)]));
  const play = player();
  let view = VIEWS[0];
  let lines = linesOf(codes[0]);
  /** Number of the lines that have arrived. */
  let count = lines.length;

  const half = () => Math.ceil(lines.length / 2);
  const setWriting = (writing: boolean) => figure.toggleAttribute('data-writing', writing);
  const frame = new ViewFrame(figure.querySelector('iframe')!, connect);

  /** Show what has arrived: nothing, the first piece from the middle of the reply, or all. */
  function showArrived(opens = false): void {
    if (count === lines.length) frame.show(view.value, { opens });
    else if (count >= half()) frame.show(view.value, { part: true, opens });
    else frame.show('');
  }

  function clear(): void {
    for (const line of lines) line.toggleAttribute('data-off', true);
    count = 0;
    showArrived();
  }

  async function writeUntil(end: number, pause: Pause): Promise<void> {
    setWriting(true);
    while (count < end) {
      lines[count++].removeAttribute('data-off');
      if (count === half()) showArrived(true);
      await pause(84);
    }
  }

  async function finish(pause: Pause): Promise<void> {
    await writeUntil(lines.length, pause);
    showArrived(true);
    await pause(300);
    setWriting(false);
  }

  function select(index: number): void {
    view = VIEWS[index];
    press(buttons, view.value);
    for (const [other, code] of codes.entries()) code.toggleAttribute('data-on', other === index);
    question.textContent = view.question;
    author.textContent = view.author;
    source.textContent = view.source ?? `${sizes.get(codes[index])} characters`;
    event.textContent = view.hint;
    lines = linesOf(codes[index]);
    figure.removeAttribute('data-gone');
  }

  function open(index: number): void {
    select(index);
    if (calm.matches) {
      count = lines.length;
      return showArrived();
    }
    clear();
    play(async (pause) => {
      await pause(260);
      await finish(pause);
    });
  }

  /** The page is gone for a moment. The stream has the lines so far, and the rest follows. */
  function reload(): void {
    play(async (pause) => {
      if (count === lines.length && !calm.matches) {
        // A finished reply is written again up to its middle, and there the page reloads.
        clear();
        await pause(200);
        await writeUntil(half(), pause);
        await pause(700);
      }
      setWriting(false);
      figure.toggleAttribute('data-gone', true);
      await pause(560);
      showArrived();
      figure.removeAttribute('data-gone');
      if (count === lines.length) return;
      await pause(620);
      await finish(pause);
    });
  }

  function send(): void {
    const code = document.createElement('code');
    writeCode(code, EVENTS[view.value]());
    event.replaceChildren('Your server receives', document.createElement('br'), code);
  }

  /** The renderer of the packages does this in an app. */
  function connect(page: Document): void {
    page.addEventListener('submit', (submit) => submit.preventDefault());
    page.addEventListener('click', ({ target }) => {
      const button = (target as Element).closest<HTMLButtonElement>('button');
      if (!button) return;
      if (view.value === 'app') {
        values.desk = button.value;
        press(page.querySelectorAll<HTMLButtonElement>('.floor button'), button.value);
        page.querySelector('[data-place]')!.textContent = `Jonas, desk ${button.value}`;
      }
      send();
    });
    page.addEventListener('input', ({ target }) => {
      const { type, value } = target as HTMLInputElement;
      const name = type === 'radio' ? 'role' : 'email';
      values[name] = value;
      const line = lines.find(({ textContent }) => textContent.startsWith(`$/${name} =`));
      if (line) line.querySelector('.c-string')!.textContent = JSON.stringify(value);
    });
  }

  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => open(index));
  }
  figure.querySelector('.views__again button')!.addEventListener('click', reload);
  if (calm.matches) return showArrived();
  clear();
  whenSeen(figure, () => open(0));
}

function linesOf(code: HTMLElement): HTMLElement[] {
  return [...code.querySelectorAll<HTMLElement>('.ln')];
}

/** The number of characters, with the ends of the lines. */
function sizeOf(code: HTMLElement): number {
  const lines = linesOf(code);
  return lines.reduce((sum, { textContent }) => sum + textContent.length, lines.length - 1);
}
