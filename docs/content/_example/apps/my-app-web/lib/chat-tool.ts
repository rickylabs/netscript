import { defineAiTool } from '@netscript/ai/tools';
import { createDurableStream, defineStreamSchema } from '@netscript/plugin-streams-core';
import { z } from 'zod';

const schema = defineStreamSchema({
  document: {
    schema: z.object({ id: z.string(), title: z.string() }),
    type: 'document',
    primaryKey: 'id',
  },
});
const stream = createDurableStream({ streamPath: '/chat/results', schema, producerId: 'chat' });
declare function findDocument(id: string): Promise<{ id: string; title: string }>;

const lookup = defineAiTool('lookup')
  .describe('Find a document by ID.')
  .parameters({ type: 'object', properties: { id: { type: 'string' } } })
  .input(z.object({ id: z.string() }))
  .server(async ({ id }) => {
    const document = await findDocument(id);
    const receipt = stream.upsert('document', document);
    const outcome = await receipt.completion;
    if (outcome.status !== 'delivered') throw new Error(outcome.status);
    return document;
  });

export { lookup };
