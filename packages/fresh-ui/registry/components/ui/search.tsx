/**
 * @component Search
 * @layer 2
 * @depends theme-seed
 * @description Compact nav search affordance: a button styled as an input that
 * opens the command palette, with a leading search glyph and a trailing ⌘K
 * keyboard hint. Presentational — the consumer wires onOpen to its palette
 * (and any global ⌘K listener lives in an app island).
 */

import type { ButtonHTMLAttributes, VNode } from 'preact';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';

interface SearchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'role' | 'type' | 'onClick'> {
  /** Placeholder/label copy shown inside the field. */
  placeholder?: string;
  /** Keyboard hint glyphs, e.g. `⌘K`. Hidden when empty. */
  shortcut?: string;
  /** Invoked when the field is activated (opens the palette). */
  onOpen?: () => void;
  class?: string;
}

/**
 * Renders the compact nav search trigger.
 */
export function Search(
  { placeholder = 'Search…', shortcut = '⌘K', onOpen, class: className, ...props }: SearchProps,
): VNode {
  // The component owns activation, including when callers spread native handlers.
  if ('onclick' in props) delete props.onclick;
  if ('onClick' in props) delete props.onClick;
  return (
    <button
      {...props}
      type='button'
      class={cn('ns-search', className)}
      data-part='root'
      data-scope='search'
      onClick={() => onOpen?.()}
    >
      <span class='ns-search__icon' data-part='icon' data-scope='search' aria-hidden='true'>
        <Icon name='search' />
      </span>
      <span class='ns-search__label' data-part='label' data-scope='search'>{placeholder}</span>
      {shortcut
        ? (
          <kbd class='ns-kbd ns-search__kbd' data-part='kbd' data-scope='search'>
            {shortcut}
          </kbd>
        )
        : null}
    </button>
  );
}
