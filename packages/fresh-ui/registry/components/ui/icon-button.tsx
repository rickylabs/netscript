/**
 * @component IconButton
 * @layer 2
 * @depends theme-seed, button
 * @description Button that shows an icon only. Its label is read by screen readers.
 */

import type { AnchorHTMLAttributes, ButtonHTMLAttributes, VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Button, type ButtonVariant } from './button.tsx';
import type { Renderable } from '../../lib/public-types.ts';

interface SharedIconButtonProps {
  class?: string;
  disabled?: boolean;
  icon: Renderable;
  label: string;
  loading?: boolean;
  variant?: ButtonVariant;
  /** Height and width, as the heights of the other controls. With touch, each size reacts on 44 px. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Shows a check after the action has finished. Pass `false` before, so that screen readers hear it. */
  done?: boolean;
  /** What a screen reader says once the action has finished, such as `Copied`. */
  doneLabel?: string;
}

type IconButtonElementType = 'button' | 'submit' | 'reset';

type IconButtonAsButtonProps =
  & SharedIconButtonProps
  & Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'children' | 'class' | 'type'
  >
  & {
    type?: IconButtonElementType;
    href?: never;
    clientNav?: never;
  };

type IconButtonAsLinkProps =
  & SharedIconButtonProps
  & Omit<
    AnchorHTMLAttributes<HTMLAnchorElement>,
    'children' | 'class' | 'href' | 'role' | 'type'
  >
  & {
    type: 'link';
    href: string;
    clientNav?: boolean;
  };

type IconButtonProps = IconButtonAsButtonProps | IconButtonAsLinkProps;

/**
 * Renders an icon-only action control with an accessible label.
 * @example
 * ```tsx
 * const [copied, showCopied] = useDone();
 *
 * <IconButton
 *   size='sm'
 *   variant='ghost'
 *   label='Copy'
 *   icon={<Icon name='copy' />}
 *   done={copied}
 *   doneLabel='Copied'
 *   onClick={() => navigator.clipboard.writeText(text).then(showCopied)}
 * />
 * ```
 */
export function IconButton(
  { icon, label, size = 'md', done, doneLabel = 'Done', ...props }: IconButtonProps,
): VNode {
  const finished = done && !props.loading;
  const button = (
    <Button
      {...props}
      size={size}
      data-scope='icon-button'
      data-icon='true'
      data-done={finished ? 'true' : undefined}
      icon={
        <span data-part='glyph' data-scope='icon-button' style={{ display: 'contents' }}>
          {finished ? <Icon name='check' /> : icon}
        </span>
      }
      aria-label={label}
      title={finished ? doneLabel : props.title ?? label}
    >
      <span class='sr-only'>{label}</span>
    </Button>
  );
  if (done === undefined) return button;
  return (
    <>
      {button}
      <span class='sr-only' role='status' data-scope='icon-button' data-part='status'>
        {finished ? doneLabel : ''}
      </span>
    </>
  );
}

/**
 * The state of a finished action, for `done`. Call the function when the action has finished; the
 * state ends by itself.
 */
export function useDone(duration = 2000): [done: boolean, showDone: () => void] {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [done, () => {
    clearTimeout(timer.current);
    setDone(true);
    timer.current = setTimeout(() => setDone(false), duration);
  }];
}
