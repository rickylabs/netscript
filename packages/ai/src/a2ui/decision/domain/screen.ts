/**
 * Screens: layouts that an application has built, with slots for their values.
 *
 * @module
 */

import type { A2uiCatalogDefinition, A2uiComponentNode } from '../../domain/types.ts';
import type { A2uiSlots, A2uiSlotValues } from './slots.ts';

/** The description of a screen, as an application writes it. */
export interface A2uiScreenDefinition<Slots extends A2uiSlots> {
  /** ID of the screen: letters, digits, `-`, `_` and `.`, up to 128 characters. */
  readonly id: string;
  /** What the screen shows and when it helps. A model chooses the screen by this text. */
  readonly description: string;
  /** Catalogs of the components. The first one is the default. The default is the Basic Catalog. */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
  /** The values that the screen shows. */
  readonly slots: Slots;
  /**
   * The components, with one `root`. They read a slot through `{ '@path': '/<slot>' }`.
   *
   * A function builds a screen with optional parts. It receives the values of the slots.
   */
  readonly components:
    | readonly A2uiComponentNode[]
    | ((values: A2uiSlotValues<Slots>) => readonly A2uiComponentNode[]);
}

/** A checked screen. Create one with {@link defineA2uiScreen}. */
export interface A2uiScreen<Slots extends A2uiSlots = A2uiSlots> {
  /** ID of the screen. */
  readonly id: string;
  /** What the screen shows and when it helps. */
  readonly description: string;
  /** Catalogs of the components. The first one is the default. */
  readonly catalogs: readonly A2uiCatalogDefinition[];
  /** The values that the screen shows. */
  readonly slots: Slots;
  /** Whether the components are the same for all values. */
  readonly isFixed: boolean;
  /** Returns the components for a set of values, after the same checks as at the definition. */
  layout(values: A2uiSlotValues<Slots>): readonly A2uiComponentNode[];
}

/** Tells whether a renderer with the given catalogs can show a screen. */
export function isScreenAvailable(
  screen: A2uiScreen,
  catalogs: readonly A2uiCatalogDefinition[],
): boolean {
  const active = new Set(catalogs.map(({ catalogId }) => catalogId));
  return screen.catalogs.every(({ catalogId }) => active.has(catalogId));
}
