/** Keeps the light or dark scheme of the page, and runs the theme buttons. */

/** The script in the head of the page reads the same key before the first paint. */
const STORAGE_KEY = 'ns-theme';

/** Hears about the scheme. A listener can return a promise when its own change takes a moment. */
export type SchemeListener = (dark: boolean) => unknown;

const root = document.documentElement;
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const listeners: SchemeListener[] = [];

/** A browser that blocks the storage keeps the choice for this page only. */
let choice = 'system';
try {
  choice = localStorage.getItem(STORAGE_KEY) ?? choice;
} catch { /* The page follows the system. */ }

export function isDark(): boolean {
  return root.dataset.scheme === 'dark';
}

/** Call the listener now and after each change. */
export function onScheme(listener: SchemeListener): void {
  listeners.push(listener);
  listener(isDark());
}

/** Change the scheme and keep the choice. The promise waits for the listeners. */
export function chooseScheme(next: 'light' | 'dark' | 'system'): Promise<void> {
  choice = next;
  try {
    if (next === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch { /* See above. */ }
  return show();
}

async function show(
  dark = choice === 'system' ? systemDark.matches : choice === 'dark',
): Promise<void> {
  root.dataset.scheme = dark ? 'dark' : 'light';
  await Promise.all(listeners.map((listener) => listener(dark)));
}

for (const button of document.querySelectorAll('[data-theme-button]')) {
  button.addEventListener('click', () => void chooseScheme(isDark() ? 'light' : 'dark'));
}
systemDark.addEventListener('change', () => void show());
// Paper is always light.
addEventListener('beforeprint', () => void show(false));
addEventListener('afterprint', () => void show());
void show();
