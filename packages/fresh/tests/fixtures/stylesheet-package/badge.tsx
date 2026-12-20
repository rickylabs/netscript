import './styles/badge.sheet.ts';
import type { VNode } from 'preact';

/** A component for a page. */
export function Badge({ id, children }: { id: string; children: string }): VNode {
  return <strong id={id} class='fixture-badge'>{children}</strong>;
}
