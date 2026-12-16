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
  DialogCloseElementProps,
  DialogContentElementProps,
  DialogDescriptionElementProps,
  DialogOpenChangeReason,
  DialogTitleElementProps,
  DialogTriggerElementProps,
  UseDialogOptions,
  UseDialogReturn,
} from './dialog.types.ts';

export function getDialogDataState(open: boolean): 'open' | 'closed' {
  return open ? 'open' : 'closed';
}

export function useDialog({
  closeOnEscape = true,
  closeOnInteractOutside = true,
  defaultOpen = false,
  id,
  modal = true,
  onOpenChange,
  open: controlledOpen,
}: UseDialogOptions = {}): UseDialogReturn {
  const generatedId = useId();
  const uncontrolledOpen = useSignal(defaultOpen);
  const open = controlledOpen === undefined ? uncontrolledOpen.value : controlledOpen;
  const contentId = id ?? `ns-dialog-${generatedId}`;
  const titleId = `${contentId}-title`;
  const descriptionId = `${contentId}-description`;
  const dataState = getDialogDataState(open);

  const setOpen = useCallback(
    (nextOpen: boolean, reason: DialogOpenChangeReason = 'programmatic') => {
      if (controlledOpen === undefined) {
        uncontrolledOpen.value = nextOpen;
      }

      onOpenChange?.(nextOpen, { reason });
    },
    [controlledOpen, onOpenChange, uncontrolledOpen],
  );

  const attachContent = useNativeDialogSync(open, modal);

  const getTriggerProps = useCallback(
    (props: ButtonHTMLAttributes<HTMLButtonElement> = {}): DialogTriggerElementProps => ({
      ...props,
      'aria-controls': contentId,
      'aria-expanded': open,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'trigger',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'dialog',
      'data-state': dataState,
      onClick: composeEventHandlers(props.onClick, () => setOpen(true, 'trigger')),
      type: props.type ?? 'button',
    }),
    [contentId, dataState, open, setOpen],
  );

  const getContentProps = useCallback(
    (props: DialogContentElementProps = {}): DialogContentElementProps => ({
      ...props,
      'aria-describedby': props['aria-describedby'] ?? descriptionId,
      'aria-labelledby': props['aria-labelledby'] ?? titleId,
      'aria-modal': modal ? 'true' : undefined,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'content',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'dialog',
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
      titleId,
    ],
  );

  const getTitleProps = useCallback(
    (props: Omit<HTMLAttributes<HTMLHeadingElement>, 'role'> = {}): DialogTitleElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'title',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'dialog',
      id: props.id ?? titleId,
    }),
    [titleId],
  );

  const getDescriptionProps = useCallback(
    (props: HTMLAttributes<HTMLParagraphElement> = {}): DialogDescriptionElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'description',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'dialog',
      id: props.id ?? descriptionId,
    }),
    [descriptionId],
  );

  const getCloseProps = useCallback(
    (props: ButtonHTMLAttributes<HTMLButtonElement> = {}): DialogCloseElementProps => ({
      ...props,
      'data-part': 'data-part' in props && typeof props['data-part'] === 'string'
        ? props['data-part']
        : 'close',
      'data-scope': 'data-scope' in props && typeof props['data-scope'] === 'string'
        ? props['data-scope']
        : 'dialog',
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
  };
}
