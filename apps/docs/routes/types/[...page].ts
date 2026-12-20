import { HttpError } from '@netscript/fresh-runtime/errors';
import { typesAddress } from '../../content/links.ts';
import { site } from '../../site.ts';

/** The types and definitions that the browser loads when a reader opens them. */
export const handler = {
  GET({ url }: { url: URL }): Response {
    const page = site.pages.find(({ key }) => typesAddress(site.baseUrl, key) === url.pathname);
    if (!page?.types) throw new HttpError(404);
    return Response.json(page.types);
  },
};
