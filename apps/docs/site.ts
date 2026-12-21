import type { DocsSiteManifest, ManifestPage } from '../../tools/docs-site/manifest/contract.ts';
import type { Explorer } from './content/explorer-model.ts';

export interface Site {
  baseUrl: string;
  version: string;
  preview: boolean;
  navigation: DocsSiteManifest['navigation'];
  pages: ManifestPage[];
  graph: Explorer;
  styles: Record<string, string>;
}

export const site: Site = JSON.parse(await Deno.readTextFile(Deno.env.get('DOCS_SITE_FILE')!));
const pages = new Map(site.pages.map((p) => [p.logicalUrl, p]));
export function logicalPage(url: URL): string {
  return '/' + url.pathname.slice(new URL(site.baseUrl).pathname.length);
}
export function findManifestPage(url: URL): ManifestPage | undefined {
  return pages.get(logicalPage(url));
}
