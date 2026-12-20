import { dirname, join } from '@std/path';
import { previewAssets } from '../../../tools/docs-site/fresh-ui/assets.ts';
import { builderPage } from '../../../tools/docs-site/fresh-ui/builder-page.ts';
import type { ComponentCatalog } from '../../../tools/docs-site/fresh-ui/catalog.ts';
import type { Page } from '../content/page.ts';
import { block, heading, paragraph } from '../reference/pages.ts';
import type { Site } from '../content/site.ts';

/** Rebase trusted generator markup for a site mounted below the domain root. */
function rebase(html: string, site: Site): string {
  return html.replace(/(href|src|data-preview-url)="\/([^"]*)"/g, (_, attr, path: string) => {
    const url = path === 'web-layer/how-to/theme-your-app/'
      ? new URL('guides/ui/change-the-theme/', site.baseUrl).pathname
      : path.startsWith('design-system/token-contract/')
      ? new URL(
        path,
        site.baseUrl.endsWith('/preview/') ? new URL('../', site.baseUrl) : site.currentSiteUrl,
      ).href
      : new URL(site.baseUrl).pathname + path;
    return attr + '="' + url + '"';
  });
}

export function themeBuilder(catalog: ComponentCatalog, site: Site): Page {
  const { content, title } = builderPage(catalog, { release: site.version });
  // Keep the settings and the live workspace out of the article and its Markdown copy.
  const intro = /<div class="ns-builder-intro"><h1>([^<]+)<\/h1><p>([^<]+)<\/p><\/div>/.exec(
    content,
  );
  if (!intro) {
    throw new Error('The theme builder needs a title and introduction for its Markdown copy.');
  }
  return {
    key: 'create',
    file: 'tools/docs-site/fresh-ui/builder-page.ts',
    replaces: [],
    builder: rebase(content.replace(intro[0], '<article>$&</article>'), site),
    frontMatter: {
      type: 'utility',
      title,
      status: 'shipped',
      task: intro[2],
      when: 'You want to preview a theme in an app',
      symbols: [],
      commands: [],
    },
    blocks: [block('title', [heading(1, intro[1])]), block('lede', [paragraph(intro[2])])],
  };
}

export async function writePreviews(
  catalog: ComponentCatalog,
  site: Site,
  directory: string,
): Promise<void> {
  for await (const { url, content } of previewAssets(catalog)) {
    const html = url.endsWith('/');
    const file = join(directory, url, html ? 'index.html' : '');
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, html ? rebase(content, site) : content);
  }
}
