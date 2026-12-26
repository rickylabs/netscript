import type { ButtonHTMLAttributes, HTMLAttributes } from 'preact';
import { useSignal } from '@preact/signals';
import { useCallback, useEffect, useId, useRef } from 'preact/hooks';
import { composeEventHandlers } from '../_internal/compose-event-handlers.ts';
import { composeRefs } from '../_internal/compose-refs.ts';
import {
  getPlatformAnchorName,
  getPositionArea,
  isPopoverOpen,
  mergePlatformStyle,
  useSyncedPopover,
} from '../_internal/platform-popover.ts';
import { useDismissableLayer } from '../_internal/use-dismissable-layer.ts';
import type {
  PopoverAnchorElementProps,
  PopoverArrowElementProps,
  PopoverArrowTipElementProps,
  PopoverCloseElementProps,
  PopoverContentElementProps,
  PopoverDescriptionElementProps,
  PopoverOpenChangeReason,
  PopoverPositionerElementProps,
  PopoverTitleElementProps,
  PopoverTriggerElementProps,
  UsePopoverOptions,
  UsePopoverReturn,
} from './popover.types.ts';

export function getPopoverDataState(open: boolean): 'open' | 'closed' {
  return open ? 'open' : 'closed';
}

/** Restore focus after explicit Escape/close dismissal; outside interaction keeps its target. */
export function restorePopoverTriggerFocus(trigger: Pick<HTMLElement, 'focus'> | null): void {
  trigger?.focus();
}

