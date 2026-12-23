import type { DocsSiteManifest, ManifestPage } from '../../tools/docs-site/manifest/contract.ts';
import type { DocsChannelEntry, DocsChannelId } from '../../tools/docs-site/channels.ts';
import type { Explorer } from './content/explorer-model.ts';
import type { Landing } from './landing/model.ts';

export type SiteChannel = Pick<DocsChannelEntry, 'id' | 'label' | 'version' | 'mountPath' | 'href'>;

export interface Site {
  baseUrl: string;
  version: string;
  preview: boolean;
  channel: DocsChannelId;
  channelLabel: string;
  versionsBase: string;
  channels: readonly SiteChannel[];
  navigation: DocsSiteManifest['navigation'];
  pages: ManifestPage[];
  graph: Explorer;
  landing: Landing;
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
