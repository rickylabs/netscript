/** Reads a site whose Markdown files are given by a test. */
import { assertRejects } from '@std/assert';
import { dirname, join } from '@std/path';
import { pageKey } from '../content/links.ts';
import type { PassContext, SiteOptions } from '../content/site.ts';

import { type Page, parsePage } from '../content/page.ts';
import { prepareCode } from '../content/code/pass.ts';
import { prepareFigures } from '../content/figures.ts';
import { readDrawings } from '../content/drawings.ts';
import { readParts } from '../content/parts.ts';
import { resolveLinks } from '../content/links.ts';
import { Problems } from '../content/problems.ts';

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

/** Read a site whose files are given by their path under `docs/content/`. */
export async function read(
  files: Record<string, string>,
  options: Partial<SiteOptions> | ((repoRoot: string) => Partial<SiteOptions>) = {},
): Promise<{ pages: readonly Page[]; baseUrl: string }> {
  const repoRoot = await Deno.realPath(await Deno.makeTempDir());
  try {
    const context: PassContext = {
      repoRoot,
      version: TOKENS.version,
      problems: new Problems(),
      baseUrl: 'https://example.com/docs/preview/',
      contentDir: 'docs/content',
      ...(typeof options === 'function' ? options(repoRoot) : options),
    };
    const input: Page[] = [];
    for (const [path, source] of Object.entries(files)) {
      const file = join(context.contentDir, path);
      await Deno.mkdir(dirname(join(repoRoot, file)), { recursive: true });
      await Deno.writeTextFile(join(repoRoot, file), source);
      if (path.endsWith('.md')) {
        const page = parsePage(source, pageKey(path), file, context.problems);
        if (page) input.push(page);
      }
    }
    let pages: readonly Page[] = input;
    for (const pass of [resolveLinks, readDrawings, prepareFigures, prepareCode, readParts]) {
      pages = await pass(pages, context);
      context.problems.stopIfAny();
    }
    return { pages, baseUrl: context.baseUrl };
  } finally {
    await Deno.remove(repoRoot, { recursive: true });
  }
}

/** The message of a build that has to fail. */
export async function problems(files: Record<string, string>): Promise<string> {
  return (await assertRejects(() => read(files), Error)).message;
}
