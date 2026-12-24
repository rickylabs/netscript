/**
 * The two formats of this entry: the call notation of Express, and Direct JSON, in which the model
 * writes the A2UI wire messages themselves.
 *
 * @module
 */

import { checkMessageDepth, findCatalogViolation } from '../../application/catalog-check.ts';
import { describeIssue } from '../../domain/schema/safe-text.ts';
import { parseAgentToRendererMessage } from '../../domain/agent-message-schema.ts';
import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { AgentToRendererMessage } from '../../domain/messages.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import { stripMarkdownFences } from '../../inference/application/markdown-fences.ts';
import { type A2uiInferenceFormat, stripBlockTags } from '../../inference/domain/format.ts';
import {
  createJsonBlockScanner,
  isCompleteJsonBlock,
  parseJsonBlock,
} from '../../inference/domain/json-block.ts';
import { ExpressValidationError, ParseError } from '../domain/errors.ts';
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

function compileDirectJson(
  source: string,
  catalogs: readonly A2uiCatalogDefinition[],
): readonly AgentToRendererMessage[] {
  const json = parseJsonBlock(stripMarkdownFences(stripBlockTags(source)));
  if (!json.ok) {
    throw new ParseError('The Direct JSON block is not valid JSON.', {
      code: 'A2UI_DIRECT_JSON_PARSE_ERROR',
      ...json.position,
    });
  }
  const items = Array.isArray(json.value) ? json.value : [json.value];
  const tooDeep = items.map(checkMessageDepth).find((found) => found !== undefined);
  if (tooDeep) throw new ExpressValidationError(tooDeep.message, { code: tooDeep.code });
  const messages = items.map((item: unknown) => {
    const parsed = parseAgentToRendererMessage(item);
    if (parsed.ok) return parsed.value;
    throw new ExpressValidationError(
      `Invalid A2UI v1.0 message: ${describeIssue(parsed.issues)}`,
      { code: 'A2UI_DIRECT_JSON_VALIDATION_ERROR' },
    );
  });
  const violation = findCatalogViolation(messages, catalogs);
  if (violation) throw new ExpressValidationError(violation.message, { code: violation.code });
  return messages;
}

/** Create an {@link A2uiInferenceFormat} backed by Direct JSON (`AgentToRendererMessage[]`). */
export function createDirectJsonInferenceFormat(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
): A2uiInferenceFormat {
  return {
    name: 'direct-json',
    catalogs,
    compile: (source) => compileDirectJson(source, catalogs),
    promptSnippet: (examples) =>
      generateA2uiPromptSnippet(catalogs, { format: 'direct-json', examples }),
    decompile: (messages) => JSON.stringify(messages),
    isComplete: isCompleteJsonBlock,
    createBlockScanner: createJsonBlockScanner,
  };
}
