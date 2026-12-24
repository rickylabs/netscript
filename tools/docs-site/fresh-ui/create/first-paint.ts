/**
 * Runs before the page is painted. The app takes the scheme of the page. A look from the address
 * waits for its script, so another one never shows first. A press before the script is there is
 * remembered, and the script repeats it.
 */
export const firstPaint = (defaultCode: string): string =>
  `{
  const root = document.documentElement;
  root.dataset.app = root.dataset.scheme ?? 'light';
  const code = new URLSearchParams(location.search).get('preset');
  if (location.hash.startsWith('#theme=') || (code && code !== ${JSON.stringify(defaultCode)})) {
    root.dataset.wait = '';
  }
  addEventListener('click', ({ target }) => {
    if (root.dataset.builderReady) return;
    const control = target.closest('button, input[type=radio]');
    if (!control) return;
    document.querySelector('[data-pressed]')?.removeAttribute('data-pressed');
    control.dataset.pressed = '';
  }, true);
}`;
