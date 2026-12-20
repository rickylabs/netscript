/** Light or dark: a button in the header, and a choice of three in the menu of a phone. */
import { Icon, type IconName } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';

const CHOICES: readonly (readonly [value: string, label: string, icon: IconName])[] = [
  ['light', 'Light', 'light'],
  ['dark', 'Dark', 'dark'],
  ['system', 'System', 'theme'],
];

/** `client/theme.ts` runs both controls. */
export function ThemeButton(): VNode {
  const label = 'Switch between light and dark';
  return (
    <button
      type='button'
      class='docs-icon-button'
      aria-label={label}
      title={label}
      data-theme-button
    >
      <Icon name='dark' size={18} />
      <Icon name='light' size={18} />
    </button>
  );
}

export function ThemeChoice(): VNode {
  return (
    <fieldset class='docs-theme-choice'>
      <legend class='docs-sr'>Theme</legend>
      {CHOICES.map(([value, label, icon]) => (
        <label key={value} title={label}>
          <input type='radio' name='theme' value={value} />
          <span class='docs-sr'>{label}</span>
          <Icon name={icon} size={18} />
        </label>
      ))}
    </fieldset>
  );
}
