/** Authentication: the code follows the provider, and two callers have the same fields. */
import {
  CALLERS,
  type Provider,
  PROVIDERS,
  SIGN_IN_KINDS,
  variableOf,
} from '../../data/sign-in.ts';
import { choiceMark, dotBefore } from '../choice-mark.ts';
import { connectTabs, press } from '../controls.ts';
import { calm } from '../motion.ts';

export function start(section: HTMLElement): void {
  const texts = section.querySelectorAll<HTMLElement>('.words__text');
  const note = section.querySelector('.access__note')!;
  const parts = section.querySelectorAll<HTMLElement>('[data-kind]');
  connectTabs(section.querySelector<HTMLElement>('[role=tablist]')!, (index) => {
    const kind = SIGN_IN_KINDS[index];
    for (const [other, text] of texts.entries()) text.hidden = other !== index;
    note.textContent = kind.note;
    for (const part of parts) part.hidden = part.dataset.kind !== kind.value;
  });
  startProviders(section);
  startPrincipal(section.querySelector<HTMLElement>('.principal')!);
}

function startProviders(section: HTMLElement): void {
  const list = section.querySelector<HTMLElement>('.providers')!;
  const buttons = [...list.querySelectorAll('button')];
  const show = providerCode(section.querySelector<HTMLElement>('[data-kind=oauth] .code')!);
  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => {
      for (const other of buttons) other.ariaPressed = `${other === button}`;
      show(PROVIDERS[index]);
    });
  }
  choiceMark(list, { height: 8, bead: 5, spot: dotBefore(8) });
}

/** Write another provider into the code: its preset, its variables, and the setting it needs. */
function providerCode(code: HTMLElement): (provider: Provider) => void {
  const [first] = PROVIDERS;
  const pieces = [...code.querySelectorAll<HTMLElement>('i')];
  const preset = pieces.find(({ textContent }) => textContent === first.preset)!;
  const { type } = preset.dataset;
  const [id, secret] = pieces.filter(({ textContent }) =>
    textContent!.startsWith(`'${first.prefix}_`)
  );
  const last = secret.closest('.ln')!.nextElementSibling!;
  // The line of the last setting is a copy of the one for the secret.
  const line = secret.closest('.ln')!.cloneNode(true) as HTMLElement;
  const [setting] = line.querySelectorAll<HTMLElement>('[data-type]');
  const variable = [...line.querySelectorAll('i')]
    .find(({ textContent }) => textContent === secret.textContent)!;
  setting.removeAttribute('data-type');

  return (provider) => {
    preset.textContent = provider.preset;
    // The type card of the page belongs to the first provider.
    if (provider === first) preset.dataset.type = type;
    else preset.removeAttribute('data-type');
    id.textContent = `'${variableOf(provider, 'clientId')}'`;
    secret.textContent = `'${variableOf(provider, 'clientSecret')}'`;
    if (!provider.setting) return line.remove();
    setting.textContent = provider.setting;
    variable.textContent = `'${variableOf(provider, provider.setting)}'`;
    last.after(line);
  };
}

function startPrincipal(figure: HTMLElement): void {
  const buttons = figure.querySelectorAll('button');
  const fields = [...figure.querySelectorAll<HTMLElement>('.principal__value')];
  for (const button of buttons) {
    button.addEventListener('click', () => {
      press(buttons, button.value);
      const { values } = CALLERS[Number(button.value)];
      for (const [index, field] of fields.entries()) {
        const value = values[index] || 'none';
        if (field.textContent === value) continue;
        field.textContent = value;
        field.toggleAttribute('data-none', !values[index]);
        if (calm.matches) continue;
        field.getAnimations().forEach((animation) => animation.cancel());
        field.animate({ opacity: [0, 1] }, { duration: 300, easing: 'ease-out' });
      }
    });
  }
}
