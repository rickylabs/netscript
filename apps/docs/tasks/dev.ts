/** Serve the documentation while you write. A change to a page needs a new start. */
import { createServer } from 'vite';
import { APP_ROOT, writeSite } from './app.ts';

await writeSite();
const server = await createServer({ root: APP_ROOT });
await server.listen();
server.printUrls();
