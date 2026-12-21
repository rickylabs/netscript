/** Parse the two output directories with the pinned HTML parser. No compiler records are read. */
import { DOMParser } from 'lume/deps/dom.ts';
import { join } from 'node:path';
import type { Page, Pages } from '../../../tools/docs-site/parity/articles.ts';
import { filesUnder, route } from '../../../tools/docs-site/parity/files.ts';

export function parsePage(html: string): Page {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const page: Page = {
    ids: [...doc.querySelectorAll('[id]')].map((e) => e.id),
    links: [],
    switches: [],
  };
  const refresh = doc.querySelector('meta[http-equiv="refresh"]');
  if (refresh) {
    page.redirect = refresh.getAttribute('content')?.split(/;\s*url=/i)[1];
    if (!page.redirect) throw new Error('Invalid redirect ' + refresh.outerHTML);
    page.links.push(page.redirect);
  }
  const attrs = ['href', 'src', 'action', 'poster', 'data-preview-url'];
  for (const element of doc.querySelectorAll(attrs.map((a) => '[' + a + ']').join(','))) {
    for (const name of attrs) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      const channel = element.getAttribute('data-channel-link');
      if (
        name === 'href' && channel && ['stable', 'canary', 'next'].includes(channel) &&
        element.getAttribute('data-channel-mount') ===
          '/netscript/' + (channel === 'stable' ? '' : channel + '/') &&
        value === 'https://rickylabs.github.io' + element.getAttribute('data-channel-mount')
      ) page.switches.push(value);
      else page.links.push(value);
    }
  }
  const article = doc.querySelector('article.ns-prose');
  if (!article) return page;
  const tokens: string[][] = [];
  const prose = (value: string) => value.replace(/[\t\n\r ]+/g, ' ').trim();
  for (
    const e of article.querySelectorAll(
      'button[data-code-copy], .ns-code__copy, .ns-heading-anchor, script, style',
    )
  ) e.remove();
  // Retain all text, even in a custom layout. Inline syntax spans carry no semantics.
  const containers =
    'p,ul,ol,li,dl,dt,dd,blockquote,table,thead,tbody,tr,th,td,figure,figcaption,.ns-callout,details,summary';
  let text = '';
  const flush = () => {
    if (prose(text)) tokens.push(['text', prose(text)]);
    text = '';
  };
  function visit(el: NonNullable<typeof article>) {
    const tag = el.tagName.toLowerCase();
    const attr = (name: string) => el.getAttribute(name) ?? '';
    if (tag === 'pre') {
      flush();
      tokens.push(['code', el.textContent]);
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      flush();
      tokens.push(['heading', tag, attr('id'), prose(el.textContent)]);
      return;
    }
    const block = el.matches(containers);
    if (block) {
      flush();
      tokens.push([
        tag,
        attr('data-variant'),
        attr('data-alert'),
        attr('aria-label'),
        attr('colspan'),
        attr('rowspan'),
        attr('start'),
      ]);
    }
    if (el.matches('img, svg[role="img"], .ns-diagram svg, [aria-describedby], iframe')) {
      flush();
      tokens.push([
        tag,
        attr('alt'),
        attr('title'),
        attr('aria-label'),
        attr('aria-labelledby'),
        attr('aria-describedby'),
        ...[...el.querySelectorAll('title,desc,text,foreignObject')].map((e) =>
          prose(e.textContent)
        ),
      ]);
    }
    for (const child of el.childNodes) {
      if (child.nodeType === 3) text += child.textContent;
      else if (child.nodeType === 1) visit(child as NonNullable<typeof article>);
    }
    if (block) {
      flush();
      tokens.push(['/' + tag]);
    }
  }
  visit(article);
  flush();
  page.article = tokens;
  return page;
}

if (import.meta.main) {
  const [root, out] = Deno.args;
  const pages: Pages = {};
  for (const file of await filesUnder(root)) {
    if (!file.endsWith('.html')) continue;
    pages[route(file)] = parsePage(await Deno.readTextFile(join(root, file)));
  }
  await Deno.writeTextFile(out, JSON.stringify(pages));
}
