/**
 * The code blocks in the browser: type cards, definitions, file tabs, versions and copy buttons.
 *
 * The pages hold the finished HTML, so this script only shows, hides and places it.
 */
import type { Token } from '../content/code/highlight.ts';
import type { TypeData } from '../content/code/model.ts';

/** A pointer that only crosses a name opens nothing. */
const OPEN_MS = 300;
/** Time for the way of the pointer from a name into its card. */
const CLOSE_MS = 200;
const ANSWER_MS = 4_000;
const CHOSEN_FILES = 'ns-docs-files';
/** A code block, or a single command on the home page. */
const BLOCK = '.code-block, .code-command, [data-copy-block]';
const PHONE = matchMedia('(width < 768px)');

type Tokens = readonly (readonly Token[])[];

const select = <T extends Element>(
  root: ParentNode,
  query: string,
) => [...root.querySelectorAll<T>(query)];

/** The open card or sheet with the name that it belongs to. */
let open: { name: HTMLElement; view: HTMLElement } | undefined;
let timer: ReturnType<typeof setTimeout>;

// Type cards

function showType(name: HTMLElement, sheet = PHONE.matches): void {
  clearTimeout(timer);
  if (open?.name === name) return;
  close();
  const template = document.querySelector<HTMLTemplateElement>(
    `template[data-card='${name.dataset.type}']`,
  );
  const block = name.closest<HTMLElement>('.code-block');
  if (!template || !block) return;
  const view = document.createElement(sheet ? 'dialog' : 'div');
  view.className = sheet ? 'code-sheet' : 'code-card';
  view.id = 'code-type';
  view.setAttribute('role', 'dialog');
  view.setAttribute('aria-label', `Type of ${name.textContent}`);
  view.append(template.content.cloneNode(true));
  const foot = view.lastElementChild!;
  const copy = sheet ? button('Copy') : copyButton('Copy the type');
  copy.dataset.copy = '';
  foot.append(copy);
  if (sheet) {
    const head = document.createElement('div');
    head.className = 'code-sheet__head';
    const title = document.createElement('span');
    title.textContent = name.textContent;
    const cancel = button('');
    cancel.ariaLabel = 'Close';
    cancel.dataset.close = '';
    cancel.innerHTML = CLOSE_ICON;
    head.append(title, cancel);
    view.prepend(head);
  } else view.popover = 'manual';
  // The card follows the code in the order of the Tab key.
  name.closest('pre')!.after(view);
  open = { name, view };
  name.ariaExpanded = 'true';
  name.setAttribute('aria-controls', view.id);
  if (view instanceof HTMLDialogElement) {
    view.showModal();
    view.addEventListener('close', () => close());
  } else {
    view.showPopover();
    place(name, view);
  }
}

/** Below the name, or above it when the window has more space there. */
function place(name: HTMLElement, view: HTMLElement): void {
  const line = name.getClientRects()[0];
  const { width, height } = view.getBoundingClientRect();
  const below = innerHeight - line.bottom - 8;
  const top = height > below && line.top > below ? line.top - height - 8 : line.bottom + 8;
  const left = Math.max(
    16,
    Math.min(line.left - 17, document.documentElement.clientWidth - width - 16),
  );
  view.style.top = `${top + scrollY}px`;
  view.style.left = `${left + scrollX}px`;
}

function close(focusName = false): void {
  clearTimeout(timer);
  if (!open) return;
  const { name, view } = open;
  open = undefined;
  const focus = focusName || view.contains(document.activeElement);
  view.remove();
  name.ariaExpanded = 'false';
  name.removeAttribute('aria-controls');
  if (focus) name.focus({ preventScroll: true });
}

const CLOSE_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>';

function button(text: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  return element;
}

/** The copy button of a block has the icons already. */
function copyButton(label: string): HTMLElement {
  const element = document.querySelector('.code-block__copy')!.cloneNode(true) as HTMLElement;
  element.ariaLabel = element.title = label;
  return element;
}

// Types and definitions that the page loads later

const loaded = new Map<string, Promise<TypeData>>();

function load(block: HTMLElement): Promise<TypeData> {
  const address = block.dataset.types!;
  let data = loaded.get(address);
  if (!data) {
    data = fetch(address).then((response) => {
      if (!response.ok) throw new Error(`${address} answered ${response.status}.`);
      return response.json();
    });
    data.catch(() => loaded.delete(address));
    loaded.set(address, data);
  }
  return data;
}

