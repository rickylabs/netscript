/** Deployment: the picked target decides on how many machines the processes run. */
import { commandOf, describeMachines, FIRST_TARGET, TARGETS } from '../../data/deploy.ts';
import { choiceMark, dotBefore } from '../choice-mark.ts';
import { press } from '../controls.ts';
import { MachineDrawing } from '../deploy/drawing.ts';
import { writeCommand } from '../paint.ts';

export function start(section: HTMLElement): void {
  const targets = section.querySelector<HTMLElement>('.deploy__targets')!;
  const buttons = targets.querySelectorAll('button');
  const verbs = section.querySelectorAll<HTMLButtonElement>('.deploy__verbs button');
  const text = section.querySelector('.deploy__text')!;
  const command = section.querySelector('.field code')!;
  const field = section.querySelector<HTMLElement>('.machines')!;
  const drawing = new MachineDrawing(field, TARGETS[FIRST_TARGET].machines);
  let target = TARGETS[FIRST_TARGET];

  function showVerb(verb: string): void {
    press(verbs, verb);
    writeCommand(command, commandOf(target, verb));
  }

  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => {
      target = TARGETS[index];
      press(buttons, button.value);
      text.textContent = target.text;
      for (const verb of verbs) verb.hidden = !target.verbs.includes(verb.value);
      showVerb(target.start);
      field.ariaLabel = describeMachines(target);
      drawing.show(target.machines);
    });
  }
  for (const verb of verbs) verb.addEventListener('click', () => showVerb(verb.value));
  choiceMark(targets, { height: 10, bead: 6, spot: dotBefore(10) });
}
