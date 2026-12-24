/**
 * Checks that every decompiler makes, so that its format can read what it writes.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isMessageTooDeep } from '../../domain/schema/guards.ts';
import { type A2uiInferenceError, isA2uiInferenceError } from '../domain/errors.ts';
import { findNonJson } from '../domain/json-block.ts';

/** Creates the error of a format for something that it has no notation for. */
export type UnrepresentableFactory = (subject: string) => A2uiInferenceError;

const TOO_LARGE = 'A message of this size or depth';

/** Rejects messages that no source can say: nested too deep, or with a value that JSON has not. */
export function assertWritable(
  messages: readonly AgentToRendererMessage[],
  unrepresentable: UnrepresentableFactory,
): void {
  if (messages.some(isMessageTooDeep)) throw unrepresentable(TOO_LARGE);
  const found = findNonJson(messages);
  if (found !== undefined) throw unrepresentable(found);
}

/**
 * Rejects a source that goes past a limit of its compiler. Messages can be larger than anything that
 * a source may stand for. Messages that break another rule keep their source.
 */
export function assertWithinLimits(
  compile: () => unknown,
  limitCodes: ReadonlySet<string>,
  unrepresentable: UnrepresentableFactory,
): void {
  try {
    compile();
  } catch (error) {
    if (!isA2uiInferenceError(error) || !limitCodes.has(error.code)) return;
    throw unrepresentable(TOO_LARGE);
  }
}
