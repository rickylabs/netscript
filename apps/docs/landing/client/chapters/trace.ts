/** The trace: its bars grow when it is seen, and a button shows every span. */
import { calm, whenSeen } from '../motion.ts';

const GROW_MS = 3200;

export function start(section: HTMLElement): void {
  const figure = section.querySelector<HTMLElement>('.trace')!;
  const button = figure.querySelector<HTMLButtonElement>('.trace__foot button')!;
  button.addEventListener('click', () => {
    const all = figure.toggleAttribute('data-all');
    button.ariaPressed = `${all}`;
    [button.textContent, button.dataset.other] = [button.dataset.other!, button.textContent];
    figure.removeAttribute('data-play');
    if (!all) return;
    for (const process of figure.querySelectorAll<HTMLDetailsElement>('.trace__process')) {
      process.open = true;
    }
  });
  if (calm.matches) return;
  whenSeen(figure.querySelector('.trace__part')!, () => {
    figure.toggleAttribute('data-play', true);
    setTimeout(() => figure.removeAttribute('data-play'), GROW_MS);
  });
}
