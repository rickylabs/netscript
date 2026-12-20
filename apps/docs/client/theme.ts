/** Runs the theme button of the header and the choice in the menu of a phone. */

/** The script in the head of the page reads the same key before the first paint. */
const STORAGE_KEY = 'ns-theme';

const root = document.documentElement;
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const choices = document.querySelectorAll<HTMLInputElement>('.docs-theme-choice input');

/** A browser that blocks the storage keeps the choice for this page only. */
let choice = 'system';
try {
  choice = localStorage.getItem(STORAGE_KEY) ?? choice;
} catch { /* The page follows the system. */ }

function show(): void {
  const dark = choice === 'system' ? systemDark.matches : choice === 'dark';
  root.dataset.scheme = dark ? 'dark' : 'light';
  for (const input of choices) input.checked = input.value === choice;
}

function choose(next: string): void {
  choice = next;
  try {
    if (next === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch { /* See above. */ }
  show();
}

document.querySelector('[data-theme-button]')?.addEventListener('click', () => {
  choose(root.dataset.scheme === 'dark' ? 'light' : 'dark');
});
for (const input of choices) input.addEventListener('change', () => choose(input.value));
systemDark.addEventListener('change', show);
// Paper is always light.
addEventListener('beforeprint', () => {
  root.dataset.scheme = 'light';
});
addEventListener('afterprint', show);
show();

const channel = document.querySelector<HTMLSelectElement>('.docs-version select');
channel?.addEventListener('change', () => location.assign(channel.value));
