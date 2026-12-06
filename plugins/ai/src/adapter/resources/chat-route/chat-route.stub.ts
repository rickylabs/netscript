/**
 * Type-checked source stub for the thin Fresh chat page route wrapper.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/**
 * Thin server-rendered Fresh route wrapper that mounts the hydrated `ChatIsland`.
 *
 * Keeps hooks out of `routes/` so Fresh 2 server-renders the page shell and hydrates the
 * interactive client island under `islands/ChatIsland.tsx`.
 */
export const chatRouteStub: StubSource<never> = defineStub({
  source: `/** App-owned AI chat route. Renders the hydrated ChatIsland. */

import type { JSX } from 'preact';
import { ChatIsland } from '../islands/ChatIsland.tsx';

/** Server-rendered AI chat page route. */
export default function ChatPage(): JSX.Element {
  return (
    <main class='ai-chat-page'>
      <ChatIsland />
    </main>
  );
}
`,
  tokens: [],
});
