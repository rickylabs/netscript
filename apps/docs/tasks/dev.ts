/** Refresh the captured search index, redirects, examples and agent files on startup. */
import { createServer } from 'vite';
import { join } from '@std/path';
import { APP_ROOT } from './app.ts';
import './build.ts';

const server = await createServer({ root: APP_ROOT, publicDir: join(APP_ROOT, 'dist') });
await server.listen();
server.printUrls();
