import type { StyleExtension, StyleExtensionType } from '../contracts/style-extension.ts';
import type { RegistryItem } from './registry-contract.ts';

/** Publisher metadata key that holds a source style's extension declarations. */
export const STYLE_EXTENSIONS_META_KEY = 'netscriptStyleExtensions';

const FIELDS = ['component', 'name', 'type', 'default', 'maps-to'] as const;
const TYPES: readonly StyleExtensionType[] = ['boolean', 'string', 'number', 'slot', 'block'];
const COMPONENT = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const NORMALIZED_NAME = /^x(?:-[a-z0-9]+)+$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Return whether an item is a source style: `registry:style` with a `meta.components` map. */
export function isSourceStyleItem(item: RegistryItem): boolean {
  return item.type === 'registry:style' && isRecord(item.meta?.components);
}

/**
 * Normalize an extension name to portable lower-kebab: insert `-` between a lowercase letter or
 * digit and an uppercase letter, and between an uppercase acronym and a Capitalized word, then
 * lowercase ASCII.
 */
export function normalizeStyleExtensionName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** Compute the only legal `maps-to` target for one declaration of a style item. */
export function styleExtensionTarget(
  styleItem: string,
  type: StyleExtensionType,
  normalizedName: string,
): string {
  if (type === 'slot') return `slot:${normalizedName}`;
  if (type === 'block') return `block:${styleItem}/${normalizedName}`;
  return `data-${normalizedName}`;
}

function validateDefault(type: StyleExtensionType, value: unknown): boolean {
  switch (type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'slot':
    case 'block':
      return value === null || value === '';
  }
}

function validateEntry(styleItem: string, entry: unknown, index: number): StyleExtension {
  const at = `${styleItem} ${STYLE_EXTENSIONS_META_KEY}[${index}]`;
  if (!isRecord(entry)) throw new Error(`${at} must be an object`);
  const keys = Object.keys(entry).sort();
  const expected = [...FIELDS].sort();
  if (keys.length !== expected.length || keys.some((key, i) => key !== expected[i])) {
    throw new Error(`${at} must have exactly the fields ${FIELDS.join(', ')}`);
  }
  const { component, name, type, default: value } = entry;
  const target = entry['maps-to'];
  if (typeof component !== 'string' || !COMPONENT.test(component)) {
    throw new Error(`${at}.component must be a lower-kebab component name`);
  }
  if (typeof name !== 'string' || !name.startsWith('x-')) {
    throw new Error(`${at}.name must start with x-`);
  }
  const normalized = normalizeStyleExtensionName(name);
  if (!NORMALIZED_NAME.test(normalized)) {
    throw new Error(`${at}.name must normalize to x- followed by lower-kebab ASCII segments`);
  }
  if (typeof type !== 'string' || !TYPES.includes(type as StyleExtensionType)) {
    throw new Error(`${at}.type must be one of ${TYPES.join(', ')}`);
  }
  const kind = type as StyleExtensionType;
  if (!validateDefault(kind, value)) {
    throw new Error(
      kind === 'slot' || kind === 'block'
        ? `${at}.default must be null or empty for a structural ${kind}`
        : `${at}.default must be a ${kind === 'number' ? 'finite number' : kind}`,
    );
  }
  const legal = styleExtensionTarget(styleItem, kind, normalized);
  if (target !== legal) throw new Error(`${at}.maps-to must be ${legal}`);
  return Object.freeze({
    component,
    name,
    type: kind,
    default: value as StyleExtension['default'],
    'maps-to': legal,
  });
}

/**
 * Return the validated extension declarations of one registry item.
 *
 * A source style without the field declares none. The field is rejected on every other item,
 * including CSS support styles and themes, and every declaration must be well formed.
 *
 * @example
 * ```ts
 * import { getStyleExtensions, validateRegistryItem } from '@netscript/fresh-ui/registry-v2';
 * const style = validateRegistryItem({
 *   name: 'style-example',
 *   type: 'registry:style',
 *   meta: { components: {}, netscriptStyleExtensions: [] },
 * });
 * getStyleExtensions(style); // []
 * ```
 */
export function getStyleExtensions(item: RegistryItem): readonly StyleExtension[] {
  const declared = item.meta?.[STYLE_EXTENSIONS_META_KEY];
  if (declared === undefined) return Object.freeze([]);
  if (!isSourceStyleItem(item)) {
    throw new Error(
      `${item.name}: ${STYLE_EXTENSIONS_META_KEY} is only valid on a source registry:style item with meta.components`,
    );
  }
  if (!Array.isArray(declared)) {
    throw new Error(`${item.name}: ${STYLE_EXTENSIONS_META_KEY} must be an array`);
  }
  const seen = new Set<string>();
  const extensions = declared.map((entry, index) => {
    const extension = validateEntry(item.name, entry, index);
    const key = `${extension.component}/${normalizeStyleExtensionName(extension.name)}`;
    if (seen.has(key)) throw new Error(`${item.name}: duplicate style extension ${key}`);
    seen.add(key);
    return extension;
  });
  return Object.freeze(extensions);
}

/**
 * Reject an extension declared by more than one source style. A shared addition belongs in the
 * canonical base contract, so it must be promoted rather than duplicated per style.
 */
export function assertNoStyleExtensionPromotion(items: readonly RegistryItem[]): void {
  const owners = new Map<string, string>();
  for (const item of items) {
    for (const extension of getStyleExtensions(item)) {
      const key = `${extension.component}/${normalizeStyleExtensionName(extension.name)}`;
      const owner = owners.get(key);
      if (owner !== undefined && owner !== item.name) {
        throw new Error(
          `Style extension ${key} is declared by ${owner} and ${item.name}; promote it to the base contract instead`,
        );
      }
      owners.set(key, item.name);
    }
  }
}