function colour(lines: Tokens): HTMLElement[] {
  return lines.map((tokens) => {
    const line = document.createElement('span');
    line.className = 'code-signature';
    line.style.setProperty('--indent', String(tokens[0]?.[0].search(/\S|$/) ?? 0));
    line.append(
      ...tokens.map(([text, syntax]) => {
        if (!syntax) return text;
        const part = document.createElement('span');
        part.className = `code-${syntax}`;
        part.textContent = text;
        return part;
      }),
      '\n',
    );
    return line;
  });
}

/** Show the whole type in the open card. */
async function showFullType(more: HTMLElement): Promise<void> {
  const { name, view } = open!;
  const { types } = await load(name.closest<HTMLElement>('.code-block')!);
  if (open?.view !== view) return;
  view.querySelector('code')!.replaceChildren(...colour(types[Number(name.dataset.type)]));
  view.tabIndex = -1;
  view.focus({ preventScroll: true });
  more.remove();
  if (view.popover) place(name, view);
}

/** Show the definition from another file below the line with the name. */
async function showDefinition(id: number): Promise<void> {
  const { name, view } = open!;
  const block = name.closest<HTMLElement>('.code-block')!;
  const { definitions } = await load(block);
  if (open?.view !== view) return;
  const { file, href, lines } = definitions[id];
  close();
  block.querySelector('.code-definition')?.remove();
  const panel = document.createElement('span');
  panel.className = 'code-definition';
  panel.setAttribute('role', 'group');
  panel.ariaLabel = `Definition in ${file}`;
  panel.tabIndex = -1;
  const head = document.createElement('span');
  head.className = 'code-definition__head';
  const title = document.createElement('span');
  title.textContent = file;
  head.append(block.querySelector('.code-block__head > svg')!.cloneNode(true), title);
  if (href) {
    const link = document.createElement('a');
    link.href = href;
    link.ariaLabel = link.title = 'Open the file on GitHub';
    link.innerHTML = CLOSE_ICON.replace(/d="[^"]*"/, 'd="M13 4h7v7M20 4l-9 9M9 5H4v15h15v-5"');
    head.append(link);
  }
  const cancel = button('');
  cancel.ariaLabel = cancel.title = 'Close';
  cancel.innerHTML = CLOSE_ICON;
  head.append(cancel);
  const body = document.createElement('span');
  body.className = 'code-definition__lines';
  for (const line of lines) {
    const [row] = colour([line]);
    row.className = 'code-definition__line';
    body.append(row);
  }
  panel.append(head, body);
  const remove = () => {
    panel.remove();
    name.focus({ preventScroll: true });
  };
  cancel.addEventListener('click', remove);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') remove();
    // The arrow keys of the block move between its names.
    event.stopPropagation();
  });
  name.closest('.code-block__line')!.after(panel);
  panel.focus({ preventScroll: true });
}

// Names: a block is one stop for the Tab key, and the arrow keys move between its names.

function setCurrent(name: HTMLElement): void {
  for (const other of select<HTMLElement>(name.closest('pre')!, '[data-type][tabindex]')) {
    for (const attribute of ['tabindex', 'role', 'aria-haspopup', 'aria-expanded']) {
      other.removeAttribute(attribute);
    }
  }
  name.tabIndex = 0;
  name.setAttribute('role', 'button');
  name.ariaHasPopup = 'dialog';
  name.ariaExpanded = String(open?.name === name);
}

function move(name: HTMLElement, key: string): HTMLElement | undefined {
  const names = select<HTMLElement>(name.closest('pre')!, '[data-type]')
    .filter((other) => other.getClientRects().length > 0);
  const index = names.indexOf(name);
  if (key === 'ArrowRight') return names[index + 1];
  if (key === 'ArrowLeft') return names[index - 1];
  if (key === 'Home') return names[0];
  if (key === 'End') return names.at(-1);
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return undefined;
  // The nearest name of the next line that has one.
  const line = name.closest('.code-block__line');
  const left = name.getBoundingClientRect().left;
  const others = key === 'ArrowDown' ? names.slice(index + 1) : names.slice(0, index).reverse();
  const first = others.find((other) => other.closest('.code-block__line') !== line);
  const distance = (other: HTMLElement) => Math.abs(other.getBoundingClientRect().left - left);
  return others
    .filter((other) => first && first.closest('.code-block__line')!.contains(other))
    .sort((a, b) => distance(a) - distance(b))[0];
}

