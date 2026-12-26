/**
 * Public form of the checks that every inference format shares.
 *
 * @module
 */

import { findCatalogViolation } from '../../application/catalog-check.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { A2uiInferenceError } from '../domain/errors.ts';

/** Options of {@link assertClosedCatalogMessages}. */
export interface AssertClosedCatalogMessagesOptions {
  /**
   * Catalog IDs of surfaces that exist already, by surface ID.
   *
   * An update does not say which catalog its surface has. Without an entry here, a component of an
   * update has to satisfy at least one catalog that declares its name.
   */
  readonly surfaceCatalogs?: ReadonlyMap<string, string>;
}

/**
 * Throws when a message uses something that the catalogs do not declare or allow.
 *
 * The check covers components, properties, functions, arguments, data bindings, actions, the
 * functions that an agent may call on a renderer, prototype keys and secrets. The error names the
 * component and the property, and never repeats a value.
 *
 * @throws {A2uiInferenceError} With the category `validation`.
 * @example Reject an undeclared property
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { assertClosedCatalogMessages } from '@netscript/ai/a2ui/inference';
 *
 * assertClosedCatalogMessages([{
 *   version: '1.0',
 *   createSurface: {
 *     surfaceId: 'greeting',
 *     catalogId: A2UI_BASIC_CATALOG_ID,
 *     components: [{ id: 'root', component: 'Text', text: 'Hello' }],
 *   },
 * }], [BASIC_CATALOG_DEFINITION]);
 * ```
 */
export function assertClosedCatalogMessages(
  messages: readonly AgentToRendererMessage[],
  catalogs: readonly A2uiCatalogDefinition[],
  { surfaceCatalogs }: AssertClosedCatalogMessagesOptions = {},
): void {
  const found = findCatalogViolation(messages, catalogs, {
    surfaceCatalogId: (surfaceId) => surfaceCatalogs?.get(surfaceId),
  });
  if (found) throw new A2uiInferenceError('validation', found.message, { code: found.code });
}
