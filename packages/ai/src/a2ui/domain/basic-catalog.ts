/**
 * Official A2UI Basic Catalog v1.0 schema definitions (`catalogs/basic/v1/catalog.json`):
 * all 18 component schemas (`Text.variant: 'caption' | 'body'`) and all 14 function descriptors.
 *
 * @module
 */

import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiComponentSchema,
  type A2uiFunctionSchema,
} from './types.ts';

/** All 18 official A2UI Basic Catalog v1.0 component schemas. */
export const BASIC_CATALOG_COMPONENTS: Readonly<Record<string, A2uiComponentSchema>> = Object
  .freeze({
    Text: {
      name: 'Text',
      requiredProps: ['text'],
      properties: {
        text: { type: 'string' },
        variant: { type: 'string', enum: ['caption', 'body'], default: 'body' },
      },
    },
    Image: { name: 'Image', requiredProps: ['url'] },
    Icon: { name: 'Icon', requiredProps: ['name'] },
    Video: { name: 'Video', requiredProps: ['url'] },
    AudioPlayer: { name: 'AudioPlayer', requiredProps: ['url'] },
    Row: { name: 'Row', requiredProps: ['children'] },
    Column: { name: 'Column', requiredProps: ['children'] },
    List: { name: 'List', requiredProps: ['children'] },
    Card: { name: 'Card', requiredProps: ['child'] },
    Tabs: { name: 'Tabs', requiredProps: ['tabItems'] },
    Modal: { name: 'Modal', requiredProps: ['entryPointChild', 'contentChild'] },
    Divider: { name: 'Divider' },
    Button: { name: 'Button', requiredProps: ['child', 'action'] },
    TextField: { name: 'TextField', requiredProps: ['label'] },
    CheckBox: { name: 'CheckBox', requiredProps: ['label', 'value'] },
    ChoicePicker: { name: 'ChoicePicker', requiredProps: ['options', 'value'] },
    Slider: { name: 'Slider', requiredProps: ['value'] },
    DateTimeInput: { name: 'DateTimeInput', requiredProps: ['value'] },
  });

/** All 14 official A2UI Basic Catalog v1.0 function schemas. */
export const BASIC_CATALOG_FUNCTIONS: Readonly<Record<string, A2uiFunctionSchema>> = Object.freeze({
  required: {
    name: 'required',
    returnType: 'validationResult',
    requiredArgs: ['value'],
    allowedCallers: 'both',
  },
  regex: {
    name: 'regex',
    returnType: 'validationResult',
    requiredArgs: ['value', 'pattern'],
    allowedCallers: 'both',
  },
  length: {
    name: 'length',
    returnType: 'validationResult',
    requiredArgs: ['value'],
    allowedCallers: 'both',
  },
  numeric: {
    name: 'numeric',
    returnType: 'validationResult',
    requiredArgs: ['value'],
    allowedCallers: 'both',
  },
  email: {
    name: 'email',
    returnType: 'validationResult',
    requiredArgs: ['value'],
    allowedCallers: 'both',
  },
  formatString: {
    name: 'formatString',
    returnType: 'string',
    requiredArgs: ['value'],
    allowedCallers: 'both',
  },
  formatNumber: {
    name: 'formatNumber',
    returnType: 'string',
    requiredArgs: ['value'],
    allowedCallers: 'both',
  },
  formatCurrency: {
    name: 'formatCurrency',
    returnType: 'string',
    requiredArgs: ['value', 'currency'],
    allowedCallers: 'both',
  },
  formatDate: {
    name: 'formatDate',
    returnType: 'string',
    requiredArgs: ['value', 'format'],
    allowedCallers: 'both',
  },
  pluralize: {
    name: 'pluralize',
    returnType: 'string',
    requiredArgs: ['value', 'other'],
    allowedCallers: 'both',
  },
  openUrl: {
    name: 'openUrl',
    returnType: 'void',
    requiredArgs: ['url'],
    allowedCallers: 'renderer',
    requiresUserActivation: true,
  },
  and: { name: 'and', returnType: 'boolean', requiredArgs: ['values'], allowedCallers: 'both' },
  or: { name: 'or', returnType: 'boolean', requiredArgs: ['values'], allowedCallers: 'both' },
  not: { name: 'not', returnType: 'boolean', requiredArgs: ['value'], allowedCallers: 'both' },
});

/** Official A2UI Basic Catalog v1.0 definition (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`). */
export const BASIC_CATALOG_DEFINITION: A2uiCatalogDefinition = Object.freeze({
  catalogId: A2UI_BASIC_CATALOG_ID,
  title: 'A2UI Basic Catalog v1.0',
  components: BASIC_CATALOG_COMPONENTS,
  functions: BASIC_CATALOG_FUNCTIONS,
});