function syncPre(pre: HTMLElement): void {
  const names = select<HTMLElement>(pre, '[data-type]');
  if (names.length === 0) return;
  const shown = pre.getClientRects().length > 0;
  const visible = shown ? names.filter((other) => other.getClientRects().length > 0) : names;
  const current = pre.querySelector<HTMLElement>('[data-type][tabindex]');
  if (current && visible.includes(current)) {
    pre.removeAttribute('tabindex');
    return;
  }
  for (const other of select<HTMLElement>(pre, '[data-type][tabindex]')) {
    for (const attribute of ['tabindex', 'role', 'aria-haspopup', 'aria-expanded']) {
      other.removeAttribute(attribute);
    }
  }
  const first = visible[0];
  if (first) {
    setCurrent(first);
    // The names move the code into view, so the block itself is no second stop.
    pre.removeAttribute('tabindex');
    if (!pre.dataset.arrowHint) {
      pre.dataset.arrowHint = '1';
      pre.ariaLabel += ', the arrow keys move between the names';
    }
  } else {
    pre.tabIndex = 0;
  }
}

for (const pre of select<HTMLElement>(document, '.code-block pre')) {
  syncPre(pre);
}

const nameOf = (event: Event) =>
  event.target instanceof Element
    ? event.target.closest<HTMLElement>('.code-block__line [data-type]')
    : null;

document.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'touch') return;
  const name = nameOf(event);
  // A card that the reader works in stays. It can move away from the pointer when it grows.
  if (name && open?.view.contains(document.activeElement)) return;
  if (name) {
    clearTimeout(timer);
    if (open?.name !== name && !PHONE.matches) {
      timer = setTimeout(() => {
        setCurrent(name);
        showType(name);
      }, OPEN_MS);
    }
  } else if (open?.view.contains(event.target as Node)) clearTimeout(timer);
  else {
    clearTimeout(timer);
    const { name, view } = open ?? {};
    // A card with the focus belongs to the keyboard.
    if (name !== document.activeElement && !view?.contains(document.activeElement)) {
      timer = setTimeout(close, CLOSE_MS);
    }
  }
});

document.addEventListener('focusin', (event) => {
  const name = nameOf(event);
  if (name) {
    if (!PHONE.matches && name.matches(':focus-visible')) showType(name);
  } else if (open?.view.popover && !open.view.contains(event.target as Node)) close();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && open?.view.popover) {
    event.preventDefault();
    close();
    return;
  }
  const name = nameOf(event);
  if (!name || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    showType(name);
    return;
  }
  const next = move(name, event.key);
  if (!/^(?:Arrow|Home|End)/.test(event.key)) return;
  event.preventDefault();
  if (!next) return;
  setCurrent(next);
  next.focus();
});

// Tabs, versions and cases

function chooseFile(file: string): void {
  for (const tab of select<HTMLElement>(document, '[role=tab][data-file]')) {
    if (tab.dataset.file !== file) continue;
    for (const other of select<HTMLElement>(tab.parentElement!, '[role=tab]')) {
      const selected = other === tab;
      other.ariaSelected = String(selected);
      other.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls')!)!;
      panel.toggleAttribute('data-selected', selected);
      if (!selected && open && panel.contains(open.name)) close();
      if (selected) select<HTMLElement>(panel, 'pre').forEach(syncPre);
    }
  }
}

/** The files that the reader chose in this visit, the last one at the end. */
function chosenFiles(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(CHOSEN_FILES) ?? '[]');
  } catch {
    return [];
  }
}

function keepFile(file: string): void {
  const files = [...chosenFiles().filter((other) => other !== file), file].slice(-20);
  try {
    sessionStorage.setItem(CHOSEN_FILES, JSON.stringify(files));
  } catch {
    // Without storage, the choice holds for this page.
  }
}

chosenFiles().forEach(chooseFile);

document.addEventListener('keydown', (event) => {
  const tab = event.target instanceof Element ? event.target.closest('[role=tab]') : null;
  if (!tab) return;
  const tabs = select<HTMLElement>(tab.parentElement!, '[role=tab]');
  const index = tabs.indexOf(tab as HTMLElement);
  const next = {
    ArrowRight: tabs[(index + 1) % tabs.length],
    ArrowLeft: tabs.at(index - 1),
    Home: tabs[0],
    End: tabs.at(-1),
  }[event.key];
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.click();
});

