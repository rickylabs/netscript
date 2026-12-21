import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';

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
