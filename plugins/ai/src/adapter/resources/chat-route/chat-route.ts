/** AI chat-route multi-artifact frontend starter scaffolder.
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
import { chatIslandStub } from './chat-island.stub.ts';
import { chatMarkdownStub } from './chat-markdown.stub.ts';
import { chatRouteStub } from './chat-route.stub.ts';
import { chatStreamRouteStub } from './chat-stream-route.stub.ts';

/** Input accepted by the chat-route starter scaffolder (fixed content). */
export type ChatRouteInput = Record<string, never>;

/** Canonical chat-route input emitted during AI install and `plugin resource add`. */
export const DEFAULT_CHAT_ROUTE_INPUT: ChatRouteInput = {};

function resolveStarterPath(
  context: ItemScaffoldContext | undefined,
  appRelativePath: string,
): string {
  return context?.target
    ? resolveAppTargetPath(context.target, appRelativePath)
    : `ai/${appRelativePath}`;
}

/**
 * Emits the app-owned multi-artifact AI chat starter:
 * - `routes/chat.tsx` — thin server-rendered Fresh route mounting `ChatIsland`
 * - `islands/ChatIsland.tsx` — hydrated interactive chat island streaming from `/api/ai/chat-stream`
 * - `routes/api/ai/chat-stream.ts` — in-process POST API route running the workspace agent loop
 * - `components/ui/chat-markdown.tsx` — self-contained app-owned Markdown renderer
 *
 * When invoked with an `AppTarget`, every artifact lands under `<target.app>/...` (or the root
 * when `target.app === '.'`). Without a target, the same byte-identical set lands under `ai/...`.
 */
export const chatRouteScaffolder: ItemScaffolder<ChatRouteInput> = {
  name: 'chat-route',
  emit(_input: ChatRouteInput, context?: ItemScaffoldContext): readonly ScaffoldArtifact[] {
    return [
      textArtifact(
        resolveStarterPath(context, 'routes/chat.tsx'),
        substituteTokens(chatRouteStub, {}),
      ),
      textArtifact(
        resolveStarterPath(context, 'islands/ChatIsland.tsx'),
        substituteTokens(chatIslandStub, {}),
      ),
      textArtifact(
        resolveStarterPath(context, 'routes/api/ai/chat-stream.ts'),
        substituteTokens(chatStreamRouteStub, {}),
      ),
      textArtifact(
        resolveStarterPath(context, 'components/ui/chat-markdown.tsx'),
        substituteTokens(chatMarkdownStub, {}),
      ),
    ];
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
