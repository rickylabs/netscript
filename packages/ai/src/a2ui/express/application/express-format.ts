/**
 * Express inference format: the model writes a compact call notation.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { stripMarkdownFences } from '../../inference/application/markdown-fences.ts';
import type { A2uiInferenceFormat } from '../../inference/domain/format.ts';
import { createExpressBlockScanner, isCompleteExpressSource } from '../domain/lexical-scan.ts';
import { compileExpress, type CompileExpressOptions } from './compiler.ts';
import { decompileToExpress } from './decompiler.ts';
import { generateA2uiPromptSnippet } from './prompt-snippet.ts';

/**
 * Create an {@link A2uiInferenceFormat} backed by A2UI Express v1.0.
 *
 * @param catalogs Catalogs that the format compiles against. The first one is the default.
 * @param options Default surface ID, default catalog and prefix of the call IDs.
 */
export function createExpressInferenceFormat(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: CompileExpressOptions = {},
): A2uiInferenceFormat {
  return {
    name: 'express',
    catalogs,
    compile: (source) => compileExpress(stripMarkdownFences(source), catalogs, options),
    promptSnippet: (examples) =>
      generateA2uiPromptSnippet(catalogs, { format: 'express', examples }),
    decompile: (messages) => decompileToExpress(messages, catalogs, options),
    isComplete: isCompleteExpressSource,
    createBlockScanner: createExpressBlockScanner,
  };
}
