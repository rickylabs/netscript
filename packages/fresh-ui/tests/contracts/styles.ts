/**
 * Source-style registration authority. This module has no imports, so Deno tests, the fixture
 * server and the Node browser config can read it without evaluating Preact sources.
 */

/** One registered source style: its harness ID and the `registry:style` item that ships it. */
export interface SourceStyleRegistration {
  /** Style ID used by providers, browser projects and the fixture server style header. */
  readonly id: string;
  /** Source `registry:style` item name; CSS support items and token presets are separate axes. */
  readonly registryItem: string;
}

/** Every real source style. Only Utility is implemented today. */
export const sourceStyleRegistrations: readonly SourceStyleRegistration[] = [
  { id: 'Utility', registryItem: 'style-utility' },
];

/** Registered source-style IDs in registration order. */
export const registeredContractStyles: readonly string[] = sourceStyleRegistrations.map((style) =>
  style.id
);

/** Request header that selects the source style a browser fixture renders. */
export const SOURCE_STYLE_HEADER = 'x-fresh-ui-source-style';
