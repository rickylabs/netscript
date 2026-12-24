/**
 * Reads a model response and raises the error classes of `@netscript/ai/a2ui/express`.
 *
 * @module
 */

import { BASIC_CATALOG_DEFINITION } from '../../domain/basic-catalog.ts';
import type { A2uiCatalogDefinition } from '../../domain/types.ts';
import {
  type A2uiResponseStream,
  createResponseStream,
  type OpenA2uiInferenceStreamOptions,
} from '../../inference/application/stream.ts';
import type { A2uiInferenceFormat } from '../../inference/domain/format.ts';
import { createExpressError } from '../domain/errors.ts';
import { createExpressInferenceFormat } from './express-format.ts';

/** Options for {@link openA2uiStream}. */
export interface OpenA2uiStreamOptions extends Omit<OpenA2uiInferenceStreamOptions, 'format'> {
  /** Format of the blocks. The default is Express. */
  readonly format?: A2uiInferenceFormat;
  /** Active catalogs used when `format` is omitted (defaults to Express + Basic Catalog). */
  readonly catalogs?: readonly A2uiCatalogDefinition[];
}

/**
 * Open an incremental A2UI streaming response parser, by default for Express.
 *
 * A stream that closes inside a block throws or emits a {@link ParseError} with `truncated: true`.
 *
 * @example Read a response in two chunks
 * ```ts
 * import { openA2uiStream } from '@netscript/ai/a2ui/express';
 *
 * const stream = openA2uiStream();
 * stream.feed('Summary: <a2ui>root = Te');
 * const parts = stream.feed('xt("Ready")</a2ui>');
 * parts[0]?.type; // "a2ui"
 * stream.close();
 * ```
 */
export function openA2uiStream(options: OpenA2uiStreamOptions = {}): A2uiResponseStream {
  const { catalogs = [BASIC_CATALOG_DEFINITION], ...rest } = options;
  const format = options.format ?? createExpressInferenceFormat(catalogs);
  return createResponseStream({ ...rest, format }, createExpressError);
}
