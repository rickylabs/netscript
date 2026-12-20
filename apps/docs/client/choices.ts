/**
 * The choices of the home page and of a command: the starter, the theme, and the answer of a
 * request.
 *
 * Each list of themes on a page has the same choice. The address of the page keeps it, so a link
 * such as `/?theme=cupertino&from=shop` opens the page with it.
 */

type Name = 'from' | 'theme' | 'scheme';

/** The option that a choice adds to a command. */
const OPTIONS = { from: '--from', theme: '--preset' } as const;

const root = document.documentElement;
const controls = [
  ...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-choice]'),
];
const lines = [...document.querySelectorAll('[data-choices] .code-block__line')]
  .filter((line) => line.textContent.includes('init my-app'));
const picture = document.querySelector<HTMLImageElement>('[data-theme-picture]');

const nameOf = (control: HTMLElement) => control.dataset.choice as Name;

/** The values that the lists of a choice have. The first one is the default. */
function valuesOf(name: Name): string[] {
  return controls.filter((control) => nameOf(control) === name).flatMap((control) =>
    control instanceof HTMLSelectElement
      ? [...control.options].map(({ value }) => value)
      : [control.value]
  );
}

/** The scheme has no value until the reader chooses one. The picture then follows the page. */
const chosen: Partial<Record<Name, string>> = {};

function show(): void {
  const scheme = chosen.scheme ?? root.dataset.scheme;
  for (const control of controls) {
    const name = nameOf(control);
    const value = (name === 'scheme' ? scheme : chosen[name]) ?? valuesOf(name)[0];
    if (control instanceof HTMLSelectElement) control.value = value;
    else control.checked = control.value === value;
  }
  for (const line of lines) writeOptions(line);
  if (!picture) return;
  const theme = chosen.theme ?? valuesOf('theme')[0];
  const change = (address: string) =>
    address.replace(/[^/]+-(?:light|dark)-(\w+\.webp)$/, `${theme}-${scheme}-$1`);
  for (const source of picture.parentElement!.querySelectorAll('source')) {
    source.srcset = change(source.srcset);
  }
  picture.src = change(picture.src);
  const { labels } = controls.find(({ value, type }) => type === 'radio' && value === theme)!;
  picture.alt = `The Members page in the theme ${
    labels![0].querySelector('strong')!.textContent
  }, ${scheme}`;
}

/** Add the options to the command. One that has no space in the box continues on a new line. */
function writeOptions(line: Element): void {
  line.querySelector('[data-options]')?.remove();
  line.normalize();
  const pre = line.closest('pre')!;
  const space = Math.floor((pre.clientWidth - 50) / 8.4);
  const options = document.createElement('span');
  options.dataset.options = '';
  // The command can have several lines. The options follow the last one.
  let length = line.textContent.trimEnd().split('\n').at(-1)!.length;
  for (const name of ['from', 'theme'] as const) {
    // A command that names a starter has no list of starters.
    const value = chosen[name];
    if (!value || !valuesOf(name).includes(value)) continue;
    const option = document.createElement('span');
    option.className = OPTION_CLASS;
    option.textContent = OPTIONS[name];
    const added = OPTIONS[name].length + value.length + 2;
    const fits = length + added <= space;
    length = fits ? length + added : added + 1;
    options.append(fits ? ' ' : ' \\\n  ', option, ` ${value}`);
  }
  if (!options.hasChildNodes()) return;
  // The line ends with a line break, which stays the last character.
  const end = line.lastChild;
  if (end instanceof Text) end.splitText(end.data.trimEnd().length).before(options);
  else line.append(options);
}

/** The class that the highlighter gives to an option such as `--yes`. */
const OPTION_CLASS = 'code-type';

function choose(name: Name, value: string): void {
  // The default needs no option and no entry in the address.
  if (name !== 'scheme' && value === valuesOf(name)[0]) delete chosen[name];
  else chosen[name] = value;
  const address = new URL(location.href);
  if (chosen[name]) address.searchParams.set(name, value);
  else address.searchParams.delete(name);
  history.replaceState(history.state, '', address);
  show();
}

if (controls.length > 0) {
  const { searchParams } = new URL(location.href);
  for (const name of ['from', 'theme', 'scheme'] as const) {
    const value = searchParams.get(name);
    if (value && valuesOf(name).indexOf(value) > (name === 'scheme' ? -1 : 0)) chosen[name] = value;
  }
  for (const control of controls) {
    control.addEventListener('change', () => choose(nameOf(control), control.value));
  }
  new MutationObserver(show).observe(root, { attributeFilter: ['data-scheme'] });
  addEventListener('resize', () => {
    for (const line of lines) writeOptions(line);
  });
  show();
}

for (const tabs of document.querySelectorAll('.home-answers [role=tablist]')) {
  tabs.addEventListener('click', ({ target }) => {
    const tab = (target as Element).closest('[role=tab]');
    if (!tab) return;
    for (const other of tabs.querySelectorAll<HTMLElement>('[role=tab]')) {
      const selected = other === tab;
      other.ariaSelected = String(selected);
      other.tabIndex = selected ? 0 : -1;
      document.getElementById(other.getAttribute('aria-controls')!)!
        .toggleAttribute('data-selected', selected);
    }
  });
}
