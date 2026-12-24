/** Start: the command and the picture of the picked starter. */
import { starterCommand, STARTERS } from '../../data/start.ts';
import { connectTabs } from '../controls.ts';
import { writeCommand } from '../paint.ts';

export function start(section: HTMLElement): void {
  const text = section.querySelector('.words__text')!;
  const command = section.querySelector('.field code')!;
  const views = section.querySelector('.starter__view')!.children;
  connectTabs(section.querySelector<HTMLElement>('[role=tablist]')!, (index) => {
    text.textContent = STARTERS[index].text;
    writeCommand(command, starterCommand(STARTERS[index].value));
    for (const [at, view] of [...views].entries()) view.toggleAttribute('data-on', at === index);
  });
}
