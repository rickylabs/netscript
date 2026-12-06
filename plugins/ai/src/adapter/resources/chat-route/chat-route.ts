/** AI chat island scaffolder.
 *
 * @module
 */

import {
  type ItemScaffoldContext,
  type ItemScaffolder,
  type PluginResource,
  resolveAppTargetPath,
  type ScaffoldArtifact,
  substituteTokens,
  textArtifact,
} from '@netscript/plugin/adapter';
import { chatRouteStub } from './chat-route.stub.ts';

/** Input accepted by the chat island scaffolder (fixed content). */
export type ChatRouteInput = Record<string, never>;

/** Canonical chat island input emitted during AI install. */
export const DEFAULT_CHAT_ROUTE_INPUT: ChatRouteInput = {};

/**
 * Emits the app-owned TanStack-backed chat island.
 *
 * When invoked with an `AppTarget`, the route lands under `<target.app>/routes/chat.tsx`
 * (or `routes/chat.tsx` when `target.app === '.'`). Without a target, it preserves the
 * legacy `ai/routes/chat.tsx` workspace path.
 */
export const chatRouteScaffolder: ItemScaffolder<ChatRouteInput> = {
  name: 'chat-route',
  emit(_input: ChatRouteInput, context?: ItemScaffoldContext): readonly ScaffoldArtifact[] {
    const path = context?.target
      ? resolveAppTargetPath(context.target, 'routes/chat.tsx')
      : 'ai/routes/chat.tsx';
    return [textArtifact(path, substituteTokens(chatRouteStub, {}))];
  },
};

/** Frontend starter resource exposing `chatRouteScaffolder` for app-targeted additions. */
export const chatRouteResource: PluginResource<ChatRouteInput> = {
  name: 'chat-route',
  target: 'frontend',
  requiredProcedures: ['chat'],
  scaffolder: chatRouteScaffolder,
  defaultInput: DEFAULT_CHAT_ROUTE_INPUT,
  parseInput: () => DEFAULT_CHAT_ROUTE_INPUT,
};
