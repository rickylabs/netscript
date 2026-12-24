/**
 * Writes the part of a system prompt that teaches Elemental and the active catalogs.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isRecord } from '../../domain/schema-primitives.ts';
import type { A2uiCatalogDefinition, A2uiFunctionSchema } from '../../domain/types.ts';
import { sharedCatalogNames } from '../../inference/application/catalog-signatures.ts';
import { TAG_PREFIX, toKebab } from '../domain/names.ts';
import {
  type ComponentEntry,
  type ElementalCatalogs,
  indexCatalogs,
  type PropertySchema,
} from './catalog-index.ts';
import type { CompileElementalOptions } from './compiler.ts';
import { decompileToElemental } from './decompiler.ts';

const RULES = [
  '## A2UI v1.0 Output Format (Elemental)',
  'Write a user interface as markup between `<a2ui>` and `</a2ui>`, without a code fence. Text ' +
  'outside the tags is shown as text. Use only the elements, attributes and functions listed ' +
  'below. HTML elements, CSS and JavaScript are errors.',
  '- `<body id="orders">` holds one screen. Its top element has `id="root"`. Nest the others and ' +
  'close each one: `<ui-text text="Hello" />`. Text between elements is an error.',
  '- An attribute holds a text, or one expression in braces: `text="Save"`, `{4}`, `{true}`, ' +
  "`{['a', 'b']}`, `{{key: 'value'}}`. It cannot mix both. Texts in an expression have single " +
  "quotes, and `\\'` is a quote inside them.",
  '- `{$/user/name}` reads the data model. `<script type="application/json">{"user": {"name": ' +
  '"Ada"}}</script>` in the body fills it.',
  '- `<ui-list path="{$/items}"><template>…</template></ui-list>` repeats the one element of the ' +
  'template for every item. Inside it, `{$name}` reads the item, `{$this}` is the item itself, ' +
  'and `{@index}` is its position.',
  "- A function call names its arguments: `{format(value: $/day, style: 'short')}`.",
  "- An action sends an event with data, `{Event('save', {id: $/id})}`, or calls a function.",
  '- `checks="{[required(message: \'Enter a name.\')]}"` checks the `value` of its element.',
  '- `<body id="orders" update>` changes a screen. It holds only new and changed elements, each ' +
  'with its `id`, and data: `<script type="application/json" path="/user/name">"Ada"</script>`.',
  '- `<ui-delete-surface surface-id="orders" />` beside the body removes a screen.',
] as const;

const LEGEND =
  'The interfaces list the attributes of each element. `Dynamic<T>` also takes a path or a ' +
  'function call. `Element` is one nested element. `Elements` are nested elements or a ' +
  '`<template>`. An element with more than one of these entries needs `slot="name"` on each ' +
  'nested element, with the name of the entry. `Id` is the `id` of an element directly in the body.';

function writeItem(items: PropertySchema): string {
  const entries = Object.entries(items).map(([name, schema]) =>
    `${name}: ${isRecord(schema) ? writeType(schema, true) : 'unknown'}`
  );
  return `{ ${entries.join('; ')} }`;
}

/** Writes the TypeScript type of a property. */
function writeType(schema: PropertySchema, isItem = false): string {
  switch (schema.kind) {
    case 'child':
      return isItem ? 'Id' : 'Element';
    case 'childList':
      return isItem ? 'Id[]' : 'Elements';
    case 'action':
      return 'Action';
  }
  const wrap = (type: string): string => schema.allowBinding === false ? type : `Dynamic<${type}>`;
  if (Array.isArray(schema.enum)) {
    return wrap(
      schema.enum.map((value) => typeof value === 'string' ? `'${value}'` : JSON.stringify(value))
        .join(' | '),
    );
  }
  if (isRecord(schema.itemProperties)) {
    const item = writeItem(schema.itemProperties);
    return wrap(schema.kind === 'options' ? `(string | ${item})[]` : `${item}[]`);
  }
  switch (schema.type) {
    case 'integer':
      return wrap('number');
    case 'array':
      return wrap('unknown[]');
    case 'string':
    case 'number':
    case 'boolean':
    case 'object':
      return wrap(schema.type);
    default:
      return wrap('unknown');
  }
}

