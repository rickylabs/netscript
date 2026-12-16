import type { HTMLAttributes, InputHTMLAttributes, Ref } from 'preact';
import type { MachineDataAttributes } from '../_internal/dom-types.ts';
import type { FreshUiChildren } from '../_internal/public-props.ts';

export type ComboboxRootElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;
// Preact 11 permits role="combobox" on search, email, tel and url only with a datalist.
export type ComboboxInputElementProps =
  & InputHTMLAttributes<HTMLInputElement>
  & MachineDataAttributes
  & { role?: 'combobox' }
  & ({ type?: 'text' } | { type: 'search' | 'email' | 'tel' | 'url'; list: string });
export type ComboboxContentElementProps =
  & HTMLAttributes<HTMLDivElement>
  & MachineDataAttributes;
export type ComboboxItemElementProps = HTMLAttributes<HTMLDivElement> & MachineDataAttributes;

export interface UseComboboxOptions {
  id?: string;
  /** Selected value (controlled). */
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Open state (controlled). */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Query/input text (controlled). */
  inputValue?: string;
  defaultInputValue?: string;
  onInputValueChange?: (inputValue: string) => void;
  /** Wrap highlight at the list ends. */
  loop?: boolean;
}

export interface UseComboboxReturn {
  getRootProps: (props?: HTMLAttributes<HTMLDivElement>) => ComboboxRootElementProps;
  getInputProps: (props?: ComboboxInputElementProps) => ComboboxInputElementProps;
  getContentProps: (props?: HTMLAttributes<HTMLDivElement>) => ComboboxContentElementProps;
  getItemProps: (
    value: string,
    props?: HTMLAttributes<HTMLDivElement>,
  ) => ComboboxItemElementProps;
  open: boolean;
  inputValue: string;
  value: string;
  highlighted: string;
  setOpen: (open: boolean) => void;
}

/** Props for the compound combobox root component. */
export type ComboboxRootProps = UseComboboxOptions & {
  children: FreshUiChildren;
};

/** Props for the combobox input. */
export type ComboboxInputProps = ComboboxInputElementProps & {
  /** Ref forwarded to the underlying native `<input>` element. */
  inputRef?: Ref<HTMLInputElement>;
};

/** Props for the combobox listbox content. */
export type ComboboxContentProps = HTMLAttributes<HTMLDivElement> & {
  children: FreshUiChildren;
};

/** Props for a combobox option. */
export type ComboboxItemProps = HTMLAttributes<HTMLDivElement> & {
  children: FreshUiChildren;
  value: string;
};

/** Props for the empty-state slot shown when no options match. */
export type ComboboxEmptyProps = HTMLAttributes<HTMLDivElement> & {
  children: FreshUiChildren;
};
