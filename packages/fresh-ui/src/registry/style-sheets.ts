import type { RegistryItem } from './registry-contract.ts';
import { isSourceStyleItem } from './style-extensions.ts';

/** Publisher metadata key that holds the stylesheets a source style adds to components. */
export const STYLE_SHEETS_META_KEY = 'netscriptStyleSheets';

/**
 * Return the stylesheets that a source style adds to components, as item reference to file path.
 *
 * A style with stylesheets draws the shared components: every component it does not name keeps the
 * shared look. A bare name is an item of the same registry, `@netscript/fresh-ui/button` is an item
 * of Fresh UI in the style of another registry. Each path is one CSS file of the style item without
 * a `target`, because an installer writes it to the end of the component's own stylesheet.
 *
 * @example
 * ```ts
 * import { getStyleSheets, validateRegistryItem } from '@netscript/fresh-ui/registry-v2';
 * const style = validateRegistryItem({
 *   name: 'style-example',
 *   type: 'registry:style',
 *   files: [{ path: 'styles/example/button.css', type: 'registry:style' }],
 *   meta: { components: {}, netscriptStyleSheets: { button: 'styles/example/button.css' } },
 * });
 * getStyleSheets(style); // { button: 'styles/example/button.css' }
 * ```
 */
export function getStyleSheets(item: RegistryItem): Readonly<Record<string, string>> {
  const declared = item.meta?.[STYLE_SHEETS_META_KEY];
  if (declared === undefined) return Object.freeze({});
  const at = `${item.name} ${STYLE_SHEETS_META_KEY}`;
  if (!isSourceStyleItem(item)) {
    throw new Error(`${at} is only valid on a source registry:style item with meta.components`);
  }
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
    throw new Error(`${at} must map component items to file paths`);
  }
  const sheets: Record<string, string> = {};
  const used = new Set<string>();
  for (const [component, path] of Object.entries(declared)) {
    const file = item.files?.find((file) => file.path === path);
    if (typeof path !== 'string' || !path.endsWith('.css') || !file) {
      throw new Error(`${at}.${component} must be a CSS file of this item`);
    }
    if (file.target !== undefined) {
      throw new Error(`${at}.${component}: ${path} must not have a target`);
    }
    if (used.has(path)) throw new Error(`${at}: ${path} is used twice`);
    used.add(path);
    sheets[component] = path;
  }
  return Object.freeze(sheets);
}

/** Write the stylesheet of a style behind the stylesheet of its component, as one file. */
export function joinStyleSheet(component: string, style: string): string {
  return `${component.trimEnd()}\n\n${style.trim()}\n`;
}
