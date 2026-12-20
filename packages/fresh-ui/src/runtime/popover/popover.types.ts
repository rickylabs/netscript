import type { ButtonHTMLAttributes, HTMLAttributes } from 'preact';
import type { MachineDataAttributes } from '../_internal/dom-types.ts';
import type { FreshUiChildren } from '../_internal/public-props.ts';

export type PopoverTriggerElementProps =
  & ButtonHTMLAttributes<HTMLButtonElement>
  & MachineDataAttributes;
export type PopoverAnchorElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;
export type PopoverPositionerElementProps =
  & HTMLAttributes<HTMLDivElement>
  & MachineDataAttributes;
export type PopoverContentElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;
export type PopoverTitleElementProps =
  & Omit<HTMLAttributes<HTMLHeadingElement>, 'role'>
  & MachineDataAttributes;
export type PopoverDescriptionElementProps =
  & HTMLAttributes<HTMLParagraphElement>
  & MachineDataAttributes;
export type PopoverCloseElementProps =
  & ButtonHTMLAttributes<HTMLButtonElement>
  & MachineDataAttributes;
export type PopoverArrowElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;
export type PopoverArrowTipElementProps =
  & HTMLAttributes<HTMLDivElement>
  & MachineDataAttributes;

export type PopoverOpenChangeReason =
  | 'trigger'
  | 'close-button'
  | 'escape-key'
  | 'interact-outside'
  | 'programmatic';

export interface PopoverOpenChangeDetails {
  reason: PopoverOpenChangeReason;
}

export interface UsePopoverOptions {
  /** Preserve trigger focus for informational hover previews when false. Defaults to true. */
  focusOnOpen?: boolean;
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
        | 'programmatic';
    },
  ) => void;
  open?: boolean;
  placement?: string;
}

export interface UsePopoverReturn {
  getAnchorProps: (props?: HTMLAttributes<HTMLDivElement>) => PopoverAnchorElementProps;
  getArrowProps: (props?: HTMLAttributes<HTMLDivElement>) => PopoverArrowElementProps;
  getArrowTipProps: (props?: HTMLAttributes<HTMLDivElement>) => PopoverArrowTipElementProps;
  getCloseProps: (props?: ButtonHTMLAttributes<HTMLButtonElement>) => PopoverCloseElementProps;
  getContentProps: (props?: HTMLAttributes<HTMLDivElement>) => PopoverContentElementProps;
  getDescriptionProps: (
    props?: HTMLAttributes<HTMLParagraphElement>,
  ) => PopoverDescriptionElementProps;
  getPositionerProps: (props?: HTMLAttributes<HTMLDivElement>) => PopoverPositionerElementProps;
  getTitleProps: (
    props?: Omit<HTMLAttributes<HTMLHeadingElement>, 'role'>,
  ) => PopoverTitleElementProps;
  getTriggerProps: (
    props?: ButtonHTMLAttributes<HTMLButtonElement>,
  ) => PopoverTriggerElementProps;
  ids: {
    content: string;
    description: string;
    title: string;
  };
  modal: boolean;
  open: boolean;
  placement: string;
  setOpen: (open: boolean, reason?: PopoverOpenChangeReason) => void;
}

/** Props for the compound popover root component. */
export type PopoverRootProps = UsePopoverOptions & {
  children: FreshUiChildren;
};

/** Props for the popover trigger component. */
export type PopoverTriggerProps = PopoverTriggerElementProps & {
  children: FreshUiChildren;
  type?: 'button' | 'submit' | 'reset';
};

/** Props for the optional popover anchor component. */
export type PopoverAnchorProps = PopoverAnchorElementProps & {
  children?: FreshUiChildren;
};

/** Props for the popover positioner component. */
export type PopoverPositionerProps = PopoverPositionerElementProps & {
  children?: FreshUiChildren;
};

/** Props for the popover content component. */
export type PopoverContentProps = PopoverContentElementProps & {
  children?: FreshUiChildren;
};

/** Props for the popover title component. */
export type PopoverTitleProps = PopoverTitleElementProps & {
  children?: FreshUiChildren;
};

/** Props for the popover description component. */
export type PopoverDescriptionProps = PopoverDescriptionElementProps & {
  children?: FreshUiChildren;
};

/** Props for the popover close component. */
export type PopoverCloseProps = PopoverCloseElementProps & {
  children?: FreshUiChildren;
  type?: 'button' | 'submit' | 'reset';
};

/** Props for the popover arrow component. */
export type PopoverArrowProps = PopoverArrowElementProps & {
  children?: FreshUiChildren;
};

/** Props for the popover arrow tip component. */
export type PopoverArrowTipProps = PopoverArrowTipElementProps & {
  children?: FreshUiChildren;
};
