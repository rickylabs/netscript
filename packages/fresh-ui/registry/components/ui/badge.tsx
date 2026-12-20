/**
 * @component Badge
 * @layer 2
 * @depends theme-seed
 * @description Short status, tag or count.
 */

import type { HTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

/**
 * Visual variants for badge labels.
 */
export type BadgeVariant =
  | 'primary'
  | 'secondary'
  | 'info'
  | 'success'
  | 'warning'
  | 'destructive'
  | 'muted';

/**
 * Strength of a badge: a tinted fill, a solid fill or an outline only.
 */
export type BadgeEmphasis = 'subtle' | 'strong' | 'outline';

interface BadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'class' | 'children'> {
  children: Renderable;
  class?: string;
  variant?: BadgeVariant;
  emphasis?: BadgeEmphasis;
  /** Show the status dot in themes that draw one. Turn it off for a plain count. */
  dot?: boolean;
  /** Let a style replace the decorative icon with a dot when dot is enabled. */
  preferDot?: boolean;
  /** Decorative icon before the label. It takes the place of the status dot. */
  iconStart?: Renderable;
}

/**
 * Renders a compact semantic label for status, tags, and counters.
 */
export function Badge(
  {
    children,
    class: className,
    variant = 'secondary',
    emphasis = 'subtle',
    dot = true,
    preferDot = false,
    iconStart,
    ...props
  }: BadgeProps,
): VNode {
  return (
    <span
      {...props}
      class={cn('ns-badge', className)}
      data-variant={variant}
      data-part='root'
      data-scope='badge'
      data-emphasis={emphasis}
      data-prefer-dot={dot && preferDot ? 'true' : undefined}
    >
      {iconStart
        ? (
          <span class='ns-badge__icon' data-part='icon' data-scope='badge' aria-hidden='true'>
            {iconStart}
          </span>
        )
        : null}
      {dot
        ? <span class='ns-badge__dot' data-part='dot' data-scope='badge' aria-hidden='true' />
        : null}
      <span data-part='label' data-scope='badge'>{children}</span>
    </span>
  );
}
