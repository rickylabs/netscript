import type { CSSProperties } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

type PlatformPopoverElement = HTMLElement & {
  hidePopover?: () => void;
  showPopover?: () => void;
};

export function getPlatformAnchorName(scope: string, id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '-');
  return `--ns-${scope}-${safeId}-anchor`;
}

/**
 * The CSS `position-area` of a placement. An aligned surface shares one edge with its trigger and
 * reaches over the rest of the side, so `bottom-start` is `bottom span-x-end`.
 */
export function getPositionArea(placement: string): string {
  const [side, align] = placement.split('-');

  if (!align || align === 'center') {
    return side;
  }

  // Up and down stay the same in every direction of the text, start and end do not.
  const [start, end] = side === 'left' || side === 'right'
    ? ['span-bottom', 'span-top']
    : ['span-x-end', 'span-x-start'];
  return `${side} ${align === 'start' ? start : end}`;
}

export function mergePlatformStyle(
  style: unknown,
  declarations: CSSProperties,
): string | CSSProperties {
  if (typeof style === 'string') {
    const appended = Object.entries(declarations).map(([name, value]) => `${name}: ${value}`).join(
      '; ',
    );
    return `${style}; ${appended}`;
  }

  return {
    ...(isCssProperties(style) ? style : {}),
    ...declarations,
  };
}

function isCssProperties(value: unknown): value is CSSProperties {
  return value !== null && typeof value === 'object';
}

export function isPopoverOpen(element: HTMLElement | null): boolean {
  try {
    return element?.matches(':popover-open') ?? false;
  } catch {
    return false;
  }
}

export function useSyncedPopover(
  ref: { current: HTMLElement | null },
  open: boolean,
): void {
  useLayoutEffect(() => {
    const element = ref.current as PlatformPopoverElement | null;
    // Without the attribute the element stays in the flow of the page, and only its state changes.
    if (!element?.showPopover || !element.hidePopover || !element.hasAttribute('popover')) {
      return;
    }

    const isOpen = isPopoverOpen(element);

    try {
      if (open && !isOpen) {
        element.showPopover();
      } else if (!open && isOpen) {
        element.hidePopover();
      }
    } catch {
      // The platform throws when a popover is mid-toggle or detached. State remains the source of truth.
    }
  }, [open, ref]);
}
