import type { ComponentChildren, VNode } from 'preact';
import type { FreshUiChildren } from '../_internal/public-props.ts';
import type { SheetSide } from '../sheet/sheet.types.ts';

/** Server-rendered disclosure. Use enhanceStaticUi on the containing page to open it modally. */
export interface DisclosureProps {
  /** Accessible name and visible summary. */
  label: string;
  /** Visible close button label after enhancement. */
  closeLabel?: string;
  /** Rendered once, including before any script runs. */
  children: FreshUiChildren;
}

/** Native inline disclosure until the page opts into modal behavior. */
export function DialogDisclosure(
  { label, closeLabel = 'Close', children }: DisclosureProps,
): VNode {
  return (
    <details data-ns-disclosure='dialog' data-close-label={closeLabel}>
      <summary>{label}</summary>
      <div>{children as ComponentChildren}</div>
    </details>
  );
}

/** Native inline disclosure with the sheet surface and side after enhancement. */
export function SheetDisclosure(
  { label, closeLabel = 'Close', side = 'right', children }: DisclosureProps & { side?: SheetSide },
): VNode {
  return (
    <details data-ns-disclosure='sheet' data-side={side} data-close-label={closeLabel}>
      <summary>{label}</summary>
      <div class='ns-sheet__body'>{children as ComponentChildren}</div>
    </details>
  );
}
