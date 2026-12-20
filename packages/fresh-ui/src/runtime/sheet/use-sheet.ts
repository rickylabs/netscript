import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  TargetedEvent,
  TargetedMouseEvent,
} from 'preact';
import { useSignal } from '@preact/signals';
import { useCallback, useId } from 'preact/hooks';
import { composeEventHandlers } from '../_internal/compose-event-handlers.ts';
import { composeRefs } from '../_internal/compose-refs.ts';
import {
  getNativeDialogOpenAttribute,
  isNativeDialogClosed,
  useNativeDialogSync,
} from '../_internal/native-dialog.ts';
import type {
  SheetCloseElementProps,
  SheetContentElementProps,
  SheetDescriptionElementProps,
  SheetOpenChangeReason,
  SheetTitleElementProps,
  SheetTriggerElementProps,
  UseSheetOptions,
  UseSheetReturn,
} from './sheet.types.ts';

export function getSheetDataState(open: boolean): 'open' | 'closed' {
  return open ? 'open' : 'closed';
}

/**
 * Headless Sheet hook — manages open/close state and accessibility for a
 * side-docked panel.  Extends the Dialog pattern with a `side` attribute
 * so CSS can position content as a right panel (desktop) or bottom sheet
 * (mobile).
 */
export function useSheet({
  side = 'right',
  closeOnEscape = true,
  closeOnInteractOutside = true,
  defaultOpen = false,
  id,
  modal = true,
  onOpenChange,
  open: controlledOpen,
}: UseSheetOptions = {}): UseSheetReturn {
  const generatedId = useId();
  const uncontrolledOpen = useSignal(defaultOpen);
  const open = controlledOpen === undefined ? uncontrolledOpen.value : controlledOpen;
  const contentId = id ?? `ns-sheet-${generatedId}`;
  const titleId = `${contentId}-title`;
  const descriptionId = `${contentId}-description`;
  const dataState = getSheetDataState(open);

  const setOpen = useCallback(
    (nextOpen: boolean, reason: SheetOpenChangeReason = 'programmatic') => {
      if (controlledOpen === undefined) {
        uncontrolledOpen.value = nextOpen;
      }

      onOpenChange?.(nextOpen, { reason });
    },
    [controlledOpen, onOpenChange, uncontrolledOpen],
  );

  const attachContent = useNativeDialogSync(open, modal);

  const getTriggerProps = useCallback(
    (props: ButtonHTMLAttributes<HTMLButtonElement> = {}): SheetTriggerElementProps => ({
      ...props,
      'aria-controls': contentId,
      'aria-expanded': open,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'trigger',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'sheet',
      'data-state': dataState,
      onClick: composeEventHandlers(props.onClick, () => setOpen(true, 'trigger')),
      type: props.type ?? 'button',
    }),
    [contentId, dataState, open, setOpen],
  );

  const getContentProps = useCallback(
    (props: SheetContentElementProps = {}): SheetContentElementProps => ({
      ...props,
      'aria-describedby': props['aria-describedby'] ?? descriptionId,
      'aria-labelledby': props['aria-labelledby'] ?? titleId,
      'aria-modal': modal ? 'true' : undefined,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'content',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'sheet',
      'data-side': side,
      'data-state': dataState,
      id: props.id ?? contentId,
      onCancel: composeEventHandlers(
        props.onCancel,
        (event: TargetedEvent<HTMLDialogElement, Event>) => {
          // A non-cancelable request is the platform's escape hatch; its close event owns the report.
          if (!event.cancelable) return;
          event.preventDefault();
          if (closeOnEscape) setOpen(false, 'escape-key');
        },
      ),
      onClick: composeEventHandlers(
        props.onClick,
        (event: TargetedMouseEvent<HTMLDialogElement>) => {
          if (!closeOnInteractOutside) {
            return;
          }

          if (event.target === event.currentTarget) {
            setOpen(false, 'interact-outside');
          }
        },
      ),
      onClose: composeEventHandlers(
        props.onClose,
        (event: TargetedEvent<HTMLDialogElement, Event>) => {
          if (isNativeDialogClosed(event.currentTarget)) {
            setOpen(false, 'native-close');
          }
        },
      ),
      open: getNativeDialogOpenAttribute(open, modal),
      ref: composeRefs(props.ref, attachContent),
      role: props.role ?? 'dialog',
    }),
    [
      closeOnEscape,
      closeOnInteractOutside,
      contentId,
      dataState,
      descriptionId,
      modal,
      open,
      setOpen,
      side,
      titleId,
    ],
  );

  const getTitleProps = useCallback(
    (props: Omit<HTMLAttributes<HTMLHeadingElement>, 'role'> = {}): SheetTitleElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'title',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'sheet',
      id: props.id ?? titleId,
    }),
    [titleId],
  );

  const getDescriptionProps = useCallback(
    (props: HTMLAttributes<HTMLParagraphElement> = {}): SheetDescriptionElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'description',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'sheet',
      id: props.id ?? descriptionId,
    }),
    [descriptionId],
  );

  const getCloseProps = useCallback(
    (props: ButtonHTMLAttributes<HTMLButtonElement> = {}): SheetCloseElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'close',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'sheet',
      onClick: composeEventHandlers(props.onClick, () => setOpen(false, 'close-button')),
      type: props.type ?? 'button',
    }),
    [setOpen],
  );

  return {
    getCloseProps,
    getContentProps,
    getDescriptionProps,
    getTitleProps,
    getTriggerProps,
    ids: {
      content: contentId,
      description: descriptionId,
      title: titleId,
    },
    modal,
    open,
    setOpen,
    side,
  };
}
