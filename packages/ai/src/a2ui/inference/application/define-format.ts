/**
 * Creates an inference format that an application supplies.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { A2uiInferenceError } from '../domain/errors.ts';
import type { A2uiInferenceFormat } from '../domain/format.ts';
import { assertClosedCatalogMessages } from './assert-messages.ts';

const NAME_PATTERN = /^[a-z][a-z0-9]*(?:[-.][a-z0-9]+)*$/;
const BUILT_IN_NAMES: ReadonlySet<string> = new Set([
  'express',
  'direct-json',
  'decision-model',
  'elemental',
]);

/**
 * Defines an inference format of an application.
 *
 * The result of `compile` passes the same checks as a built-in format: unknown components,
 * properties and functions, forbidden bindings, prototype keys and secrets are errors.
 *
 * @throws {A2uiInferenceError} When the name is reserved or not in kebab case, or when there is no
 * catalog.
 * @example A format in which the model writes one line of text
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { defineA2uiInferenceFormat } from '@netscript/ai/a2ui/inference';
 *
 * const line = defineA2uiInferenceFormat({
 *   name: 'acme-line',
 *   catalogs: [BASIC_CATALOG_DEFINITION],
 *   compile: (source) => [{
 *     version: '1.0',
 *     createSurface: {
 *       surfaceId: 'line',
 *       catalogId: A2UI_BASIC_CATALOG_ID,
 *       components: [{ id: 'root', component: 'Text', text: source.trim() }],
 *     },
 *   }],
 *   promptSnippet: () => 'Write one line of text between <a2ui> and </a2ui>.',
 * });
 * line.compile('Hello').length; // 1
 * ```
 */
export function defineA2uiInferenceFormat(format: A2uiInferenceFormat): A2uiInferenceFormat {
  const { name, catalogs } = format;
  if (!NAME_PATTERN.test(name)) {
    throw new A2uiInferenceError(
      'validation',
      'The name of an inference format needs lowercase letters and digits, separated by "-" or ".".',
      { code: 'A2UI_FORMAT_NAME_INVALID' },
    );
  }
  if (BUILT_IN_NAMES.has(name)) {
    throw new A2uiInferenceError('validation', `The format name "${name}" is reserved.`, {
      code: 'A2UI_FORMAT_NAME_RESERVED',
    });
  }
  if (catalogs.length === 0) {
    throw new A2uiInferenceError('catalog', `The format "${name}" needs at least one catalog.`, {
      code: 'A2UI_FORMAT_NO_CATALOG',
    });
  }
  return {
    name,
    catalogs,
    compile(source): readonly AgentToRendererMessage[] {
      const messages = format.compile(source);
      assertClosedCatalogMessages(messages, catalogs);
      return messages;
    },
    promptSnippet: (examples) => format.promptSnippet(examples),
    ...(format.decompile ? { decompile: (messages) => format.decompile!(messages) } : {}),
    ...(format.isComplete ? { isComplete: (source) => format.isComplete!(source) } : {}),
    ...(format.createBlockScanner
      ? { createBlockScanner: () => format.createBlockScanner!() }
      : {}),
  };
}
