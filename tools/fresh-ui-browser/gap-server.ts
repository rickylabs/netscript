/** Local-only browser fixture server; Playwright owns its process lifecycle. */
import { SOURCE_STYLE_HEADER } from '../../packages/fresh-ui/tests/contracts/styles.ts';
import { registeredBrowserStyles } from './gap-style-adapters.ts';
import { linkedPage } from './gap-linked-pages.ts';
import type { PresetPage } from './gap-preset-build.ts';
const base = new URL('../../', import.meta.url);
// Every registered source style resolves to its own CSS and fixture bundle; the request header
// selects one, and a missing or unknown style is refused instead of falling back to Utility.
const styles = new Map<string, { readonly css: string; readonly bundle: string }>();
for (const { id, adapter } of registeredBrowserStyles()) {
  const files = [...adapter.themeFiles];
  const components: string[] = [];
  for await (
    const entry of Deno.readDir(new URL(`packages/fresh-ui/${adapter.componentDir}`, base))
  ) {
    if (entry.name.endsWith('.css')) components.push(`${adapter.componentDir}${entry.name}`);
  }
  files.push(...components, ...adapter.supportFiles);
  const css = (await Promise.all(
    files.map((file) => Deno.readTextFile(new URL(`packages/fresh-ui/${file}`, base))),
  ))
    .join('\n').replace(/@import\s+[^;]+;/g, '');
  const bundle = await Deno.readTextFile(new URL(`./${adapter.bundle}`, import.meta.url));
  styles.set(id, { css, bundle });
}
// Server-rendered foundations page (gap-ssr.tsx): `?ssr=1` serves it for island hydration, and
// `&hydrate=off` omits the script so tests observe the page before any island hydrates.
const foundationsSsr = await Deno.readTextFile(
  new URL('./test-results/foundations-ssr.html', import.meta.url),
);
async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const shell = await Deno.readTextFile(new URL('./test-results/gap-shell.html', import.meta.url));
const ai = await Deno.readTextFile(new URL('./test-results/gap-ai.html', import.meta.url));
const aiInteraction = await Deno.readTextFile(
  new URL('./test-results/gap-ai-interaction.html', import.meta.url),
);
const docsNavigation = await Deno.readTextFile(
  new URL('./test-results/gap-docs-navigation.html', import.meta.url),
);
const insetDocs = await Deno.readTextFile(
  new URL('./test-results/gap-docs-inset.html', import.meta.url),
);
const docsComposition = await Deno.readTextFile(
  new URL('./test-results/gap-docs-composition.html', import.meta.url),
);
const docsCompositionShell = await Deno.readTextFile(
  new URL('./test-results/gap-docs-composition-shell.html', import.meta.url),
);
const desktopControls = await Deno.readTextFile(
  new URL('./test-results/gap-desktop-controls.html', import.meta.url),
);
const desktopLifecycle = await Deno.readTextFile(
  new URL('./test-results/gap-desktop-lifecycle.html', import.meta.url),
);
const cardCss = await Deno.readTextFile(
  new URL('packages/fresh-ui/registry/components/ui/card.css', base),
);
const presetPages: Readonly<Record<string, PresetPage>> = JSON.parse(
  await Deno.readTextFile(new URL('./test-results/preset-pages.json', import.meta.url)),
);
const server = Deno.serve({
  hostname: '127.0.0.1',
  port: Number(Deno.args[0] ?? '4187'),
  onListen: () => {},
}, async (request) => {
  const url = new URL(request.url);
  // Native tab ownership is independent of booting the full component fixture a second time, and
  // a browser-opened tab carries no style: this destination renders no style-specific content.
  if (url.pathname === '/data-table' && url.searchParams.get('destination') === 'linked') {
    return new Response(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Linked session destination</title></head><body><main><h1>Linked session destination</h1></main></body></html>',
      { headers: { 'content-type': 'text/html' } },
    );
  }
  // The browser asks for some of these itself, and then the header with the style is missing.
  const linked = await linkedPage(request);
  if (linked) return linked;
  const styleId = request.headers.get(SOURCE_STYLE_HEADER) ?? '';
  const style = styles.get(styleId);
  if (!style) {
    return new Response(
      `Unknown source style "${styleId}"; send ${SOURCE_STYLE_HEADER} with one of: ${
        [...styles.keys()].join(', ')
      }`,
      { status: 400, headers: { 'content-type': 'text/plain' } },
    );
  }
  const { bundle } = style;
  // A page can ask for another theme. It then gets the CSS that an app with this theme installs.
  const preset = presetPages[url.searchParams.get('preset') ?? ''];
  const { attributes, css } = preset ??
    { attributes: 'data-theme="studio" data-flavor="utility"', css: style.css };
  if (url.pathname === '/fixture.js') {
    return new Response(bundle, { headers: { 'content-type': 'text/javascript' } });
  }
  if (url.pathname === '/echo-secret-digest' && request.method === 'POST') {
    const fd = await request.formData();
    const raw = fd.get('webhook_secret');
    const action = fd.get('webhook_secret_action');
    const rawText = typeof raw === 'string' ? raw : '';
    const digest = await sha256Hex(rawText);
    const payload = JSON.stringify({
      action: typeof action === 'string' ? action : '',
      hasField: fd.has('webhook_secret'),
      digest,
    });
    return new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Echo digest</title></head><body><pre id="echo">${payload}</pre></body></html>`,
      { headers: { 'content-type': 'text/html; charset=utf-8' } },
    );
  }
  if (url.pathname === '/registered-card.css') {
    return new Response(cardCss, { headers: { 'content-type': 'text/css' } });
  }
  const ssr = url.searchParams.get('fixture') === 'foundations' &&
    url.searchParams.get('ssr') === '1';
  const desktop = ['/desktop-controls', '/desktop-controls-static'].includes(url.pathname);
  const lifecycle = url.pathname === '/desktop-lifecycle';
  const scheme = url.searchParams.get('scheme') === 'dark' ? 'dark' : 'light';
  const direction = url.searchParams.get('dir') === 'rtl' ? 'rtl' : 'ltr';
  const staticComposition = url.pathname === '/docs-composition-static';
  const compositionShell = url.pathname === '/docs-composition-shell';
  const staticInset = url.pathname === '/docs-navigation-inset-static';
  const staticDocsNavigation = url.pathname === '/docs-navigation-static';
  const staticAIInteraction = url.pathname === '/ai-interaction-static';
  const staticAI = url.pathname === '/ai-static';
  const staticShell = url.pathname === '/shell-static';
  const script = ssr && url.searchParams.get('hydrate') === 'off'
    ? ''
    : '<script type="module" src="/fixture.js"></script>';
  return new Response(
    `<!doctype html><html lang="en" ${attributes} data-scheme="${scheme}" dir="${direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Fresh UI gap fixtures</title><style>${css}\nbody{background:var(--ns-bg);color:var(--ns-fg);font-family:var(--ns-font-body);padding:${
      staticShell || staticInset || compositionShell ? '0' : '1rem'
    }}main>section{margin-block:2rem}main>section>*{margin-inline-end:1rem}</style></head><body>${
      ssr
        ? '<div id="app">' + foundationsSsr + '</div>'
        : desktop
        ? '<div id="app">' + desktopControls + '</div>'
        : lifecycle
        ? '<div id="app">' + desktopLifecycle + '</div>'
        : staticComposition
        ? docsComposition
        : compositionShell
        ? docsCompositionShell
        : staticInset
        ? insetDocs
        : staticDocsNavigation
        ? docsNavigation
        : staticShell
        ? shell
        : staticAI
        ? ai
        : staticAIInteraction
        ? aiInteraction
        : '<div id="app"></div>'
    }${script}</body></html>`,
    { headers: { 'content-type': 'text/html' } },
  );
});
Deno.addSignalListener('SIGTERM', () => {
  void server.shutdown();
});
