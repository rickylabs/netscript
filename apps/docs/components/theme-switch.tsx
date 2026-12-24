import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';

export function ThemeButton(): VNode {
  const label = 'Switch between light and dark';
  return (
    <button
      type='button'
      class='docs-round'
      aria-label={label}
      title={label}
      data-theme-button
    >
      <Icon name='moon' size={22} />
      <Icon name='sun' size={22} />
    </button>
  );
}
