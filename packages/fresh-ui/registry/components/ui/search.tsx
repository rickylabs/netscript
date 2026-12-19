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
import type { Renderable } from '../../lib/public-types.ts';

interface SearchProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'role' | 'type' | 'onClick'> {
  /** Placeholder/label copy shown inside the field. */
  placeholder?: string;
  /** Keyboard hint glyphs, e.g. `⌘K`. Hidden when empty. */
  shortcut?: string;
  /** Invoked when the field is activated (opens the palette). */
  onOpen?: () => void;
  /** Control beside the search inside one frame, such as an account menu. */
  end?: Renderable;
  class?: string;
}

/**
 * Renders the compact nav search trigger. Only a search with an `end` gets a frame.
 */
export function Search(
  { placeholder = 'Search…', shortcut = '⌘K', onOpen, end, class: className, ...props }:
    SearchProps,
): VNode {
  // The component owns activation, including when callers spread native handlers. Without `onOpen`
  // it attaches none, so a page that renders on the server can contain it.
  if ('onclick' in props) delete props.onclick;
  if ('onClick' in props) delete props.onClick;
  const trigger = (
    <button
      {...props}
      type='button'
      class={end ? 'ns-search' : cn('ns-search', className)}
      data-part='root'
      data-scope='search'
      onClick={onOpen && (() => onOpen())}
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
  if (!end) return trigger;
  return (
    <div class={cn('ns-search-frame', className)} data-part='frame' data-scope='search'>
      {trigger}
      <div class='ns-search-frame__end' data-part='end' data-scope='search'>{end}</div>
    </div>
  );
}
