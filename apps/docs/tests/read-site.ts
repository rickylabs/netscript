/** Reads a site whose Markdown files are given by a test. */
import { assertRejects } from '@std/assert';
import { dirname, join } from '@std/path';
import { pageKey } from '../content/links.ts';
import { readSite, type Site, type SiteOptions } from '../content/site.ts';

const TOKENS = {
  version: '2.0.0-alpha.1',
  'version.stable': '1.2.3',
  'version.deno': '4.5.6',
  'version.aspire': '7.8.9',
};

export const FRONT_MATTER = `---
type: guide
title: Run a job
status: shipped
task: Run a job in the background
when: The work takes longer than a request
touches:
  - { path: workers/jobs/send.ts, ownership: yours }
---
`;

/** A contents list with every page in one group. */
function contentsOf(files: Record<string, string>): string {
  const pages = Object.keys(files)
    .filter((path) => path.endsWith('.md') && !path.startsWith('_'))
    .map(pageKey)
    .filter((key) => key !== '');
  return JSON.stringify({ sections: [{ title: 'Guides', groups: [{ title: 'Jobs', pages }] }] });
}

/** Read a site whose files are given by their path under `docs/content/`. */
export async function read(
  files: Record<string, string>,
  options: Partial<SiteOptions> | ((repoRoot: string) => Partial<SiteOptions>) = {},
): Promise<Site> {
  const repoRoot = await Deno.realPath(await Deno.makeTempDir({ prefix: 'netscript-docs-test-' }));
  try {
    const all = {
      '_data/contents.json': contentsOf(files),
      '_data/coverage.json': '[]',
      '_data/planned-pages.json': '{}',
      ...files,
    };
    for (const [path, content] of Object.entries(all)) {
      const file = join(repoRoot, 'docs/content', path);
      await Deno.mkdir(dirname(file), { recursive: true });
      await Deno.writeTextFile(file, content);
    }
    return await readSite({
      repoRoot,
      baseUrl: 'https://example.com/docs/preview/',
      preview: true,
      tokens: TOKENS,
      ...(typeof options === 'function' ? options(repoRoot) : options),
    });
  } finally {
    await Deno.remove(repoRoot, { recursive: true });
  }
}

/** The message of a build that has to fail. */
export async function problems(files: Record<string, string>): Promise<string> {
  return (await assertRejects(() => read(files), Error)).message;
}
