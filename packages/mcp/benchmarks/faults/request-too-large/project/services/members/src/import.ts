import { os } from '@orpc/server';
import { createService } from '@netscript/service';
import { z } from 'zod';

const router = { import: os.input(z.string()).handler(({ input }) => input.length) };
const app = createService(router, { name: 'members' })
  .withBodyLimit({ maxBytes: 1024 * 1024 })
  .withRPC()
  .build();

const response = await app.fetch(
  new Request('http://members/api/rpc/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ json: 'x'.repeat(2 * 1024 * 1024) }),
  }),
);
console.log(response.status, await response.text());
