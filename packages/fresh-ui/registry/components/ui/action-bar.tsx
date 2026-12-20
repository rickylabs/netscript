/**
 * @component ActionBar
 * @layer 2
 * @depends theme-seed cn icon-button
 * @description Bar with the actions of a page or a selection. It floats at the bottom edge or stays
 * in the page.
 */
import type { HTMLAttributes, VNode } from 'preact';
import { Icon } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';
import { IconButton } from './icon-button.tsx';

/** Actions, selection count and the one main action of a bar. */
export interface ActionBarProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children' | 'role'> {
  /** Names the group for screen readers. */
  label: string;
  /** Buttons and links in reading order. */
  children: Renderable;
  /**
   * Floating stays at the lower edge of the window while its section scrolls by, and rests after
   * the last content. Inline stays in place.
   */
  variant?: 'floating' | 'inline';
  /** Size of the selection, such as `3 selected`. Changes are announced. */
  count?: Renderable;
  /** The one action that matters most, beside the bar. */
  main?: Renderable;
  /** Adds a button that closes the bar or clears the selection. */
  onClose?: () => void;
  /** Accessible name of the close button. */
  closeLabel?: string;
  class?: string;
}

/**
 * Renders a named group of actions. Place a floating bar after the content it belongs to: it takes
 * its own space there, so the end of the page is never covered.
 */
export function ActionBar({
  label,
  children,
  variant = 'floating',
  count,
  main,
  onClose,
  closeLabel = 'Close',
  class: className,
  ...props
}: ActionBarProps): VNode {
  const hasCount = Boolean(count) || count === 0;
  return (
    <div
      {...props}
      class={cn('ns-action-bar', className)}
      role='group'
      aria-label={label}
      data-scope='action-bar'
      data-part='root'
      data-variant={variant}
    >
      <div class='ns-action-bar__bar' data-scope='action-bar' data-part='bar'>
        {hasCount && <span data-scope='action-bar' data-part='count' role='status'>{count}</span>}
        {hasCount && <span data-scope='action-bar' data-part='separator' aria-hidden='true' />}
        <div data-scope='action-bar' data-part='actions'>{children}</div>
        {onClose && (
          <span data-scope='action-bar' data-part='close'>
            <IconButton
              variant='ghost'
              label={closeLabel}
              icon={<Icon name='x' />}
              onClick={onClose}
            />
          </span>
        )}
      </div>
      {main ? <div data-scope='action-bar' data-part='main'>{main}</div> : null}
    </div>
  );
}
