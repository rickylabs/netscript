/** Start: the command and the picture of the picked starter. */
import { STARTERS } from '../../data/start.ts';
import { connectTabs } from '../controls.ts';

export function start(section: HTMLElement): void {
  const text = section.querySelector('.words__text')!;
  const name = section.querySelector('[data-starter]')!;
  const views = section.querySelector('.starter__view')!.children;
  connectTabs(section.querySelector<HTMLElement>('[role=tablist]')!, (index) => {
    text.textContent = STARTERS[index].text;
    name.textContent = STARTERS[index].value;
    for (const [at, view] of [...views].entries()) view.toggleAttribute('data-on', at === index);
  });
}
