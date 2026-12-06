/**
 * Type-checked source stub for the generated AI interactive chat island.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/**
 * App-owned Fresh chat island. Lives under `islands/` so Fresh hydrates client hooks, consumes
 * `@netscript/fresh/ai`, streams through `/api/ai/chat-stream`, and renders assistant replies
 * through the app-owned `ChatMarkdown` component.
 */
export const chatIslandStub: StubSource<never> = defineStub({
  source: `/** App-owned AI chat island. Streams from /api/ai/chat-stream and renders replies. */

import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  createNetScriptChatConnection,
  type NetScriptChatMessage,
  type NetScriptChatSnapshot,
  projectChatSnapshot,
} from '@netscript/fresh/ai';
import { ChatMarkdown } from '../components/ui/chat-markdown.tsx';

const connection = createNetScriptChatConnection({
  target: { sessionId: 'default' },
  streamPath: '/api/ai/chat-stream',
});

function renderMessage(message: NetScriptChatMessage): JSX.Element {
  return (
    <li key={message.id} class={\`ai-message ai-message--\${message.role}\`}>
      <ChatMarkdown>{message.content}</ChatMarkdown>
    </li>
  );
}

/** Interactive AI chat island hydrated by Fresh. */
export function ChatIsland(): JSX.Element {
  const [input, setInput] = useState('');
  const [snapshot, setSnapshot] = useState<Pick<NetScriptChatSnapshot, 'messages' | 'renderParts'>>(
    () => projectChatSnapshot([]),
  );
  const [streaming, setStreaming] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    const chunks: unknown[] = [];
    void (async () => {
      setStreaming(true);
      try {
        for await (const chunk of connection.subscribe(abort.signal)) {
          chunks.push(chunk);
          setSnapshot(projectChatSnapshot(chunks));
        }
      } finally {
        setStreaming(false);
      }
    })();
    return () => abort.abort();
  }, []);

  async function send(event: Event): Promise<void> {
    event.preventDefault();
    const text = input.trim();
    if (text.length === 0) return;
    setInput('');
    await connection.send([{ id: crypto.randomUUID(), role: 'user', content: text }]);
  }

  return (
    <section class='ai-chat'>
      <ul class='ai-chat__log'>{snapshot.messages.map(renderMessage)}</ul>
      <form class='ai-chat__form' onSubmit={send}>
        <input
          value={input}
          onInput={(event) => setInput(event.currentTarget.value)}
          placeholder='Ask anything…'
        />
        <button type='submit' disabled={streaming}>Send</button>
        {streaming ? <button type='button' onClick={() => connection.stop()}>Stop</button> : null}
      </form>
    </section>
  );
}
`,
  tokens: [],
});
