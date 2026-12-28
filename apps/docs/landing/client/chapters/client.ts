/** Client: the compiler finds the old name of a field, and a service moves to its own process. */
import { TRANSPORTS } from '../../data/client.ts';
import type { RenameError } from '../../model.ts';
import { choiceMark } from '../choice-mark.ts';
import { calm, whenSeen } from '../motion.ts';

const OLD = 'email';
const NEW = 'address';
/** The files as the compiler names them, in the order of the page. */
const FILES: Readonly<Record<string, string>> = {
  'invite.ts': 'routers/invite.ts',
  'client.ts': 'lib/send-invitation.ts',
};

export function start(section: HTMLElement): void {
  startRename(section.querySelector<HTMLElement>('.rename')!);
  startTransport(section.querySelector<HTMLElement>('.transport')!);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, calm.matches ? 0 : ms));

function startRename(figure: HTMLElement): void {
  const errors: RenameError[] = JSON.parse(figure.dataset.errors!);
  const field = figure.querySelector('.rename__line b')!;
  const button = figure.querySelector<HTMLButtonElement>('.rename__top button')!;
  const output = figure.querySelector<HTMLElement>('.compiler')!;
  const codes = [...figure.querySelectorAll<HTMLElement>('.src .code')];
  let isRenamed = false;
  let wasPressed = false;
  let run = 0;

  function print(...texts: string[]): void {
    const row = document.createElement('p');
    for (const text of texts) row.appendChild(document.createElement('span')).append(text);
    output.append(row);
  }

  /** Change the name in the contract, and show what the compiler says. */
  async function rename(next: boolean, now = false): Promise<void> {
    const own = ++run;
    isRenamed = next;
    button.textContent = isRenamed ? 'Undo' : 'Rename the field';
    for (const mark of figure.querySelectorAll('.wrong')) unwrap(mark);
    const name = isRenamed ? NEW : OLD;
    if (now) field.textContent = name;
    else {
      output.toggleAttribute('data-old', true);
      const old = field.textContent;
      // The new name is written over the old one, so the field is never empty.
      for (let i = 1; i <= name.length; i++) {
        field.textContent = name.slice(0, i) + old.slice(Math.round(i * old.length / name.length));
        await wait(56);
        if (own !== run) return;
      }
      await wait(160);
      if (own !== run) return;
    }
    output.replaceChildren();
    output.removeAttribute('data-old');

    print('$ deno check services apps');
    if (!isRenamed) {
      for (const file of Object.values(FILES)) print(`Check ${file.split('/').at(-1)}`);
      print('$');
      return;
    }
    const names = Object.keys(FILES);
    for (const error of errors) {
      const line = codes[names.indexOf(error.sample)].querySelectorAll('.ln')[error.line];
      wrap(line, error.column, error.length);
      print(`${FILES[error.sample]}:${error.line + 1}`, error.code, error.message);
      if (!now) await wait(90);
      if (own !== run) return;
    }
    print(`Found ${errors.length} errors.`);
  }

  choiceMark(figure.querySelector<HTMLElement>('.rename__top')!, {
    height: 3.5,
    bead: 5.5,
    live: true,
    current: () => field,
    spot: ({ x, y, width, height }) => [
      x + 1.75,
      y + height,
      Math.max(x + 1.75, x + width - 1.75),
      y + height,
    ],
  });
  button.addEventListener('click', () => {
    wasPressed = true;
    void rename(!isRenamed);
  });
  void rename(calm.matches, true);
  if (calm.matches) return;
  whenSeen(figure, () => {
    setTimeout(() => {
      if (!wasPressed) void rename(true);
    }, 500);
  }, .4);
}

/** Mark the characters that the compiler reported. They can stand in more than one element. */
function wrap(line: Element, from: number, length: number): void {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const found: [text: Text, start: number, end: number][] = [];
  let at = 0;
  for (let text = walker.nextNode() as Text | null; text; text = walker.nextNode() as Text | null) {
    const start = Math.max(from - at, 0);
    const end = Math.min(from + length - at, text.length);
    if (end > start) found.push([text, start, end]);
    at += text.length;
  }
  for (const [text, start, end] of found) {
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    const mark = document.createElement('span');
    mark.className = 'wrong';
    range.surroundContents(mark);
  }
}

function unwrap(mark: Element): void {
  const parent = mark.parentElement!;
  mark.replaceWith(...mark.childNodes);
  parent.normalize();
}

function startTransport(figure: HTMLElement): void {
  const buttons = [...figure.querySelectorAll('button')];
  const call = figure.querySelector('[data-fact=call]')!;
  const processes = figure.querySelector('[data-fact=processes]')!;
  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => {
      const transport = TRANSPORTS[index];
      for (const other of buttons) other.ariaPressed = `${other === button}`;
      figure.toggleAttribute('data-out', transport.value === 'out');
      call.textContent = transport.call;
      processes.textContent = transport.processes;
    });
  }
}
