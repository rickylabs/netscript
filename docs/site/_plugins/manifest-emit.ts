import { basename, dirname, extname, join, relative, resolve } from 'node:path';
// deno-lint-ignore no-import-prefix -- use the media-types version already pinned by the isolated Lume build
import { contentType } from 'jsr:@std/media-types@^1.1.0';
import type Site from 'lume/core/site.ts';
import type { Nav, NavData } from 'lume/plugins/nav.ts';
import { DOMParser } from 'lume/deps/dom.ts';
import { getDocsLane, navLanes, navQuery, navSort, releaseVersion } from '../_data.ts';
import { assertInMount, resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import type {
  DocsSiteManifest,
  ManifestLane,
  ManifestLink,
  ManifestNode,
  ManifestPage,
} from '../../../tools/docs-site/manifest/contract.ts';
import { localReferences, validateManifest } from './manifest-validate.ts';

/** Lume clears its destination before rendering. Only give it a new directory we own. */
export function isolatedDestination(path: string): string {
  const dir = dirname(resolve(path));
  Deno.mkdirSync(dir, { recursive: true });
  return relative(Deno.cwd(), Deno.makeTempDirSync({ dir, prefix: 'lume-' }));
}

function navigation(nav: Nav): ManifestLane[] {
  function node({ data, slug, children }: NavData): ManifestNode {
    return {
      label: String(
        data.nav_title || data.title ||
          slug.replaceAll('-', ' ').replace(/^./, (s) => s.toUpperCase()),
      ),
      href: data.url || undefined,
      order: Number(data.order ?? 0),
      children: children?.map(node) ?? [],
    };
  }
  return navLanes.map(({ id, label, href, subtitle, items, roots, expandRoot, sort = navSort }) => {
    const extras = (items ?? []).map((item) => ({ ...item, order: 0, children: [] }));
    const children = roots?.flatMap((root, index) => {
      const tree = nav.menu(root, navQuery, sort);
      if (!tree) throw new Error('Missing navigation root ' + root);
      const branch = node(tree);
      return index === 0 && expandRoot
        ? [{ ...branch, children: [] }, ...extras, ...branch.children]
        : [branch];
    }) ?? extras;
    return { id, label, href, subtitle, sort, children };
  });
}

async function* outputs(dir: string, prefix = ''): AsyncGenerator<string> {
  for await (const file of Deno.readDir(dir)) {
    if (file.isDirectory) yield* outputs(join(dir, file.name), prefix + file.name + '/');
    else if (file.isFile) yield prefix + file.name;
  }
}

export function emitManifest(site: Site, path: string): void {
  const base = site.options.location;
  // aiTooling resolves bare links against the site root. Bind them to the article first.
  // The component frame also reads a custom URL attribute on interaction.
  site.addEventListener('afterRender', () => {
    for (const page of site.pages) {
      const article = page.document?.querySelector('article.ns-prose');
      if (!article) continue;
      for (const element of article.querySelectorAll('[href], [src], [data-preview-url]')) {
        for (const name of ['href', 'src', 'data-preview-url']) {
          const raw = element.getAttribute(name);
          if (!raw || raw.startsWith('#')) continue;
          const resolved = resolveDocsUrl(base, raw, { currentLogicalPage: page.data.url });
          if (resolved !== raw) element.setAttribute(name, resolved);
        }
      }
    }
  });
  site.addEventListener('afterBuild', async () => {
    // Use the same publisher as docs/site's build:registry, scoped to this compile.
    const registry = new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--frozen',
        '--unstable-kv',
        '-A',
        '--config',
        '../../deno.json',
        '../../packages/cli/bin/netscript-dev.ts',
        'ui:build',
        '--registry',
        '../../packages/fresh-ui/registry.json',
        '--source-root',
        '../..',
        '--output',
        site.dest('r'),
      ],
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (!(await registry.output()).success) throw new Error('Failed to generate the docs registry');
    const source = (name: string) =>
      name === '(generated)'
        ? 'lume/plugins/redirects.ts'
        : 'docs/site' + name.replace(/\[\d+\](?=\.page\.ts$)/, '');
    const manifest: DocsSiteManifest = {
      schemaVersion: 1,
      baseUrl: base.href,
      releaseVersion,
      generatedAt: new Date().toISOString(),
      outputDirectory: basename(site.dest()),
      pages: [],
      redirects: [],
      assets: [],
      navigation: { navLanes: navigation(site.pages.find((p) => p.data.nav)!.data.nav) },
      agentFiles: { index: '/llms.txt', full: '/llms-full.txt', twins: [] },
    };
    const remaining = new Set<string>();
    for await (const file of outputs(site.dest())) remaining.add('/' + file);
    function take(file: string) {
      if (!remaining.delete(file)) throw new Error('Missing or duplicate output ' + file);
    }
    const read = (file: string) => Deno.readTextFile(site.dest(file));
    for (const page of [...site.pages, ...site.files]) {
      if (!remaining.has(page.outputPath)) throw new Error('Missing output ' + page.outputPath);
    }
    take(manifest.agentFiles.index);
    take(manifest.agentFiles.full);
    for (const page of site.pages) {
      if (
        !page.outputPath.endsWith('.html') ||
        (page.data.internal && page.data.url.startsWith('/assets/'))
      ) continue;
      take(page.outputPath);
      const logicalUrl = page.data.url;
      const html = await read(page.outputPath);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const article = doc.querySelector('article.ns-prose');
      const redirect = doc.querySelector('meta[http-equiv="refresh"]')?.getAttribute('content')
        ?.split(/;\s*url=/i)[1];
      const sourcePath = source(page.sourcePath);
      const title = String(
        page.data.title || doc.querySelector('title')?.textContent || logicalUrl,
      );
      const logical = (raw: string) => {
        const url = new URL(raw, new URL(resolveDocsUrl(base, logicalUrl), base));
        assertInMount(url, base);
        if (url.origin !== base.origin) throw new Error('Unexpected external navigation ' + raw);
        return '/' + url.pathname.slice(base.pathname.length) + url.search + url.hash;
      };
      const pager = (rel: string): ManifestLink | undefined => {
        const link = doc.querySelector(`.ns-nextprev a[rel="${rel}"]`);
        return link
          ? {
            label: link.querySelector('[data-part="label"]')!.textContent.trim(),
            href: logical(link.getAttribute('href')!),
          }
          : undefined;
      };
      const record: ManifestPage = {
        logicalUrl,
        sourcePath,
        title,
        description: String(
          page.data.description ??
            doc.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
        ),
        lane: getDocsLane(logicalUrl).id,
        order: Number(page.data.order ?? 0),
        navTitle: String(page.data.nav_title || title),
        navHide: !!redirect || page.data.nav_hide === true,
        pageKind: redirect
          ? 'redirect'
          : sourcePath.endsWith('.page.ts')
          ? 'generated'
          : sourcePath.endsWith('.vto')
          ? 'vento'
          : 'markdown',
        indexingPolicy: redirect || page.data.internal ? 'noindex' : 'index',
        articleHtml: article?.innerHTML ?? '',
        headings: [...article?.querySelectorAll('h1,h2,h3,h4,h5,h6') ?? []].map((h) => ({
          level: Number(h.tagName[1]),
          id: h.id,
          text: h.textContent.trim(),
        })),
        breadcrumbs: [...doc.querySelectorAll('.ns-breadcrumb__item')].map((crumb) => {
          const href = crumb.querySelector('a')?.getAttribute('href');
          return { label: crumb.textContent.trim(), href: href ? logical(href) : undefined };
        }),
        prev: pager('prev'),
        next: pager('next'),
        referencedAssets: [],
      };
      if (redirect) {
        localReferences(html, base.href, logicalUrl);
        const [to, fragment] = logical(redirect).split('#');
        manifest.redirects.push({ from: logicalUrl, to, fragment });
      } else if (record.indexingPolicy === 'index') {
        const twin = page.outputPath.replace(/\.html$/, '.md');
        take(twin);
        record.markdownTwin = {
          outputRelativePath: twin.slice(1),
          source: 'docs/site/_plugins/ai-tooling.ts',
          content: await read(twin),
        };
        manifest.agentFiles.twins.push(twin);
      }
      manifest.pages.push(record);
    }
    const sources = new Map(site.pages.map((p) => [p.outputPath, p.sourcePath]));
    for (const file of [...remaining].sort()) {
      const src = sources.get(file);
      manifest.assets.push({
        logicalUrl: file.replace(/\/index\.html$/, '/'),
        outputRelativePath: file.slice(1),
        sourcePath: src && src !== '(generated)' ? source(src) : undefined,
        mediaType: contentType(extname(file).slice(1))?.split(';')[0] ?? 'application/octet-stream',
      });
    }
    const assets = new Set(manifest.assets.map((a) => a.logicalUrl));
    for (const page of manifest.pages) {
      page.referencedAssets = localReferences(page.articleHtml, base.href, page.logicalUrl).filter(
        (p) => assets.has(p),
      );
    }
    validateManifest(
      manifest,
      await Promise.all([
        read(manifest.agentFiles.index),
        read(manifest.agentFiles.full),
      ]),
    );
    await Deno.writeTextFile(path, JSON.stringify(manifest));
    console.log(
      `Manifest validated ${manifest.pages.length} pages including ${manifest.redirects.length} redirects, ${manifest.assets.length} assets, ${manifest.agentFiles.twins.length} Markdown twins`,
    );
  });
}
