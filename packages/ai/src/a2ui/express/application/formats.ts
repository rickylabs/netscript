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
import {
  assertWithinLimits,
  assertWritable,
} from '../../inference/application/decompile-checks.ts';
import { stripMarkdownFences } from '../../inference/application/markdown-fences.ts';
import { type A2uiInferenceFormat, stripBlockTags } from '../../inference/domain/format.ts';
import {
  createJsonBlockScanner,
  isCompleteJsonBlock,
  parseJsonBlock,
} from '../../inference/domain/json-block.ts';
import { ExpressValidationError, ParseError } from '../domain/errors.ts';
import { createExpressBlockScanner, isCompleteExpressSource } from '../domain/lexical-scan.ts';
import { unrepresentable } from '../domain/notation.ts';
import { compileExpress, type CompileExpressOptions } from './compiler.ts';
import { decompileToExpress } from './decompiler.ts';
import { writeA2uiPrompt } from './prompt-snippet.ts';

/** Options controlling {@link generateA2uiPromptSnippet}. */
export interface A2uiPromptSnippetOptions {
  /** Target inference format (`'express'` default for token efficiency, or `'direct-json'`). */
  readonly format?: 'express' | 'direct-json';
  /** Optional A2UI message examples translated into the target format. */
  readonly examples?: readonly (readonly AgentToRendererMessage[])[];
}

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
  const { defaultCatalogId } = options;
  const write = (messages: readonly AgentToRendererMessage[]): string =>
    decompileToExpress(messages, catalogs, options);
  return {
    name: 'express',
    catalogs,
    compile: (source) => compileExpress(stripMarkdownFences(source), catalogs, options),
    promptSnippet: (examples) =>
      writeA2uiPrompt(catalogs, { format: 'express', defaultCatalogId, examples, write }),
    decompile: write,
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

/** Limits of {@link compileDirectJson}. */
const LIMIT_CODES: ReadonlySet<string> = new Set(['A2UI_TOO_DEEP']);

function writeDirectJson(
  messages: readonly AgentToRendererMessage[],
  catalogs: readonly A2uiCatalogDefinition[],
  indent?: number,
): string {
  const reject = (subject: string) => unrepresentable(subject, 'Direct JSON');
  assertWritable(messages, reject);
  const source = JSON.stringify(messages, null, indent);
  assertWithinLimits(() => compileDirectJson(source, catalogs), LIMIT_CODES, reject);
  return source;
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
      writeA2uiPrompt(catalogs, {
        format: 'direct-json',
        examples,
        write: (messages) => writeDirectJson(messages, catalogs, 2),
      }),
    decompile: (messages) => writeDirectJson(messages, catalogs),
    isComplete: isCompleteJsonBlock,
    createBlockScanner: createJsonBlockScanner,
  };
}

/**
 * Generate a deterministic system-prompt instruction snippet describing active A2UI v1.0
 * catalogs, components, functions, and syntax rules for an LLM.
 */
export function generateA2uiPromptSnippet(
  catalogs: readonly A2uiCatalogDefinition[] = [BASIC_CATALOG_DEFINITION],
  options: A2uiPromptSnippetOptions = {},
): string {
  const createFormat = options.format === 'direct-json'
    ? createDirectJsonInferenceFormat
    : createExpressInferenceFormat;
  return createFormat(catalogs).promptSnippet(options.examples);
}
