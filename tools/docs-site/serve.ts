/**
 * Serve the built docs under their real deployment prefix for browser acceptance tests.
 *
 * `--port` sets the port, `--root` another folder than the Lume site, and `--base` its prefix.
 */
import { pathToFileURL } from 'node:url';

const types: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css',
  js: 'text/javascript',
  json: 'application/json',
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
  woff2: 'font/woff2',
  wasm: 'application/wasm',
};
export function serveDocs(root: URL, base: string, port = 0): Deno.HttpServer<Deno.NetAddr> {
  return Deno.serve({ hostname: '127.0.0.1', port }, async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(base)) return new Response('Not found', { status: 404 });
    let path: string;
    try {
      path = decodeURIComponent(url.pathname.slice(base.length));
    } catch {
      return new Response('Invalid path', { status: 400 });
    }
    if (path.startsWith('/') || path.split('/').includes('..') || /[\\:]/.test(path)) {
      return new Response('Invalid path', { status: 400 });
    }
    if (!path || path.endsWith('/')) path += 'index.html';
    try {
      const file = await Deno.open(new URL(path, root), { read: true });
      const type = types[path.split('.').pop() ?? ''] ?? 'application/octet-stream';
      return new Response(file.readable, {
        headers: { 'content-type': type, 'cache-control': 'no-store' },
      });
    } catch (error) {
      if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.IsADirectory) {
        return new Response('Not found', { status: 404 });
      }
      throw error;
    }
  });
}
if (import.meta.main) {
  const option = (name: string): string | undefined => {
    const index = Deno.args.indexOf(name);
    return index < 0 ? undefined : Deno.args[index + 1];
  };
  const rootPath = option('--root');
  const root = rootPath
    ? new URL(`${pathToFileURL(Deno.realPathSync(rootPath)).href}/`)
    : new URL('../../docs/site/_site/', import.meta.url);
  const base = option('--base') ?? '/netscript/';
  const port = Number(option('--port') ?? 4179);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid docs preview port');
  }
  serveDocs(root, base, port);
}
