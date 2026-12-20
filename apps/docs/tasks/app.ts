import { dirname, fromFileUrl, join } from '@std/path';
import { CodeChecker } from '../content/code/checker.ts';
import { createExampleProject } from '../content/code/example-project.ts';
import { readSite, type Site } from '../content/site.ts';
import { siteOptions } from './options.ts';

export const APP_ROOT: string = fromFileUrl(new URL('..', import.meta.url));

/** Run the content passes and write their result where `site.ts` of the server reads it. */
export async function writeSite(): Promise<Site> {
  const options = await siteOptions();
  const generated = join(APP_ROOT, '.generated');
  const project = await createExampleProject(options.repoRoot, generated);
  await using checker = new CodeChecker(project, join(generated, 'types'));
  await checker.checkProject();
  const site = await readSite({
    ...options,
    codeCheck: {
      check: (snippets) => checker.check(snippets),
      projectRoot: project.root,
      exampleFiles: project.files,
    },
  });
  const file = join(generated, 'site.json');
  await Deno.mkdir(dirname(file), { recursive: true });
  await Deno.writeTextFile(file, JSON.stringify(site));
  Deno.env.set('DOCS_SITE_FILE', file);
  return site;
}
