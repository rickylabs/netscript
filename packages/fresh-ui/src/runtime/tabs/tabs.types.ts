import type { ButtonHTMLAttributes, HTMLAttributes } from 'preact';
import type { MachineDataAttributes } from '../_internal/dom-types.ts';
import type { FreshUiChildren } from '../_internal/public-props.ts';

export type TabsRootElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;
export type TabsListElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes & {
  'data-activation-mode'?: TabsActivationMode;
  'data-loop'?: 'true' | 'false';
};
export type TabsTriggerElementProps =
  & ButtonHTMLAttributes<HTMLButtonElement>
  & MachineDataAttributes;
export type TabsContentElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;

export type TabsOrientation = 'horizontal' | 'vertical';
export type TabsActivationMode = 'automatic' | 'manual';

export interface UseTabsOptions {
  activationMode?: 'automatic' | 'manual';
  defaultValue?: string;
  id?: string;
  loop?: boolean;
  onValueChange?: (value: string) => void;
  orientation?: 'horizontal' | 'vertical';
  value?: string;
}

export interface UseTabsReturn {
  getContentProps: (
    value: string,
    props?: HTMLAttributes<HTMLDivElement>,
  ) => TabsContentElementProps;
  getListProps: (props?: HTMLAttributes<HTMLDivElement>) => TabsListElementProps;
  getRootProps: (props?: HTMLAttributes<HTMLDivElement>) => TabsRootElementProps;
  getTriggerProps: (
    value: string,
    props?: ButtonHTMLAttributes<HTMLButtonElement>,
  ) => TabsTriggerElementProps;
  orientation: TabsOrientation;
  value: string;
}

/** Props for the compound tabs root component. */
export type TabsRootProps = UseTabsOptions & {
  children: FreshUiChildren;
};

/** Props for the tabs list component. */
export type TabsListProps = TabsListElementProps & {
  children: FreshUiChildren;
};

/** Props for a tabs trigger component. */
export type TabsTriggerProps = TabsTriggerElementProps & {
  children: FreshUiChildren;
  value: string;
};

/** Props for a tabs content component. */
export type TabsContentProps = TabsContentElementProps & {
  children: FreshUiChildren;
  value: string;
};
