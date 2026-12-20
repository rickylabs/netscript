/** Serve the documentation while you write. A change to a page needs a new start. */
import { createServer } from 'vite';
import { assembleSite } from './assemble.ts';
import { APP_ROOT } from './app.ts';

await assembleSite();
const server = await createServer({ root: APP_ROOT });
await server.listen();
server.printUrls();
