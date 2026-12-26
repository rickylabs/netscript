/**
 * The Elemental format for the inference port.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { stripMarkdownFences } from '../../inference/application/markdown-fences.ts';
import { type A2uiInferenceFormat, stripBlockTags } from '../../inference/domain/format.ts';
import { createElementalBlockScanner } from '../domain/block-scan.ts';
import { isUnclosedError, parseMarkup } from '../domain/markup.ts';
import { compileElemental, type CompileElementalOptions } from './compiler.ts';
import { decompileToElemental } from './decompiler.ts';
import { writeElementalPrompt } from './prompt-snippet.ts';

/** Tells whether every element, tag, value and comment of a document is closed. */
function isCompleteDocument(source: string): boolean {
  try {
    parseMarkup(stripBlockTags(source));
    return true;
  } catch (error) {
    return !isUnclosedError(error);
  }
}

/**
 * Creates the Elemental format for a list of catalogs.
 *
 * @experimental It follows a proposal for A2UI. A release may change or remove it.
 * @param catalogs Catalogs that the format compiles against. The first one is the default.
 * @param options Default surface, default catalog and start of the call IDs.
 * @example Read a response that has an Elemental block
 * ```ts
 * import { createElementalInferenceFormat } from '@netscript/ai/a2ui/elemental';
 * import { openA2uiInferenceStream } from '@netscript/ai/a2ui/inference';
 *
 * const stream = openA2uiInferenceStream({ format: createElementalInferenceFormat() });
 * stream.feed('<a2ui><body id="note"><ui-text id="root" text="Saved" />');
 * const parts = stream.feed('</body></a2ui>');
 * parts[0]?.type; // "a2ui"
 * stream.close();
 * ```
 */
export function createElementalInferenceFormat(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: CompileElementalOptions = {},
): A2uiInferenceFormat {
  return {
    name: 'elemental',
    catalogs,
    compile: (source) => compileElemental(stripMarkdownFences(source), catalogs, options),
    promptSnippet: (examples) => writeElementalPrompt(catalogs, options, examples),
    decompile: (messages) => decompileToElemental(messages, catalogs, options),
    isComplete: isCompleteDocument,
    createBlockScanner: createElementalBlockScanner,
  };
}
