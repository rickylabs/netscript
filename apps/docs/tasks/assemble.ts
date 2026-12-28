import { join } from '@std/path';
import { enhanceCode } from '../content/code/article-code.ts';
import { loadManifest } from '../content/manifest-loader.ts';
import { buildExplorer } from '../content/explorer-graph.ts';
import type { Site } from '../site.ts';
import { REPO_ROOT, siteOptions } from './options.ts';
import { GENERATED_DIR, readRecords } from './app.ts';
import { buildLanding } from './landing.ts';
import { writeStyles } from './styles.ts';

export async function assembleSite(): Promise<
  Awaited<ReturnType<typeof loadManifest>> & {
    site: Site;
    reference: Awaited<ReturnType<typeof readRecords>>;
    file: string;
  } & AsyncDisposable
> {
  const options = await siteOptions();
  const {
    baseUrl,
    preview,
    channel,
    channelLabel,
    versionsBase,
    channels,
    tokens: { version },
  } = options;
  const dir = await Deno.makeTempDir({ prefix: 'docs-compiler-' });
  const file = join(dir, 'manifest.json');
  const cleanup = () => Deno.remove(dir, { recursive: true });
  try {
    const compile = async () => {
      for (const task of ['build:fresh-ui', 'lume']) {
        const command = new Deno.Command(Deno.execPath(), {
          args: ['task', task],
          cwd: join(REPO_ROOT, 'docs/site'),
          env: {
            DOCS_SITE_MANIFEST_OUT: file,
            DOCS_SITE_BASE_URL: baseUrl,
            DOCS_CHANNEL: channel,
          },
          stdout: 'inherit',
          stderr: 'inherit',
        });
        if (!(await command.output()).success) {
          throw new Error('Failed to compile docs/site with ' + task);
        }
      }
      return await loadManifest(file, baseUrl, version);
    };
    const records = readRecords();
    const [{ manifest, root }, reference, landing] = await Promise.all([
      compile(),
      records,
      records.then(buildLanding),
    ]);
    const articles = manifest.pages.filter((p) => p.pageKind !== 'redirect');
    for (const article of articles) {
      article.articleHtml = enhanceCode(article.articleHtml, reference);
    }
    const graph = buildExplorer(manifest);
    const styles = await writeStyles(articles);
    const site: Site = {
      baseUrl,
      version,
      preview,
      channel,
      channelLabel,
      versionsBase,
      channels,
      navigation: manifest.navigation,
      pages: articles,
      graph,
      landing,
      styles,
    };
    const data = join(GENERATED_DIR, 'site.json');
    await Deno.mkdir(GENERATED_DIR, { recursive: true });
    await Deno.writeTextFile(data, JSON.stringify(site));
    Deno.env.set('DOCS_SITE_FILE', data);
    return { site, reference, manifest, root, file, [Symbol.asyncDispose]: cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
