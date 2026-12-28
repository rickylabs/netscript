import { DOMParser } from 'lume/deps/dom.ts';
import { isAppRoute } from '../../../tools/docs-site/app-routes.ts';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type { DocsSiteManifest, ManifestNode } from '../../../tools/docs-site/manifest/contract.ts';

/** Deliberate channel switcher links jump cleanly to the root of another release mount. */
export function isChannelSwitchLink(
  element: { getAttribute(name: string): string | null },
  attr: string,
  raw: string,
): boolean {
  if (attr !== 'href') return false;
  const channel = element.getAttribute('data-channel-link');
  const mount = element.getAttribute('data-channel-mount');
  return Boolean(
    channel &&
      ['stable', 'canary', 'next'].includes(channel) &&
      mount === '/netscript/' + (channel === 'stable' ? '' : channel + '/') &&
      raw === 'https://rickylabs.github.io' + mount,
  );
}

/** Return logical destinations only after checking the browser's actual URL. */
export function localReferences(html: string, baseUrl: string, logicalUrl: string): string[] {
  const base = new URL(baseUrl);
  const current = new URL(resolveDocsUrl(base, logicalUrl), base);
  const document = new DOMParser().parseFromString(html, 'text/html');
  const targets = new Set<string>();
  for (const element of document.querySelectorAll('[href], [src], [data-preview-url]')) {
    for (const name of ['href', 'src', 'data-preview-url']) {
      const raw = element.getAttribute(name);
      if (raw === null || isChannelSwitchLink(element, name, raw)) continue;
      const url = new URL(raw, current);
      assertInMount(url, base);
      if (url.origin === base.origin) targets.add('/' + url.pathname.slice(base.pathname.length));
    }
  }
  return [...targets];
}

/** Run in the Lume build, before making the compiled records available to Fresh. */
export function validateManifest(manifest: DocsSiteManifest, agentIndexes: string[] = []): void {
  const { baseUrl, pages, assets, redirects, navigation, agentFiles } = manifest;
  if (manifest.schemaVersion !== 1) throw new Error('Unsupported docs manifest version');
  const keys = new Set<string>();
  const files = new Set(assets.map((a) => a.logicalUrl));
  for (const { logicalUrl } of [...pages, ...assets]) {
    if (keys.has(logicalUrl) || isAppRoute(logicalUrl)) {
      throw new Error('Duplicate destination ' + logicalUrl);
    }
    if (
      !logicalUrl.startsWith('/') || logicalUrl.startsWith('//') ||
      new URL(logicalUrl, baseUrl).pathname !== logicalUrl
    ) throw new Error('Invalid logical path ' + logicalUrl);
    keys.add(logicalUrl);
  }
  const pageKeys = new Map(pages.map((p) => [p.logicalUrl, p]));
  const requireTarget = (source: string, href: string) => {
    if (isAppRoute(href)) return;
    const [path, fragment] = href.split('#');
    const target = pageKeys.get(path.split('?')[0]);
    if (!target) throw new Error(`Dangling target ${href} from ${source}`);
    if (fragment) {
      const doc = new DOMParser().parseFromString(target.articleHtml, 'text/html');
      if (!doc.getElementById(decodeURIComponent(fragment))) {
        throw new Error(`Dangling fragment ${href} from ${source}`);
      }
    }
  };
  function visit(nodes: ManifestNode[]) {
    for (const node of nodes) {
      if (node.href) requireTarget(node.label, node.href);
      visit(node.children);
    }
  }
  for (const lane of navigation.navLanes) {
    requireTarget(lane.label, lane.href);
    visit(lane.children);
  }
  const origins = new Set<string>();
  for (const { from, to, fragment } of redirects) {
    if (origins.has(from) || pageKeys.get(from)?.pageKind !== 'redirect') {
      throw new Error('Invalid redirect source ' + from);
    }
    origins.add(from);
    assertInMount(resolveDocsUrl(baseUrl, to), baseUrl);
    requireTarget(from, fragment ? to + '#' + fragment : to);
  }
  for (const path of [agentFiles.index, agentFiles.full, ...agentFiles.twins]) {
    if (keys.has(path)) throw new Error('Duplicate destination ' + path);
    keys.add(path);
  }
  // aiTooling emits absolute inline links. Check the exported files as well as the HTML.
  const base = new URL(baseUrl);
  function checkMarkdown(content: string) {
    for (const [, raw] of content.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) {
      const url = new URL(raw);
      if (url.origin !== base.origin) continue;
      assertInMount(url, base);
      const path = '/' + url.pathname.slice(base.pathname.length);
      if (!keys.has(path) && !isAppRoute(path)) {
        throw new Error('Missing Markdown destination ' + raw);
      }
    }
  }
  agentIndexes.forEach(checkMarkdown);
  for (const page of pages) {
    const { logicalUrl, articleHtml, markdownTwin } = page;
    if (page.pageKind === 'redirect') {
      if (!origins.has(logicalUrl)) throw new Error('Missing redirect ' + logicalUrl);
      continue;
    }
    if (!articleHtml.trim()) throw new Error('Missing article ' + logicalUrl);
    if (
      page.indexingPolicy === 'index' && (!markdownTwin?.content.trim() ||
        !agentFiles.twins.includes('/' + markdownTwin.outputRelativePath) ||
        '/' + markdownTwin.outputRelativePath !== logicalUrl + 'index.md')
    ) {
      throw new Error('Missing Markdown twin ' + logicalUrl);
    }
    if (markdownTwin) checkMarkdown(markdownTwin.content);
    for (const link of [page.prev, page.next, ...page.breadcrumbs]) {
      if (link?.href) requireTarget(logicalUrl, link.href);
    }
    for (const target of page.referencedAssets) {
      if (!files.has(target)) throw new Error(`Missing asset ${target} from ${logicalUrl}`);
    }
    for (const target of localReferences(articleHtml, baseUrl, logicalUrl)) {
      if (!keys.has(target) && !isAppRoute(target)) {
        throw new Error(`Missing output ${target} from ${logicalUrl}`);
      }
    }
  }
}
