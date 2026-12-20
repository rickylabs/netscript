/**
 * @component Facts
 * @layer 2
 * @depends theme-seed, cn
 * @description Labels with their values in rows, for the details of a record or the totals of an
 * order.
 */
import type { HTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';
import type { Renderable } from '../../lib/public-types.ts';

/** The list and the place of its values. */
export interface FactsProps
  extends Omit<HTMLAttributes<HTMLDListElement>, 'class' | 'children' | 'role'> {
  /** `Facts.Row` elements. */
  children: Renderable;
  /** `end` puts the values at the end of the row. `start` gives them a column of their own. */
  align?: 'end' | 'start';
  /** Draws a line between the rows. */
  divided?: boolean;
  class?: string;
}

/** One label with its value. */
export interface FactsRowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'class' | 'children'> {
  label: Renderable;
  children: Renderable;
  /** Stresses the row that sums up the others, such as the total. */
  strong?: boolean;
  class?: string;
}

type FactsComponent = ((props: FactsProps) => VNode) & {
  Row: (props: FactsRowProps) => VNode;
};

function FactsRoot(
  { children, align = 'end', divided = true, class: className, ...props }: FactsProps,
): VNode {
  return (
    <dl
      {...props}
      class={cn('ns-facts', className)}
      data-scope='facts'
      data-part='root'
      data-align={align}
      data-divided={divided ? 'true' : 'false'}
    >
      {children}
    </dl>
  );
}

function FactsRow(
  { label, children, strong = false, class: className, ...props }: FactsRowProps,
): VNode {
  return (
    <div
      {...props}
      class={cn('ns-facts__row', className)}
      data-scope='facts'
      data-part='row'
      data-strong={strong ? 'true' : undefined}
    >
      <dt data-scope='facts' data-part='label'>{label}</dt>
      <dd data-scope='facts' data-part='value'>{children}</dd>
    </div>
  );
}

/**
 * Render a description list.
 * @example
 * ```tsx
 * <Facts>
 *   <Facts.Row label='Shipping'>Free</Facts.Row>
 *   <Facts.Row label='Total' strong>$39.00</Facts.Row>
 * </Facts>
 * ```
 */
export const Facts: FactsComponent = Object.assign(FactsRoot, { Row: FactsRow });
