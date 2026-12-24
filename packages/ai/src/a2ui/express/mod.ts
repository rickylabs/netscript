/**
 * @module @netscript/ai/a2ui/express
 *
 * Zero-runtime-dependency, browser-safe **A2UI Express v1.0** inference format parser, compiler,
 * decompiler, prompt generator, and streaming response engine with explicit `isFinal` truncation
 * detection (RFC 0014).
 *
 * @example Compile A2UI Express and stream chunks with explicit truncation safety
 * ```ts
 * import { compileExpress, openA2uiStream } from '@netscript/ai/a2ui/express';
 *
 * const messages = compileExpress(`
 *   surface("demo")
 *   root = Text($/greeting, variant="body")
 *   $/greeting = "Hello from A2UI Express"
 * `);
 * messages.length; // 1
 *
 * const stream = openA2uiStream();
 * stream.feed('Summary: <a2ui>root = Text("Ready")</a2ui>');
 * stream.close();
 * ```
 */

export {
  A2uiExpressError,
  type A2uiExpressErrorCategory,
  type A2uiExpressErrorDetails,
  type A2uiExpressPartialPart,
  ExpressCatalogError,
  ExpressForbiddenDatabindingError,
  ExpressIdCollisionError,
  ExpressValidationError,
  isA2uiExpressError,
  ParseError,
} from './domain/errors.ts';
export type {
  ExpressArrayNode,
  ExpressAssignmentNode,
  ExpressCallArgNode,
  ExpressCallNode,
  ExpressCheckNode,
  ExpressExpressionNode,
  ExpressExpressionStatementNode,
  ExpressLiteralNode,
  ExpressMapEntryNode,
  ExpressMapNode,
  ExpressPathNode,
  ExpressProgramNode,
  ExpressSpan,
  ExpressStatementNode,
  ExpressVariableNode,
} from './domain/ast.ts';
export { type ExpressToken, type ExpressTokenKind, tokenizeExpress } from './domain/lexer.ts';
export { parseExpressProgram } from './domain/parser.ts';
export { compileExpress, type CompileExpressOptions } from './application/compiler.ts';
export { decompileToExpress } from './application/decompiler.ts';
export {
  type A2uiPromptSnippetOptions,
  generateA2uiPromptSnippet,
} from './application/prompt-snippet.ts';
export { createDirectJsonInferenceFormat } from './application/direct-json.ts';
export { createExpressInferenceFormat } from './application/express-format.ts';
export { openA2uiStream, type OpenA2uiStreamOptions } from './application/stream.ts';
export type { A2uiInferenceFormat, A2uiInferenceFormatName } from '../inference/domain/format.ts';
export type {
  A2uiResponseStream,
  A2uiStreamErrorPart,
  A2uiStreamMessagesPart,
  A2uiStreamPart,
  A2uiStreamTextPart,
} from '../inference/application/stream.ts';
