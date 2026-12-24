/**
 * Official A2UI Basic Catalog v1.0 schema definitions (`catalogs/basic/v1/catalog.json`):
 * all 18 component schemas (`Text.variant: 'caption' | 'body'`, official property ordering,
 * literal-only vs dynamic-binding flags, and `Checkable` capability) and all 14 functions.
 *
 * @module
 */

import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiComponentSchema,
  type A2uiFunctionSchema,
} from './types.ts';

const DYN_STR = Object.freeze({ type: 'string', allowBinding: true });
const DYN_NUM = Object.freeze({ type: 'number', allowBinding: true });
const DYN_BOOL = Object.freeze({ type: 'boolean', allowBinding: true });
const WEIGHT = Object.freeze({ type: 'number', allowBinding: false });
const CHILD = Object.freeze({ type: 'string', kind: 'child', allowBinding: false });
const CHILD_LIST = Object.freeze({ kind: 'childList', allowBinding: false });
const ACTION = Object.freeze({ type: 'object', kind: 'action', allowBinding: false });
const JUSTIFY = Object.freeze({
  type: 'string',
  enum: ['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch'],
  allowBinding: false,
});
const ALIGN = Object.freeze({
  type: 'string',
  enum: ['start', 'center', 'end', 'stretch'],
  allowBinding: false,
});
const enumProp = (values: readonly string[], def?: string): Readonly<Record<string, unknown>> =>
  Object.freeze({
    type: 'string',
    enum: values,
    allowBinding: false,
    ...(def ? { default: def } : {}),
  });

/** All 18 official A2UI Basic Catalog v1.0 component schemas. */
export const BASIC_CATALOG_COMPONENTS: Readonly<Record<string, A2uiComponentSchema>> = Object
  .freeze({
    Text: {
      name: 'Text',
      requiredProps: ['text'],
      properties: { text: DYN_STR, variant: enumProp(['caption', 'body'], 'body'), weight: WEIGHT },
    },
    Image: {
      name: 'Image',
      requiredProps: ['url'],
      properties: {
        url: DYN_STR,
        description: DYN_STR,
        fit: enumProp(['contain', 'cover', 'fill', 'none', 'scaleDown']),
        variant: enumProp([
          'icon',
          'avatar',
          'smallFeature',
          'mediumFeature',
          'largeFeature',
          'header',
        ]),
        weight: WEIGHT,
      },
    },
    Icon: {
      name: 'Icon',
      requiredProps: ['name'],
      properties: { name: { allowBinding: true }, weight: WEIGHT },
    },
    Video: {
      name: 'Video',
      requiredProps: ['url'],
      properties: { url: DYN_STR, posterUrl: DYN_STR, weight: WEIGHT },
    },
    AudioPlayer: {
      name: 'AudioPlayer',
      requiredProps: ['url'],
      properties: { url: DYN_STR, description: DYN_STR, weight: WEIGHT },
    },
    Row: {
      name: 'Row',
      requiredProps: ['children'],
      properties: { children: CHILD_LIST, justify: JUSTIFY, align: ALIGN, weight: WEIGHT },
    },
    Column: {
      name: 'Column',
      requiredProps: ['children'],
      properties: { children: CHILD_LIST, justify: JUSTIFY, align: ALIGN, weight: WEIGHT },
    },
    List: {
      name: 'List',
      requiredProps: ['children'],
      properties: {
        children: CHILD_LIST,
        direction: enumProp(['vertical', 'horizontal']),
        align: ALIGN,
        weight: WEIGHT,
      },
    },
    Card: { name: 'Card', requiredProps: ['child'], properties: { child: CHILD, weight: WEIGHT } },
    Tabs: {
      name: 'Tabs',
      requiredProps: ['tabs'],
      properties: {
        tabs: {
          type: 'array',
          kind: 'tabs',
          allowBinding: false,
          itemProperties: {
            title: { type: 'string', allowBinding: true },
            child: { type: 'string', kind: 'child', allowBinding: false },
          },
        },
        weight: WEIGHT,
      },
    },
    Modal: {
      name: 'Modal',
      requiredProps: ['trigger', 'content'],
      properties: { trigger: CHILD, content: CHILD, weight: WEIGHT },
    },
    Divider: {
      name: 'Divider',
      properties: { axis: enumProp(['horizontal', 'vertical']), weight: WEIGHT },
    },
    Button: {
      name: 'Button',
      requiredProps: ['child', 'action'],
      checkable: true,
      properties: {
        child: CHILD,
        action: ACTION,
        variant: enumProp(['default', 'primary', 'borderless']),
        weight: WEIGHT,
      },
    },
    TextField: {
      name: 'TextField',
      requiredProps: ['label', 'value'],
      checkable: true,
      properties: {
        label: DYN_STR,
        value: DYN_STR,
        placeholder: DYN_STR,
        variant: enumProp(['shortText', 'longText', 'number', 'obscured']),
        weight: WEIGHT,
      },
    },
    CheckBox: {
      name: 'CheckBox',
      requiredProps: ['label', 'value'],
      checkable: true,
      properties: { label: DYN_STR, value: DYN_BOOL, weight: WEIGHT },
    },
    ChoicePicker: {
      name: 'ChoicePicker',
      requiredProps: ['options', 'value'],
      checkable: true,
      properties: {
        options: {
          type: 'array',
          kind: 'options',
          allowBinding: false,
          itemProperties: {
            label: { type: 'string', allowBinding: true },
            value: { type: 'string', allowBinding: false },
          },
        },
        value: { type: 'array', allowBinding: true },
        label: DYN_STR,
        variant: enumProp(['multipleSelection', 'mutuallyExclusive']),
        displayStyle: enumProp(['checkbox', 'chips']),
        filterable: { type: 'boolean', allowBinding: false },
        weight: WEIGHT,
      },
    },
    Slider: {
      name: 'Slider',
      requiredProps: ['value', 'max'],
      checkable: true,
      properties: {
        value: DYN_NUM,
        max: { type: 'number', allowBinding: false },
        min: { type: 'number', allowBinding: false },
        label: DYN_STR,
        steps: { type: 'integer', allowBinding: false },
        weight: WEIGHT,
      },
    },
    DateTimeInput: {
      name: 'DateTimeInput',
      requiredProps: ['value'],
      checkable: true,
      properties: {
        value: DYN_STR,
        label: DYN_STR,
        enableDate: { type: 'boolean', allowBinding: false },
        enableTime: { type: 'boolean', allowBinding: false },
        min: { allowBinding: false },
        max: { allowBinding: false },
        weight: WEIGHT,
      },
    },
  });

