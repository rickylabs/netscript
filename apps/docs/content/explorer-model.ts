import type { GuidanceResult } from '../../../packages/mcp/src/domain/docs/guidance-contract.ts';
import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';

export function guideUrl(base: string, slug: string, anchor?: string): string {
  const path = slug === 'index' ? '/' : '/' + slug + '/';
  return new URL(resolveDocsUrl(base, path + (anchor ? '#' + anchor : '')), base).href;
}

export type Point = [number, number];
export type Relation = 'Runtime calls' | 'Package imports' | 'Plugin contributions' | 'Doc links';
export interface Arc {
  from: string;
  to: string;
  kind: Relation;
  verb: string;
  scenarios?: string[];
  curve: string;
  line: string;
}
export interface Module {
  id: string;
  name: string;
  plugin: boolean;
  href: string;
  band: number;
  map: Point;
  width: number;
  orbit: Point;
  label?: Point;
  imports: string[];
  highlights: Entity[];
}
export type EntityKind = 'Method / Symbol' | 'CLI command' | 'Guide' | 'Contribution' | 'Subpath';
export interface Entity {
  kind: EntityKind;
  title: string;
  owner: string;
  href: string;
  consumers?: string[];
  related?: string[];
  subpath?: string;
}
export interface Step {
  id: string;
  owner: string;
  title: string;
  role: string;
  point: Point;
  width: number;
}
export interface Boundary {
  from: string;
  to: string;
  verb: string;
  point: Point;
  d: string;
  payload: string;
  config: string;
  change: string;
  failure: string;
}
export interface Scenario {
  id: string;
  title: string;
  guide: string;
  nodes: Step[];
  edges: Boundary[];
  route: string[];
  primary: string;
}
export interface Explorer {
  modules: Module[];
  total: number;
  shortcuts?: Entity[];
  referenceOnly?: string[];
  paths: Scenario[];
  arcs: Arc[];
  base: string;
  legacy: string;
  channel: string;
}
export type Section =
  & Pick<
    GuidanceResult['recommendations'][number],
    'slug' | 'heading' | 'section' | 'excerpt'
  >
  & { anchor?: string };
export interface Corpus {
  revision: string;
  examples: GuidanceResult[];
  sections: Section[];
  links: number[][];
  sizes: Record<string, number>;
  // Editorial reading order, kept separate from the actual ranker response.
  reading: number[][];
}
export const bands: string[] = [
  'Services and contracts',
  'Plugins and host',
  'Jobs, workflows and streams',
  'AI agents and interfaces',
  'Identity and notifications',
  'Web and desktop',
  'Running an application',
];
export const layers: Relation[] = [
  'Runtime calls',
  'Package imports',
  'Plugin contributions',
  'Doc links',
];
export const queries: string[] = [
  'Run a polyglot task and inspect its trace',
  'Scale a service from in-process to separate HTTP',
  'Build a resumable AI chat with A2UI',
  'Configure WorkOS and Active Directory LDAP',
];
export const short = (id: string): string =>
  id === 'plugin-ai' ? id : id.replace(/^plugin-(?!.*-core$)/, '');

// Symbols share the same entry point, owner and subpath. Send that metadata once.
export interface SearchIndex {
  entities: Entity[];
  entries: [
    owner: string,
    subpath: string,
    href: string,
    symbols: [name: string, anchor: string, consumers?: string[]][],
  ][];
}
export function readIndex(index: SearchIndex): Entity[] {
  return index.entities.concat(
    index.entries.flatMap(([owner, subpath, href, symbols]) =>
      symbols.map(([title, anchor, consumers]): Entity => ({
        kind: 'Method / Symbol',
        title,
        owner,
        subpath,
        href: href + anchor,
        consumers,
      }))
    ),
  );
}