/** Press one button of a group. */
function press(button: HTMLElement): void {
  for (const other of button.parentElement!.children) other.ariaPressed = String(other === button);
}

// Copy

/** The text of the code that the reader sees, as it belongs in a file or a terminal. */
function textOf(block: HTMLElement): string {
  if (block.hasAttribute('data-copy-block')) {
    return block.querySelector('pre code:not([hidden] *)')!.textContent;
  }
  return select<HTMLElement>(block, '.code-block__line')
    .filter((line) =>
      line.getClientRects().length > 0 &&
      (line.dataset.change !== 'removed' || block.dataset.view === 'before')
    )
    .map((line) => {
      const copy = line.cloneNode(true) as HTMLElement;
      copy.querySelector('.code-block__sign')?.remove();
      return copy.textContent;
    })
    .join('').trimEnd();
}

async function copy(button: HTMLElement): Promise<void> {
  const view = button.closest<HTMLElement>('.code-card, .code-sheet');
  const block = button.closest<HTMLElement>(BLOCK)!;
  const text = view ? view.querySelector('pre')!.textContent.trimEnd() : textOf(block);
  // A sheet makes the page behind it silent, so it has the answer itself.
  const place = view ?? block;
  let answer = place.querySelector(':scope > .code-block__answer');
  if (!answer) {
    answer = document.createElement('span');
    answer.className = 'code-block__answer';
    answer.setAttribute('role', 'status');
    place.append(answer);
  }
  try {
    await navigator.clipboard.writeText(text);
    button.dataset.copied = '';
    answer.textContent = 'Copied';
  } catch {
    answer.textContent = 'The browser did not allow the copy. Select the text to copy it.';
  }
  setTimeout(() => {
    delete button.dataset.copied;
    answer.textContent = '';
  }, ANSWER_MS);
}

function toggleWrap(block: HTMLElement, control: HTMLElement): void {
  const wrapped = block.toggleAttribute('data-wrap');
  control.ariaPressed = String(wrapped);
  control.title = wrapped ? 'Scroll lines' : 'Wrap lines';
}

// Keep long imports inside the guide column. The same button restores horizontal scrolling.
if (document.querySelector('.guide-path')) {
  for (const block of select<HTMLElement>(document, '.code-block')) {
    const control = block.querySelector<HTMLElement>('.code-block__wrap');
    if (control) toggleWrap(block, control);
  }
}

document.addEventListener('click', (event) => {
  const name = nameOf(event);
  if (name) {
    setCurrent(name);
    name.focus({ preventScroll: true });
    return showType(name);
  }
  const target = event.target as Element;
  const control = target.closest<HTMLElement>(`:is(${BLOCK}) :is(button, a)`);
  const { view } = open ?? {};
  // A click beside the sheet or the card closes it. The sheet fills its own box.
  if (view && (target === view || !view.contains(target)) && !control) return close();
  if (!control) return;
  const block = control.closest<HTMLElement>(BLOCK)!;
  const { file, show, case: shown, definition, more, close: cancel } = control.dataset;
  if (control.matches('.code-block__copy, [data-copy]')) copy(control);
  else if (control.matches('.code-block__wrap')) {
    toggleWrap(block, control);
    if (open && block.contains(open.name)) close();
  } else if (file) {
    chooseFile(file);
    keepFile(file);
  } else if (show) {
    press(control);
    block.dataset.view = show;
    if (open && block.contains(open.name)) close();
    select<HTMLElement>(block, 'pre').forEach(syncPre);
  } else if (shown) {
    press(control);
    select(block, '.code-block__case').forEach((one, index) =>
      one.toggleAttribute('data-selected', index === Number(shown))
    );
    if (open && block.contains(open.name)) close();
    select<HTMLElement>(block, 'pre').forEach(syncPre);
  } else if (more !== undefined) showFullType(control);
  else if (definition) showDefinition(Number(definition));
  else if (cancel !== undefined) close(true);
  else if (control.matches('[href^="#"]')) {
    const line = document.querySelector(control.getAttribute('href')!);
    const panel = line?.closest('[role=tabpanel]');
    const tab = panel && document.getElementById(panel.getAttribute('aria-labelledby')!);
    if (tab) chooseFile(tab.dataset.file!);
    close();
  }
});
