/**
 * Type-checked source stub for the generated AI interactive chat island.
 *
 * @module
 */

import { defineStub, type StubSource } from '@netscript/plugin/adapter';

/**
 * App-owned Fresh chat island. Lives under `islands/` so Fresh hydrates client hooks, posts
 * directly to `/api/ai/chat-stream` using the shared `{ message: { role: 'user', text } }`
 * contract, streams SSE `AgentChunk` frames without requiring a streams service at startup, and
 * renders replies through the app-owned `ChatMarkdown` component.
 */
export const chatIslandStub: StubSource<never> = defineStub({
  source:
    `/** App-owned AI chat island. Posts to /api/ai/chat-stream and renders streamed replies. */

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ChatMarkdown } from '../components/ui/chat-markdown.tsx';

/** Endpoint served by the app-owned routes/api/ai/chat-stream.ts handler. */
export const CHAT_STREAM_ENDPOINT = '/api/ai/chat-stream';

interface ChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

interface ChatStreamEvent {
  readonly type: string;
  readonly delta?: string;
  readonly error?: string;
  readonly message?: { readonly content?: unknown };
}

function parseSseEvent(block: string): ChatStreamEvent | null {
  const dataLines = block
    .split(/\\r?\\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart());
  if (dataLines.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(dataLines.join('\\n'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    return typeof record.type === 'string' ? (record as unknown as ChatStreamEvent) : null;
  } catch {
    return null;
  }
}

function extractErrorMessage(body: string, status: number): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'error' in parsed &&
      typeof (parsed as Record<string, unknown>).error === 'string'
    ) {
      return (parsed as Record<string, string>).error;
    }
  } catch {
    // Fall back to raw response body below.
  }
  const trimmed = body.trim();
  return trimmed.length > 0 ? trimmed : \`Chat request failed with HTTP \${status}.\`;
}

function renderMessage(message: ChatMessage): JSX.Element {
  return (
    <li key={message.id} class={\`ai-message ai-message--\${message.role}\`}>
      <ChatMarkdown>{message.content}</ChatMarkdown>
    </li>
  );
}

/** Interactive AI chat island hydrated by Fresh. */
export function ChatIsland(): JSX.Element {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function stop(): void {
    abortRef.current?.abort();
  }

  async function send(event: Event): Promise<void> {
    event.preventDefault();
    const text = input.trim();
    if (text.length === 0 || streaming) return;

    const userId = crypto.randomUUID();
    const assistantId = crypto.randomUUID();
    setInput('');
    setError(null);
    setMessages((prev) => [
      ...prev,
      { id: userId, role: 'user', content: text },
      { id: assistantId, role: 'assistant', content: '' },
    ]);

    const abort = new AbortController();
    abortRef.current = abort;
    setStreaming(true);

    const applyStreamEvent = (streamEvent: ChatStreamEvent): void => {
      if (streamEvent.type === 'text' && typeof streamEvent.delta === 'string') {
        const delta = streamEvent.delta;
        setMessages((prev) =>
          prev.map((message) =>
            message.id === assistantId ? { ...message, content: message.content + delta } : message
          )
        );
      } else if (
        streamEvent.type === 'message' &&
        typeof streamEvent.message?.content === 'string'
      ) {
        const content = streamEvent.message.content;
        setMessages((prev) =>
          prev.map((message) =>
            message.id === assistantId && message.content.length === 0
              ? { ...message, content }
              : message
          )
        );
      } else if (streamEvent.type === 'error' && typeof streamEvent.error === 'string') {
        setError(streamEvent.error);
      }
    };

    try {
      const response = await fetch(CHAT_STREAM_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
        },
        body: JSON.stringify({
          message: { role: 'user', text },
        }),
        signal: abort.signal,
      });

      if (!response.ok) {
        const failureBody = await response.text();
        setError(extractErrorMessage(failureBody, response.status));
        return;
      }

      const body = response.body;
      if (!body) {
        setError('Chat stream returned an empty response body.');
        return;
      }

      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          buffer += decoder.decode(next.value, { stream: true });
          const blocks = buffer.split(/\\r?\\n\\r?\\n/);
          buffer = blocks.pop() ?? '';
          for (const block of blocks) {
            const parsed = parseSseEvent(block);
            if (parsed) applyStreamEvent(parsed);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim().length > 0) {
          const parsed = parseSseEvent(buffer);
          if (parsed) applyStreamEvent(parsed);
        }
      } finally {
        reader.releaseLock();
      }
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === 'AbortError')) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      if (abortRef.current === abort) {
        abortRef.current = null;
      }
      setMessages((prev) =>
        prev.filter((message) => message.id !== assistantId || message.content.length > 0)
      );
      setStreaming(false);
    }
  }

  return (
    <section class='ai-chat'>
      <p>Each message starts a new conversation. Earlier messages stay on this page.</p>
      <ul class='ai-chat__log'>{messages.map(renderMessage)}</ul>
      {error ? <p class='ai-chat__error' role='alert'>{error}</p> : null}
      <form class='ai-chat__form' onSubmit={send}>
        <input
          value={input}
          onInput={(event) => setInput(event.currentTarget.value)}
          placeholder='Ask anything…'
        />
        <button type='submit' disabled={streaming}>Send</button>
        {streaming ? <button type='button' onClick={stop}>Stop</button> : null}
      </form>
    </section>
  );
}
`,
  tokens: [],
});
