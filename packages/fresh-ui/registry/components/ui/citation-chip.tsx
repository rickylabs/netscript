/**
 * @component CitationChip
 * @layer 2
 * @depends theme-seed
 * @description Inline per-claim source marker [n] that pairs with a sources list —
 * the grounded-agent citation UX.
 */

import type { ButtonHTMLAttributes, VNode } from 'preact';
import { cn } from '../../lib/cn.ts';

interface CitationChipProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'onClick' | 'type' | 'role'> {
  /** 1-based citation number rendered in the chip. */
  index: number;
  /** Source label, surfaced as the hover title + accessible name. */
  source?: string;
  /** Active when its matching source row is selected. */
  active?: boolean;
  /** Invoked with the citation index on activation. */
  onClick?: (index: number) => void;
  class?: string;
}

/**
 * Renders a clickable superscript citation chip.
 */
export function CitationChip(
  { index, source, active, onClick, class: className, ...props }: CitationChipProps,
): VNode {
  // The component owns activation, including when callers spread native handlers.
  if ('onclick' in props) delete props.onclick;
  if ('onClick' in props) delete props.onClick;
  return (
    <button
      {...props}
      type='button'
      title={source}
      aria-pressed={active ? 'true' : 'false'}
      aria-label={source ? `Source ${index}: ${source}` : `Source ${index}`}
      class={cn('ns-citation', className)}
      data-state={active ? 'active' : 'rest'}
      data-part='root'
      data-scope='citation-chip'
      onClick={() => onClick?.(index)}
    >
      <span data-part='index' data-scope='citation-chip' style={{ display: 'contents' }}>
        {index}
      </span>
    </button>
  );
}
