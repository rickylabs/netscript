/** Serve the browser pages: server.tsx <folder> <port>. */
import { join } from '@std/path';
import { renderToString } from 'preact-render-to-string';
import { Page, pageOptions } from './page.tsx';

const [folder, port] = Deno.args;
const fonts = new URL('../../../../docs/site/assets/fonts/themes/', import.meta.url);
const files: Readonly<Record<string, readonly [file: string, type: string]>> = {
  '/client.js': ['client.js', 'text/javascript'],
  '/page.css': ['styles/page.css', 'text/css'],
};

Deno.serve({ hostname: '127.0.0.1', port: Number(port) }, async (request) => {
  const url = new URL(request.url);
  const asset = files[url.pathname];
  if (asset) {
    const [file, type] = asset;
    // Vite sets this value, and the package warns a developer only with it.
    const start = url.searchParams.has('development') ? 'import.meta.env = { DEV: true };\n' : '';
    return new Response(start + await Deno.readTextFile(join(folder, file)), {
      headers: { 'content-type': type },
    });
  }
  const [, font] = /^\/fonts\/([\w-]+\.woff2)$/.exec(url.pathname) ?? [];
  if (font) {
    return new Response(await Deno.readFile(new URL(font, fonts)), {
      headers: { 'content-type': 'font/woff2' },
    });
  }
  if (url.pathname !== '/') return new Response(null, { status: 404 });
  const { searchParams } = url;
  const html = renderToString(<Page {...pageOptions(url)} />);
  const script = searchParams.has('development') ? '/client.js?development' : '/client.js';
  return new Response(
    `<!doctype html><html lang="en" dir="${searchParams.get('dir') === 'rtl' ? 'rtl' : 'ltr'}" ` +
      `data-theme="${searchParams.get('theme') === 'dark' ? 'dark' : 'light'}">` +
      '<head><meta charset="utf-8"><title>Charts</title>' +
      '<meta name="viewport" content="width=device-width">' +
      `<link rel="stylesheet" href="/page.css"></head><body>${html}` +
      `<script type="module" src="${script}"></script></body></html>`,
    {
      headers: {
        'content-type': 'text/html',
        // The package needs inline styles for positions, and neither inline scripts nor sheets.
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'",
      },
    },
  );
});
