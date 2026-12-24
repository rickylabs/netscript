/**
 * Checks that every decompiler makes, so that its format can read what it writes.
 *
 * @module
 */

import type { AgentToRendererMessage } from '../../domain/messages.ts';
import { isMessageTooDeep } from '../../domain/schema/guards.ts';
import { type A2uiInferenceError, isA2uiInferenceError } from '../domain/errors.ts';
import { findNonJson, withoutAbsentKeys } from '../domain/json-block.ts';

/** Creates the error of a format for something that it has no notation for. */
export type UnrepresentableFactory = (subject: string) => A2uiInferenceError;

const TOO_LARGE = 'A message of this size or depth';

/** Gives a message its value: a write without one deletes, and a function may return nothing. */
function withValue(message: AgentToRendererMessage): AgentToRendererMessage {
  if ('updateDataModel' in message) {
    const { updateDataModel } = message;
    return updateDataModel.value === undefined
      ? { ...message, updateDataModel: { ...updateDataModel, value: null } }
      : message;
  }
  if (!('agentFunctionResponse' in message)) return message;
  const { functionCallId, value, error } = message.agentFunctionResponse;
  return value === undefined && error === undefined
    ? { ...message, agentFunctionResponse: { functionCallId, value: null } }
    : message;
}

/**
 * Returns the messages as plain JSON data: without the keys that have no value, and with `null`
 * where a message has to say its value.
 *
 * Rejects messages that no source can say: nested too deep, or with a value that JSON does not have.
 */
export function toWritableMessages(
  messages: readonly AgentToRendererMessage[],
  unrepresentable: UnrepresentableFactory,
): readonly AgentToRendererMessage[] {
  if (messages.some(isMessageTooDeep)) throw unrepresentable(TOO_LARGE);
  const found = findNonJson(messages);
  if (found !== undefined) throw unrepresentable(found);
  return (withoutAbsentKeys(messages) as readonly AgentToRendererMessage[]).map(withValue);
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
