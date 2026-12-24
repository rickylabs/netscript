/**
 * Describes catalogs in short lines for a prompt.
 *
 * @module
 */

import type {
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiFunctionSchema,
} from '../../domain/types.ts';

type PropertySchema = Readonly<Record<string, unknown>>;

/** Explains the notation of the signatures. It stands once before the catalogs. */
export const SIGNATURE_LEGEND: string =
  'In the signatures, `?` marks an optional entry. A type that ends in `$` also takes a data path ' +
  'or a function call, and any other type takes a literal value only. `component` is one child. ' +
  '`components` is a list of children or a template.';

function describeItem(items: Readonly<Record<string, PropertySchema>>): string {
  const entries = Object.entries(items).map(([name, schema]) => `${name}: ${describeType(schema)}`);
  return `[{${entries.join(', ')}}]`;
}

/** Names the values that a property takes. */
function describeType(schema: PropertySchema): string {
  switch (schema.kind) {
    case 'child':
      return 'component';
    case 'childList':
      return 'components';
    case 'action':
      return 'action';
  }
  const dynamic = schema.allowBinding === false ? '' : '$';
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => JSON.stringify(value)).join('|') + dynamic;
  }
  if (schema.itemProperties) {
    return describeItem(schema.itemProperties as Readonly<Record<string, PropertySchema>>) +
      dynamic;
  }
  return (typeof schema.type === 'string' ? schema.type : 'value') + dynamic;
}

function describeComponent(name: string, schema: A2uiComponentSchema): string {
  const required = new Set(schema.requiredProps ?? []);
  const properties = Object.entries(schema.properties ?? {}).map(([key, property]) =>
    `${key}${required.has(key) ? '' : '?'}: ${describeType(property)}`
  );
  const checks = schema.checkable ? ' (takes checks)' : '';
  const description = schema.description ? `: ${schema.description}` : '';
  return `- ${name}(${properties.join(', ')})${checks}${description}`;
}

function describeFunction(name: string, schema: A2uiFunctionSchema): string {
  const required = new Set(schema.requiredArgs ?? []);
  const args = (schema.argOrder ?? schema.requiredArgs ?? []).map((key) => {
    const type = schema.argTypes && Object.hasOwn(schema.argTypes, key)
      ? `: ${schema.argTypes[key]}$`
      : '';
    return `${key}${required.has(key) ? '' : '?'}${type}`;
  });
  const actionOnly = schema.requiresUserActivation ? ' (in an action only)' : '';
  const description = schema.description ? `: ${schema.description}` : '';
  return `- ${name}(${args.join(', ')}) -> ${schema.returnType}${actionOnly}${description}`;
}

/** Names that more than one catalog declares, in alphabetical order. */
export function sharedCatalogNames(catalogs: readonly A2uiCatalogDefinition[]): readonly string[] {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { components = {}, functions = {} } of catalogs) {
    for (const name of [...Object.keys(components), ...Object.keys(functions)]) {
      if (seen.has(name)) shared.add(name);
      seen.add(name);
    }
  }
  return [...shared].sort();
}

/** Puts the default catalog first, because a name belongs to it before any other. */
export function orderCatalogs(
  catalogs: readonly A2uiCatalogDefinition[],
  defaultCatalogId: string | undefined = catalogs[0]?.catalogId,
): readonly A2uiCatalogDefinition[] {
  const isDefault = ({ catalogId }: A2uiCatalogDefinition): boolean =>
    catalogId === defaultCatalogId;
  return [
    ...catalogs.filter(isDefault),
    ...catalogs.filter((catalog) => !isDefault(catalog)),
  ];
}

/** Describes the components and functions of every catalog, one line each. */
export function describeCatalogs(catalogs: readonly A2uiCatalogDefinition[]): readonly string[] {
  return catalogs.flatMap(({ catalogId, title, instructions, components, functions }) => {
    const lines = [`\n### Catalog: ${title ?? catalogId} (${catalogId})`];
    if (instructions) lines.push(instructions);
    const componentLines = Object.entries(components ?? {}).sort(byName)
      .map(([name, schema]) => describeComponent(name, schema));
    if (componentLines.length > 0) lines.push('Components:', ...componentLines);
    const functionLines = Object.entries(functions ?? {}).sort(byName)
      .map(([name, schema]) => describeFunction(name, schema));
    if (functionLines.length > 0) lines.push('Functions:', ...functionLines);
    return lines;
  });
}

function byName([left]: readonly [string, unknown], [right]: readonly [string, unknown]): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
