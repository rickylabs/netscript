/** Runs the theme button of the header. */

/** The script in the head of the page reads the same key before the first paint. */
const STORAGE_KEY = 'ns-theme';

const root = document.documentElement;
const systemDark = matchMedia('(prefers-color-scheme: dark)');

/** A browser that blocks the storage keeps the choice for this page only. */
let choice = 'system';
try {
  choice = localStorage.getItem(STORAGE_KEY) ?? choice;
} catch { /* The page follows the system. */ }

function show(): void {
  const dark = choice === 'system' ? systemDark.matches : choice === 'dark';
  root.dataset.scheme = dark ? 'dark' : 'light';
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
systemDark.addEventListener('change', show);
// Paper is always light.
addEventListener('beforeprint', () => {
  root.dataset.scheme = 'light';
});
addEventListener('afterprint', show);
show();