function writeInterface(tag: string, entry: ComponentEntry): string {
  const { name, schema, properties, attributes } = entry;
  const required = new Set(schema.requiredProps ?? []);
  const fields: string[] = [];
  for (const [property, declaration] of Object.entries(properties)) {
    if (declaration.kind === 'checks') continue;
    const attribute = attributes.get('onclick') === property
      ? 'onclick'
      : toAttribute(entry, property);
    const isChild = entry.childProperties.includes(property);
    const label = isChild ? property : attribute;
    const key = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u.test(label) ? label : `'${label}'`;
    fields.push(`${key}${required.has(property) ? '' : '?'}: ${writeType(declaration)}`);
  }
  if (schema.checkable) fields.push('checks?: Check[]');
  const description = schema.description ? `. ${schema.description}` : '';
  return `// <${tag}>${description}\ninterface ${name} { ${fields.join('; ')} }`;
}

function toAttribute({ attributes }: ComponentEntry, property: string): string {
  return [...attributes].find(([, name]) => name === property)?.[0] ?? toKebab(property);
}

function writeFunction(name: string, schema: A2uiFunctionSchema): string {
  const required = new Set(schema.requiredArgs ?? []);
  const args = (schema.argOrder ?? schema.requiredArgs ?? []).map((key) => {
    const type = schema.argTypes && Object.hasOwn(schema.argTypes, key)
      ? `: ${schema.argTypes[key]}`
      : '';
    return `${key}${required.has(key) ? '' : '?'}${type}`;
  });
  const notes = [
    ...(schema.requiresUserActivation ? ['In an action only.'] : []),
    ...(schema.description ? [schema.description] : []),
  ];
  const note = notes.length > 0 ? ` // ${notes.join(' ')}` : '';
  return `function ${name}(${args.join(', ')}): ${schema.returnType};${note}`;
}

function byName([left]: readonly [string, unknown], [right]: readonly [string, unknown]): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function writeCatalog(
  { catalogId, title, instructions, functions }: A2uiCatalogDefinition,
  { elements }: ElementalCatalogs,
): readonly string[] {
  const interfaces = [...elements.get(catalogId) ?? []].sort(byName)
    .map(([tag, entry]) => writeInterface(tag, entry));
  const signatures = Object.entries(functions ?? {}).sort(byName)
    .map(([name, schema]) => writeFunction(name, schema));
  return [
    `\n### Catalog: ${title ?? catalogId} (${catalogId})`,
    ...(instructions ? [instructions] : []),
    '```ts',
    ...interfaces,
    ...signatures,
    '```',
  ];
}

/** Tells the model how to choose between catalogs. One catalog needs no such rule. */
function writeCatalogRule(catalogs: readonly A2uiCatalogDefinition[]): readonly string[] {
  if (catalogs.length < 2) return [];
  const shared = sharedCatalogNames(catalogs);
  const names = shared.length > 0
    ? ` Several catalogs declare ${shared.map((name) => `\`${name}\``).join(', ')}.`
    : '';
  return [
    `- A name belongs to the first catalog that declares it.${names} Name another catalog with ` +
    '`catalog-id="…"` on the element, or with `catalogId: \'…\'` in the call.',
  ];
}

/** Writes the rules, one interface for each component, the functions and the examples. */
export function writeElementalPrompt(
  catalogs: readonly A2uiCatalogDefinition[],
  options: CompileElementalOptions,
  examples: readonly (readonly AgentToRendererMessage[])[] = [],
): string {
  const index = indexCatalogs(catalogs, options.defaultCatalogId);
  return [
    ...RULES,
    ...writeCatalogRule(catalogs),
    `- An element name is \`${TAG_PREFIX}\` and the name of its component in kebab case.`,
    LEGEND,
    ...catalogs.flatMap((catalog) => writeCatalog(catalog, index)),
    ...(examples.length > 0 ? ['\n### Examples'] : []),
    ...examples.map((example) =>
      `<a2ui>\n${decompileToElemental(example, catalogs, options)}\n</a2ui>`
    ),
  ].join('\n');
}
