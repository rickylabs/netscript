/**
 * Official Basic Catalog v1.0 design-system-agnostic component builders.
 *
 * @module
 */

import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiAction,
  type A2uiCheckRule,
  type A2uiDynamicBoolean,
  type A2uiDynamicNumber,
  type A2uiDynamicString,
  type A2uiDynamicStringList,
} from '../../domain/types.ts';
import {
  type A2uiBuilderNode,
  type A2uiChildInput,
  type A2uiChildrenInput,
  createComponentBuilder,
} from './builders.ts';

/** Flex main-axis alignment options for Basic Catalog layout builders. */
export type A2uiLayoutJustify =
  | 'start'
  | 'center'
  | 'end'
  | 'spaceBetween'
  | 'spaceAround'
  | 'spaceEvenly'
  | 'stretch';

/** Flex cross-axis alignment options for Basic Catalog layout builders. */
export type A2uiLayoutAlign = 'start' | 'center' | 'end' | 'stretch';

/** Creates a Basic Catalog builder. `checks` belongs to the envelope, where its key is `@checks`. */
const basic = <T extends Readonly<Record<string, unknown>>>(name: string) => {
  const build = createComponentBuilder<Readonly<Record<string, unknown>>>(
    A2UI_BASIC_CATALOG_ID,
    name,
  );
  return ({ checks, ...props }: T & { readonly id?: string }): A2uiBuilderNode =>
    build({ ...props, '@checks': checks });
};

/** Official Basic Catalog v1.0 component builders (design-system-agnostic). */
export interface BasicCatalogBuilders {
  /** Basic Catalog `Text` component builder. */
  readonly text: (props: {
    readonly id?: string;
    readonly text: A2uiDynamicString;
    readonly variant?: 'caption' | 'body';
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Image` component builder. */
  readonly image: (props: {
    readonly id?: string;
    readonly url: A2uiDynamicString;
    readonly description?: A2uiDynamicString;
    readonly fit?: 'contain' | 'cover' | 'fill' | 'none' | 'scaleDown';
    readonly variant?:
      | 'icon'
      | 'avatar'
      | 'smallFeature'
      | 'mediumFeature'
      | 'largeFeature'
      | 'header';
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Icon` component builder. */
  readonly icon: (props: {
    readonly id?: string;
    readonly name: A2uiDynamicString;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Video` component builder. */
  readonly video: (props: {
    readonly id?: string;
    readonly url: A2uiDynamicString;
    readonly posterUrl?: A2uiDynamicString;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `AudioPlayer` component builder. */
  readonly audioPlayer: (props: {
    readonly id?: string;
    readonly url: A2uiDynamicString;
    readonly description?: A2uiDynamicString;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Row` layout builder. */
  readonly row: (props: {
    readonly id?: string;
    readonly children: A2uiChildrenInput;
    readonly justify?: A2uiLayoutJustify;
    readonly align?: A2uiLayoutAlign;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Column` layout builder. */
  readonly column: (props: {
    readonly id?: string;
    readonly children: A2uiChildrenInput;
    readonly justify?: A2uiLayoutJustify;
    readonly align?: A2uiLayoutAlign;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `List` layout builder. */
  readonly list: (props: {
    readonly id?: string;
    readonly children: A2uiChildrenInput;
    readonly direction?: 'vertical' | 'horizontal';
    readonly align?: A2uiLayoutAlign;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Card` container builder. */
  readonly card: (props: {
    readonly id?: string;
    readonly child: A2uiChildInput;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Tabs` container builder. */
  readonly tabs: (props: {
    readonly id?: string;
    readonly tabs: readonly { readonly title: A2uiDynamicString; readonly child: A2uiChildInput }[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Modal` container builder. */
  readonly modal: (props: {
    readonly id?: string;
    readonly trigger: A2uiChildInput;
    readonly content: A2uiChildInput;
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Divider` builder. */
  readonly divider: (props?: {
    readonly id?: string;
    readonly axis?: 'horizontal' | 'vertical';
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Button` builder. */
  readonly button: (props: {
    readonly id?: string;
    readonly child: A2uiChildInput;
    readonly action: A2uiAction;
    readonly variant?: 'default' | 'primary' | 'borderless';
    readonly checks?: readonly A2uiCheckRule[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `TextField` builder. */
  readonly textField: (props: {
    readonly id?: string;
    readonly label: A2uiDynamicString;
    readonly value: A2uiDynamicString;
    readonly placeholder?: A2uiDynamicString;
    readonly variant?: 'shortText' | 'longText' | 'number' | 'obscured';
    readonly checks?: readonly A2uiCheckRule[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `CheckBox` builder. */
  readonly checkBox: (props: {
    readonly id?: string;
    readonly label: A2uiDynamicString;
    readonly value: A2uiDynamicBoolean;
    readonly checks?: readonly A2uiCheckRule[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `ChoicePicker` builder. */
  readonly choicePicker: (props: {
    readonly id?: string;
    readonly options: readonly { readonly label: A2uiDynamicString; readonly value: string }[];
    readonly value: A2uiDynamicStringList;
    readonly label?: A2uiDynamicString;
    readonly variant?: 'multipleSelection' | 'mutuallyExclusive';
    readonly displayStyle?: 'checkbox' | 'chips';
    readonly filterable?: boolean;
    readonly checks?: readonly A2uiCheckRule[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `Slider` builder. */
  readonly slider: (props: {
    readonly id?: string;
    readonly value: A2uiDynamicNumber;
    readonly max: number;
    readonly min?: number;
    readonly label?: A2uiDynamicString;
    readonly steps?: number;
    readonly checks?: readonly A2uiCheckRule[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
  /** Basic Catalog `DateTimeInput` builder. */
  readonly dateTimeInput: (props: {
    readonly id?: string;
    readonly value: A2uiDynamicString;
    readonly label?: A2uiDynamicString;
    readonly enableDate?: boolean;
    readonly enableTime?: boolean;
    readonly checks?: readonly A2uiCheckRule[];
    readonly weight?: number;
  }) => A2uiBuilderNode;
}

/** Design-system-agnostic builders for all 18 official Basic Catalog v1.0 components. */
export const basicComponents: BasicCatalogBuilders = Object.freeze({
  text: basic('Text'),
  image: basic('Image'),
  icon: basic('Icon'),
  video: basic('Video'),
  audioPlayer: basic('AudioPlayer'),
  row: basic('Row'),
  column: basic('Column'),
  list: basic('List'),
  card: basic('Card'),
  tabs: basic('Tabs'),
  modal: basic('Modal'),
  divider: (props = {}) => basic('Divider')(props),
  button: basic('Button'),
  textField: basic('TextField'),
  checkBox: basic('CheckBox'),
  choicePicker: basic('ChoicePicker'),
  slider: basic('Slider'),
  dateTimeInput: basic('DateTimeInput'),
});
