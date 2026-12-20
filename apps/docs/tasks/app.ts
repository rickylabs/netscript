import { dirname, fromFileUrl, join } from '@std/path';
import { readSite, type Site } from '../content/site.ts';
import { GENERATED_DIR, openCodeCheck } from './code-check.ts';
import { siteOptions } from './options.ts';

export const APP_ROOT: string = fromFileUrl(new URL('..', import.meta.url));

/** Check the written pages before adding pages built from source. */
export async function readWrittenSite(generatedKeys?: ReadonlySet<string>): Promise<Site> {
  const options = await siteOptions();
  await using codeCheck = await openCodeCheck(options.repoRoot);
  await codeCheck.checkProject();
  return await readSite({ ...options, codeCheck, generatedKeys });
}

/** Write the page data where the server reads it. */
export async function writeSite(site?: Site): Promise<Site> {
  site ??= await readWrittenSite();
  const file = join(GENERATED_DIR, 'site.json');
  await Deno.mkdir(dirname(file), { recursive: true });
  await Deno.writeTextFile(file, JSON.stringify(site));
  Deno.env.set('DOCS_SITE_FILE', file);
  return site;
}
