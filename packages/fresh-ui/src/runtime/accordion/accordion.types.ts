import type { DetailsHTMLAttributes, HTMLAttributes } from 'preact';
import type { MachineDataAttributes } from '../_internal/dom-types.ts';
import type { FreshUiChildren } from '../_internal/public-props.ts';

export type AccordionRootElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;
export type AccordionItemElementProps =
  & DetailsHTMLAttributes<HTMLDetailsElement>
  & MachineDataAttributes;
export type AccordionItemTriggerElementProps =
  & HTMLAttributes<HTMLElement>
  & MachineDataAttributes;
export type AccordionItemIndicatorElementProps =
  & HTMLAttributes<HTMLDivElement>
  & MachineDataAttributes;
export type AccordionItemContentElementProps =
  & HTMLAttributes<HTMLDivElement>
  & MachineDataAttributes;

export type AccordionOrientation = 'horizontal' | 'vertical';

export interface AccordionItemOptions {
  disabled?: boolean;
  value: string;
}

export interface AccordionItemState {
  disabled: boolean;
  expanded: boolean;
  focused: boolean;
}

export interface AccordionValueChangeDetails {
  value: string[];
}

export interface AccordionFocusChangeDetails {
  value: string | null;
}

export interface UseAccordionOptions {
  collapsible?: boolean;
  defaultValue?: string[];
  disabled?: boolean;
  id?: string;
  multiple?: boolean;
  onFocusChange?: (details: { value: string | null }) => void;
  onValueChange?: (details: { value: string[] }) => void;
  orientation?: 'horizontal' | 'vertical';
  value?: string[];
}

export interface UseAccordionReturn {
  focusedValue: string | null;
  getItemContentProps: (
    item: AccordionItemOptions,
    props?: HTMLAttributes<HTMLDivElement>,
  ) => AccordionItemContentElementProps;
  getItemIndicatorProps: (
    item: AccordionItemOptions,
    props?: HTMLAttributes<HTMLDivElement>,
  ) => AccordionItemIndicatorElementProps;
  getItemProps: (
    item: AccordionItemOptions,
    props?: DetailsHTMLAttributes<HTMLDetailsElement>,
  ) => AccordionItemElementProps;
  getItemState: (item: AccordionItemOptions) => AccordionItemState;
  getItemTriggerProps: (
    item: AccordionItemOptions,
    props?: HTMLAttributes<HTMLElement>,
  ) => AccordionItemTriggerElementProps;
  getRootProps: (props?: HTMLAttributes<HTMLDivElement>) => AccordionRootElementProps;
  orientation: AccordionOrientation;
  value: string[];
}

/** Props for the compound accordion root component. */
export type AccordionRootProps = UseAccordionOptions & {
  children?: FreshUiChildren;
};

/** Props for an accordion item component. */
export type AccordionItemProps = AccordionItemElementProps & {
  children: FreshUiChildren;
  disabled?: boolean;
  value: string;
};

/** Props for an accordion item trigger component. */
export type AccordionItemTriggerProps = AccordionItemTriggerElementProps & {
  children: FreshUiChildren;
};

/** Props for an accordion item indicator component. */
export type AccordionItemIndicatorProps = AccordionItemIndicatorElementProps & {
  children?: FreshUiChildren;
};

/** Props for an accordion item content component. */
export type AccordionItemContentProps = AccordionItemContentElementProps & {
  children?: FreshUiChildren;
};