export function usePopover({
  focusOnOpen = true,
  closeOnEscape = true,
  closeOnInteractOutside = true,
  defaultOpen = false,
  id,
  modal = false,
  onOpenChange,
  open: controlledOpen,
  placement = 'bottom',
}: UsePopoverOptions = {}): UsePopoverReturn {
  const generatedId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const uncontrolledOpen = useSignal(defaultOpen);
  const open = controlledOpen === undefined ? uncontrolledOpen.value : controlledOpen;
  const contentId = id ?? `ns-popover-${generatedId}`;
  const anchorName = getPlatformAnchorName('popover', contentId);
  const titleId = `${contentId}-title`;
  const descriptionId = `${contentId}-description`;
  const dataState = getPopoverDataState(open);

  const setOpen = useCallback(
    (nextOpen: boolean, reason: PopoverOpenChangeReason = 'programmatic') => {
      if (controlledOpen === undefined) {
        uncontrolledOpen.value = nextOpen;
      }

      if (open && !nextOpen && (reason === 'escape-key' || reason === 'close-button')) {
        queueMicrotask(() => restorePopoverTriggerFocus(triggerRef.current));
      }

      onOpenChange?.(nextOpen, { reason });
    },
    [controlledOpen, onOpenChange, open, uncontrolledOpen],
  );

  const getElements = useCallback(() => [triggerRef.current, contentRef.current], []);

  useDismissableLayer({
    closeOnEscape,
    closeOnInteractOutside,
    enabled: open,
    getElements,
    onDismiss: (reason) => setOpen(false, reason),
  });
  useSyncedPopover(contentRef, open);

  useEffect(() => {
    if (!open || !focusOnOpen) {
      return;
    }

    if (contentRef.current?.getAttribute('role') !== 'menu') contentRef.current?.focus();
  }, [open, focusOnOpen]);

  const getTriggerProps = useCallback(
    (props: ButtonHTMLAttributes<HTMLButtonElement> = {}): PopoverTriggerElementProps =>
      ({
        ...props,
        'aria-controls': contentId,
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        'data-expanded': open ? 'true' : 'false',
        'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
          ? props['data-part']
          : 'trigger',
        'data-placement': placement,
        'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
          ? props['data-scope']
          : 'popover',
        'data-state': dataState,
        popovertarget: contentId,
        popovertargetaction: 'toggle',
        onClick: composeEventHandlers(props.onClick, (event) => {
          // Hydrated state drives showPopover; do not also run the native toggle default.
          // Submit/reset buttons retain their explicitly requested form behavior.
          if (event.currentTarget.type === 'button') event.preventDefault();
          setOpen(!open, 'trigger');
        }),
        ref: composeRefs(props.ref, triggerRef),
        style: mergePlatformStyle(props.style, {
          '--ns-floating-anchor-name': anchorName,
          'anchor-name': 'var(--ns-floating-anchor-name)',
        }),
        type: props.type ?? 'button',
      }) as PopoverTriggerElementProps,
    [anchorName, contentId, dataState, open, placement, setOpen],
  );

  const getAnchorProps = useCallback(
    (props: HTMLAttributes<HTMLDivElement> = {}): PopoverAnchorElementProps =>
      ({
        ...props,
        'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
          ? props['data-part']
          : 'anchor',
        'data-placement': placement,
        'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
          ? props['data-scope']
          : 'popover',
        'data-state': dataState,
        style: mergePlatformStyle(props.style, {
          '--ns-floating-anchor-name': anchorName,
          'anchor-name': 'var(--ns-floating-anchor-name)',
        }),
      }) as PopoverAnchorElementProps,
    [anchorName, dataState, placement],
  );

  const getPositionerProps = useCallback(
    (props: HTMLAttributes<HTMLDivElement> = {}): PopoverPositionerElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'positioner',
      'data-placement': placement,
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'popover',
      'data-state': dataState,
      style: mergePlatformStyle(props.style, {
        '--ns-floating-anchor-name': anchorName,
        '--ns-floating-position-area': getPositionArea(placement),
      }),
    }),
    [anchorName, dataState, placement],
  );

  const getContentProps = useCallback(
    (props: HTMLAttributes<HTMLDivElement> = {}): PopoverContentElementProps =>
      ({
        ...props,
        'aria-describedby': props['aria-describedby'] ?? descriptionId,
        'aria-labelledby': props['aria-labelledby'] ?? titleId,
        'aria-modal': modal ? 'true' : undefined,
        'data-expanded': open ? 'true' : 'false',
        'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
          ? props['data-part']
          : 'content',
        'data-placement': placement,
        'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
          ? props['data-scope']
          : 'popover',
        'data-state': dataState,
        id: props.id ?? contentId,
        onToggle: composeEventHandlers(props.onToggle, () => {
          // The event comes late, also after the popover has left the page.
          if (!contentRef.current) return;
          const nextOpen = isPopoverOpen(contentRef.current);
          if (nextOpen !== open) {
            setOpen(nextOpen, 'programmatic');
          }
        }),
        popover: 'auto',
        ref: composeRefs(props.ref, contentRef),
        role: props.role ?? 'dialog',
        style: mergePlatformStyle(props.style, {
          '--ns-floating-anchor-name': anchorName,
          '--ns-floating-position-area': getPositionArea(placement),
          'position-anchor': 'var(--ns-floating-anchor-name)',
          'position-area': 'var(--ns-floating-position-area)',
        }),
        tabIndex: props.tabIndex ?? -1,
      }) as PopoverContentElementProps,
    [anchorName, contentId, dataState, descriptionId, modal, open, placement, setOpen, titleId],
  );

  const getTitleProps = useCallback(
    (props: Omit<HTMLAttributes<HTMLHeadingElement>, 'role'> = {}): PopoverTitleElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'title',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'popover',
      id: props.id ?? titleId,
    }),
    [titleId],
  );

  const getDescriptionProps = useCallback(
    (props: HTMLAttributes<HTMLParagraphElement> = {}): PopoverDescriptionElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'description',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'popover',
      id: props.id ?? descriptionId,
    }),
    [descriptionId],
  );

  const getCloseProps = useCallback(
    (props: ButtonHTMLAttributes<HTMLButtonElement> = {}): PopoverCloseElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'close',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'popover',
      onClick: composeEventHandlers(props.onClick, () => setOpen(false, 'close-button')),
      type: props.type ?? 'button',
    }),
    [setOpen],
  );

  const getArrowProps = useCallback(
    (props: HTMLAttributes<HTMLDivElement> = {}): PopoverArrowElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'arrow',
      'data-placement': placement,
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'popover',
      'data-state': dataState,
    }),
    [dataState, placement],
  );

  const getArrowTipProps = useCallback(
    (props: HTMLAttributes<HTMLDivElement> = {}): PopoverArrowTipElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'arrow-tip',
      'data-placement': placement,
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'popover',
      'data-state': dataState,
    }),
    [dataState, placement],
  );

  return {
    getAnchorProps,
    getArrowProps,
    getArrowTipProps,
    getCloseProps,
    getContentProps,
    getDescriptionProps,
    getPositionerProps,
    getTitleProps,
    getTriggerProps,
    ids: {
      content: contentId,
      description: descriptionId,
      title: titleId,
    },
    modal,
    open,
    placement,
    setOpen,
  };
}
