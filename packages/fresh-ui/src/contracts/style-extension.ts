/**
 * Value kinds a source style may add to a canonical component.
 *
 * `boolean`, `string` and `number` are presentational and map to one `data-x-*` attribute.
 * `slot` and `block` are optional structural additions that render nothing by default.
 */
export type StyleExtensionType = 'boolean' | 'string' | 'number' | 'slot' | 'block';

/**
 * One additive declaration in a source style's `meta.netscriptStyleExtensions` list.
 *
 * A style can only add the mapped attribute, slot or block. Canonical props, parts, variants
 * and keyboard behavior never change.
 *
 * @example
 * ```ts
 * import type { StyleExtension } from '@netscript/fresh-ui/contracts';
 * const dense: StyleExtension = {
 *   component: 'data-table',
 *   name: 'x-dense',
 *   type: 'boolean',
 *   default: false,
 *   'maps-to': 'data-x-dense',
 * };
 * ```
 */
export interface StyleExtension {
  /** Canonical component name the style extends, such as `data-table`. */
  readonly component: string;
  /**
   * Extension name. It starts with `x-`; camel-case segments normalize to lower-kebab, so
   * `x-denseRows` and `x-dense-rows` name the same extension.
   */
  readonly name: string;
  /** Presentational or structural value kind. */
  readonly type: StyleExtensionType;
  /**
   * Default value: a boolean, string or finite number matching a presentational `type`, or
   * `null` or `''` for a structural slot or block, which renders nothing by default.
   */
  readonly default: boolean | string | number | null;
  /**
   * Rendered target: `data-<name>` for presentational types, `slot:<name>` for slots and
   * `block:<declaring-style-item>/<name>` for blocks, always with the normalized name.
   */
  readonly 'maps-to': string;
}
