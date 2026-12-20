import { dirname, fromFileUrl, join } from '@std/path';
import { readSite, type Site } from '../content/site.ts';
import { siteOptions } from './options.ts';

export const APP_ROOT: string = fromFileUrl(new URL('..', import.meta.url));

/** Run the content passes and write their result where `site.ts` of the server reads it. */
export async function writeSite(): Promise<Site> {
  const site = await readSite(await siteOptions());
  const file = join(APP_ROOT, '.generated', 'site.json');
  await Deno.mkdir(dirname(file), { recursive: true });
  await Deno.writeTextFile(file, JSON.stringify(site));
  Deno.env.set('DOCS_SITE_FILE', file);
  return site;
}