const fn = (
  name: string,
  returnType: A2uiFunctionSchema['returnType'],
  requiredArgs: readonly string[],
  argOrder: readonly string[] = requiredArgs,
  extra?: Partial<A2uiFunctionSchema>,
): A2uiFunctionSchema => ({
  name,
  returnType,
  requiredArgs,
  argOrder,
  allowedCallers: 'both',
  ...extra,
});

/** All 14 official A2UI Basic Catalog v1.0 function schemas. */
export const BASIC_CATALOG_FUNCTIONS: Readonly<Record<string, A2uiFunctionSchema>> = Object.freeze({
  required: fn('required', 'validationResult', ['value']),
  regex: fn('regex', 'validationResult', ['value', 'pattern'], undefined, {
    argTypes: { pattern: 'string' },
  }),
  length: fn('length', 'validationResult', ['value'], ['value', 'min', 'max'], {
    argTypes: { min: 'number', max: 'number' },
  }),
  numeric: fn('numeric', 'validationResult', ['value'], ['value', 'min', 'max'], {
    argTypes: { min: 'number', max: 'number' },
  }),
  email: fn('email', 'validationResult', ['value']),
  formatString: fn('formatString', 'string', ['value']),
  formatNumber: fn('formatNumber', 'string', ['value'], ['value', 'decimals', 'grouping'], {
    argTypes: { decimals: 'number', grouping: 'boolean' },
  }),
  formatCurrency: fn('formatCurrency', 'string', ['value', 'currency'], [
    'value',
    'currency',
    'decimals',
    'grouping',
  ], { argTypes: { currency: 'string', decimals: 'number', grouping: 'boolean' } }),
  formatDate: fn('formatDate', 'string', ['value', 'format']),
  pluralize: fn('pluralize', 'string', ['value', 'other'], [
    'value',
    'zero',
    'one',
    'two',
    'few',
    'many',
    'other',
  ]),
  openUrl: fn('openUrl', 'void', ['url'], ['url'], {
    allowedCallers: 'renderer',
    requiresUserActivation: true,
  }),
  and: fn('and', 'boolean', ['values']),
  or: fn('or', 'boolean', ['values']),
  not: fn('not', 'boolean', ['value']),
});

/** Official A2UI Basic Catalog v1.0 definition (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`). */
export const BASIC_CATALOG_DEFINITION: A2uiCatalogDefinition = Object.freeze({
  catalogId: A2UI_BASIC_CATALOG_ID,
  title: 'A2UI Basic Catalog v1.0',
  components: BASIC_CATALOG_COMPONENTS,
  functions: BASIC_CATALOG_FUNCTIONS,
});
