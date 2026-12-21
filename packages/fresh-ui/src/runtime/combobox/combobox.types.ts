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
/** DOM attributes for either a link or a plain option. */
export type ComboboxItemElementProps<T extends HTMLElement = HTMLDivElement> =
  & HTMLAttributes<T>
  & MachineDataAttributes;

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

/** Bindings and state for a combobox whose input keeps DOM focus. */
export interface UseComboboxReturn {
  /** Connect the wrapper to the current open state. */
  getRootProps: (props?: HTMLAttributes<HTMLDivElement>) => ComboboxRootElementProps;
  /** Connect the text field to the list and its active option. */
  getInputProps: (props?: ComboboxInputElementProps) => ComboboxInputElementProps;
  /** Connect the listbox to the input. */
  getContentProps: (props?: HTMLAttributes<HTMLDivElement>) => ComboboxContentElementProps;
  /** Attach selection, highlight and focus handling to the option element. */
  getItemProps: <T extends HTMLElement = HTMLDivElement>(
    /** Value of the selected option. */
    value: string,
    props?: HTMLAttributes<T>,
  ) => ComboboxItemElementProps<T>;
  /** Whether the list is open. */
  open: boolean;
  /** Current query text. */
  inputValue: string;
  /** Value of the selected option. */
  value: string;
  /** Value of the active option, or an empty string. */
  highlighted: string;
  /** Request a change in list visibility. */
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
export type ComboboxItemProps =
  & (
    | (HTMLAttributes<HTMLDivElement> & { href?: undefined })
    | (HTMLAttributes<HTMLAnchorElement> & { href: string })
  )
  & {
    children: FreshUiChildren;
    value: string;
  };

/** Props for the empty-state slot shown when no options match. */
export type ComboboxEmptyProps = HTMLAttributes<HTMLDivElement> & {
  children: FreshUiChildren;
};
