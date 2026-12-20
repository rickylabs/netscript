import { buildDrawings } from './drawings.ts';
import { dirname, fromFileUrl, join } from '@std/path';
import { readSite, type Site } from '../content/site.ts';
import { GENERATED_DIR, openCodeCheck } from './code-check.ts';
import { siteOptions } from './options.ts';
import { readPageStyles } from './page-styles.ts';

export const APP_ROOT: string = fromFileUrl(new URL('..', import.meta.url));

/** Run the content passes and write their result where `site.ts` of the server reads it. */
export async function writeSite(): Promise<Site> {
  const options = await siteOptions();
  await buildDrawings(join(APP_ROOT, 'static/drawings'));
  await using codeCheck = await openCodeCheck(options.repoRoot);
  await codeCheck.checkProject();
  const content = await readSite({ ...options, codeCheck });
  const site = { ...content, styles: await readPageStyles(content.pages) };
  const file = join(GENERATED_DIR, 'site.json');
  await Deno.mkdir(dirname(file), { recursive: true });
  await Deno.writeTextFile(file, JSON.stringify(site));
  Deno.env.set('DOCS_SITE_FILE', file);
  return site;
}
