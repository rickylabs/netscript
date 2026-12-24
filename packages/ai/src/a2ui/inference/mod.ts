/**
 * @module @netscript/ai/a2ui/inference
 *
 * The contract of an A2UI **inference format**, the notation in which a model writes a screen, and
 * what every format shares: the response stream, the catalog checks and the error class.
 *
 * The formats have entries of their own, such as `@netscript/ai/a2ui/express`. An application
 * supplies another one with {@link defineA2uiInferenceFormat}. This entry has no runtime dependency
 * and runs in a browser.
 *
 * @example Read a response in a format of your own
 * ```ts
 * import { A2UI_BASIC_CATALOG_ID, BASIC_CATALOG_DEFINITION } from '@netscript/ai/a2ui';
 * import { defineA2uiInferenceFormat, openA2uiInferenceStream } from '@netscript/ai/a2ui/inference';
 *
 * const format = defineA2uiInferenceFormat({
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
 *
 * const stream = openA2uiInferenceStream({ format });
 * stream.feed('Here you go: <a2ui>Ready</a2ui>');
 * stream.close();
 * stream.store.getSurface('line')?.isRootReady; // true
 * ```
 */

export {
  A2uiInferenceError,
  type A2uiInferenceErrorCategory,
  type A2uiInferenceErrorDetails,
  type A2uiInferencePartialPart,
  isA2uiInferenceError,
} from './domain/errors.ts';
export {
  A2UI_BLOCK_CLOSE_TAG,
  A2UI_BLOCK_OPEN_TAG,
  type A2uiBlockScanner,
  type A2uiInferenceFormat,
  type A2uiInferenceFormatFactory,
  type A2uiInferenceFormatName,
} from './domain/format.ts';
export {
  assertClosedCatalogMessages,
  type AssertClosedCatalogMessagesOptions,
} from './application/assert-messages.ts';
export { defineA2uiInferenceFormat } from './application/define-format.ts';
export {
  A2UI_MAX_BLOCK_LENGTH,
  type A2uiResponseStream,
  type A2uiStreamErrorPart,
  type A2uiStreamMessagesPart,
  type A2uiStreamPart,
  type A2uiStreamTextPart,
  openA2uiInferenceStream,
  type OpenA2uiInferenceStreamOptions,
} from './application/stream.ts';
