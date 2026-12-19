import './jobs.main.ts';
import './workflow.main.ts';
import './stream.main.ts';

const root = document.documentElement, b = document.querySelector<HTMLButtonElement>('.theme')!;
const dark = () =>
  root.dataset.theme
    ? root.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme:dark)').matches;
const show = () => b.setAttribute('aria-checked', '' + dark());
b.onclick = () => (root.dataset.theme = dark() ? 'light' : 'dark', show());
show();
