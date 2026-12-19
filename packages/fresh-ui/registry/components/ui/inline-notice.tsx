/**
 * @component InlineNotice
 * @layer 2
 * @depends theme-seed
 * @description Compact contextual notice for inline guidance inside forms, panels, and cards.
 */

import type { HTMLAttributes, VNode } from 'preact';
import { Icon, type IconName } from '@netscript/fresh-ui/primitives';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

/**
 * Visual variants for the inline notice block.
 */
export type InlineNoticeVariant = 'neutral' | 'info' | 'success' | 'warning' | 'destructive';

type InlineNoticeProps = Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> & {
  children?: Renderable;
  class?: string;
  icon?: Renderable;
  title?: Renderable;
  /** Buttons or links below the text. */
  actions?: Renderable;
  /** Shows a close button. The owner removes the notice. */
  onClose?: () => void;
  closeLabel?: string;
  variant?: InlineNoticeVariant;
};

const DEFAULT_ICONS: Record<InlineNoticeVariant, IconName> = {
  neutral: 'info',
  info: 'info',
  success: 'circle-check',
  warning: 'alert-triangle',
  destructive: 'circle-alert',
};

/**
 * Renders compact contextual guidance within cards, forms, and panels.
 */
export function InlineNotice(
  {
    children,
    class: className,
    icon,
    role = 'status',
    title,
    actions,
    onClose,
    closeLabel = 'Dismiss',
    variant = 'info',
    ...props
  }: InlineNoticeProps,
): VNode {
  return (
    <div
      {...props}
      role={role}
      class={cn('ns-inline-notice', className)}
      data-variant={variant}
      data-part='root'
      data-scope='inline-notice'
    >
      {icon !== false && (
        <span
          aria-hidden='true'
          class='ns-inline-notice__icon'
          data-part='icon'
          data-scope='inline-notice'
        >
          {icon || <Icon name={DEFAULT_ICONS[variant]} />}
        </span>
      )}
      <div class='ns-inline-notice__body' data-part='body' data-scope='inline-notice'>
        {title
          ? (
            <div class='ns-inline-notice__title' data-part='title' data-scope='inline-notice'>
              {title}
            </div>
          )
          : null}
        {children
          ? (
            <div
              class='ns-inline-notice__description'
              data-part='description'
              data-scope='inline-notice'
            >
              {children}
            </div>
          )
          : null}
        {actions
          ? (
            <div class='ns-inline-notice__actions' data-part='actions' data-scope='inline-notice'>
              {actions}
            </div>
          )
          : null}
      </div>
      {onClose && (
        <button
          type='button'
          aria-label={closeLabel}
          class='ns-inline-notice__close'
          data-part='close'
          data-scope='inline-notice'
          onClick={() => onClose()}
        >
          <Icon name='x' />
        </button>
      )}
    </div>
  );
}
