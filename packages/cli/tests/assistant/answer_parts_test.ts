/** The page shows what the worker writes: both sides of the live answer together. */
import { assertEquals } from '@std/assert';
import { renderAssistant } from './rendered-assistant.ts';

interface Chunk {
  readonly type: string;
}
interface Writer {
  createStreamEmitter(turnId: string, emit: (chunk: Chunk) => void): {
    start(): void;
    chunk(chunk: unknown): void;
    end(): void;
  };
}
interface Page {
  addChunk(parts: Record<string, unknown>[], chunk: Chunk): void;
}

Deno.test('the page builds the answer from the events of the worker', async () => {
  await using assistant = await renderAssistant();
  const { createStreamEmitter } = await assistant.load<Writer>('ai/stream.ts');
  const { addChunk } = await assistant.load<Page>('apps/web/lib/answer-parts.ts');
  const parts: Record<string, unknown>[] = [];
  const open = () => createStreamEmitter('turn-1', (chunk) => addChunk(parts, chunk));
  const search = { id: 'call-1', name: 'search_notes', arguments: '{"query":"launch"}' };

  const first = open();
  first.start();
  first.chunk({ type: 'text', delta: 'I look ' });
  first.chunk({ type: 'text', delta: 'for it.' });
  first.chunk({ type: 'tool-call', toolCall: search });
  const tool = { type: 'tool-call', id: 'call-1', title: 'Search notes' };
  assertEquals(parts, [{ type: 'text', text: 'I look for it.' }, { ...tool, state: 'running' }]);

  first.chunk({
    type: 'tool-result',
    result: { toolCallId: 'call-1', state: 'ok', content: '[]' },
  });
  first.chunk({ type: 'text', delta: 'Nothing found.' });
  assertEquals(parts, [
    { type: 'text', text: 'I look for it.' },
    { ...tool, state: 'done' },
    { type: 'text', text: 'Nothing found.' },
  ]);

  // The worker stopped without an end, and another one starts the answer again.
  const second = open();
  second.start();
  second.chunk({ type: 'text', delta: 'Nothing found.' });
  second.end();
  assertEquals(parts, [{ type: 'text', text: 'Nothing found.' }]);
});
