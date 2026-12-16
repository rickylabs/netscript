import type { ButtonHTMLAttributes, DialogHTMLAttributes, HTMLAttributes } from 'preact';
import type { MachineDataAttributes } from '../_internal/dom-types.ts';
import type { FreshUiChildren } from '../_internal/public-props.ts';

export type DialogTriggerElementProps =
  & ButtonHTMLAttributes<HTMLButtonElement>
  & MachineDataAttributes;
export type DialogContentElementProps =
  & Omit<DialogHTMLAttributes<HTMLDialogElement>, 'role' | 'open'>
  & MachineDataAttributes
  & {
    readonly role?: 'dialog' | 'alertdialog';
    open?: boolean;
  };
export type DialogTitleElementProps =
  & Omit<HTMLAttributes<HTMLHeadingElement>, 'role'>
  & MachineDataAttributes;
export type DialogDescriptionElementProps =
  & HTMLAttributes<HTMLParagraphElement>
  & MachineDataAttributes;
export type DialogCloseElementProps =
  & ButtonHTMLAttributes<HTMLButtonElement>
  & MachineDataAttributes;

export type DialogOpenChangeReason =
  | 'trigger'
  | 'close-button'
  | 'escape-key'
  | 'interact-outside'
  | 'native-close'
  | 'programmatic';

export interface DialogOpenChangeDetails {
  reason: DialogOpenChangeReason;
}

export interface UseDialogOptions {
  closeOnEscape?: boolean;
  closeOnInteractOutside?: boolean;
  defaultOpen?: boolean;
  id?: string;
  modal?: boolean;
  onOpenChange?: (
    open: boolean,
    details: {
      reason:
        | 'trigger'
        | 'close-button'
        | 'escape-key'
        | 'interact-outside'
        | 'native-close'
        | 'programmatic';
    },
  ) => void;
  open?: boolean;
}

export interface UseDialogReturn {
  getCloseProps: (props?: ButtonHTMLAttributes<HTMLButtonElement>) => DialogCloseElementProps;
  getContentProps: (props?: DialogContentElementProps) => DialogContentElementProps;
  getDescriptionProps: (
    props?: HTMLAttributes<HTMLParagraphElement>,
  ) => DialogDescriptionElementProps;
  getTitleProps: (
    props?: Omit<HTMLAttributes<HTMLHeadingElement>, 'role'>,
  ) => DialogTitleElementProps;
  getTriggerProps: (
    props?: ButtonHTMLAttributes<HTMLButtonElement>,
  ) => DialogTriggerElementProps;
  ids: {
    content: string;
    description: string;
    title: string;
  };
  modal: boolean;
  open: boolean;
  setOpen: (open: boolean, reason?: DialogOpenChangeReason) => void;
}

/** Props for the compound dialog root component. */
export type DialogRootProps = UseDialogOptions & {
  children: FreshUiChildren;
};

/** Props for the dialog trigger component. */
export type DialogTriggerProps = DialogTriggerElementProps & {
  children: FreshUiChildren;
  type?: 'button' | 'submit' | 'reset';
};

/** Props for the dialog content component. */
export type DialogContentProps = DialogContentElementProps & {
  children: FreshUiChildren;
};

/** Props for the dialog title component. */
export type DialogTitleProps = DialogTitleElementProps & {
  children: FreshUiChildren;
};

/** Props for the dialog description component. */
export type DialogDescriptionProps = DialogDescriptionElementProps & {
  children: FreshUiChildren;
};

/** Props for the dialog close component. */
export type DialogCloseProps = DialogCloseElementProps & {
  children: FreshUiChildren;
  type?: 'button' | 'submit' | 'reset';
};
