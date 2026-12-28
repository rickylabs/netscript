/** The four kinds of a documentation page, after Diátaxis. */
export const KINDS = ['Tutorials', 'How-to', 'Reference', 'Explanation'] as const;
export type Kind = typeof KINDS[number];

/** The names of the kinds as headings. */
export const kindTitle = (kind: Kind): string => kind === 'How-to' ? 'How-to guides' : kind;

/** Pages that are of another kind than their address says. */
const EXCEPTIONS: Readonly<Record<string, Kind>> = {
  '/durable-workflows/expo-streams/': 'How-to',
};

/** The address of a page without the place where the site is published and without its section. */
export function logicalPath(href: string, mount: string): string {
  const pathname = href.replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*/, '');
  return pathname.startsWith(mount) ? pathname.slice(mount.length - 1) : pathname;
}

/** The kind of a page, from its address, such as `/reference/sdk/`. */
export function kindOf(path: string): Kind {
  const page = path.split('#')[0];
  if (EXCEPTIONS[page]) return EXCEPTIONS[page];
  if (/^\/(?:tutorials|quickstart)\//.test(page)) return 'Tutorials';
  if (/\/how-to\/|^\/upgrade\//.test(page)) return 'How-to';
  return /^\/(?:reference|cli-reference|glossary|design-system|create|explore|benchmarks)\//
      .test(page)
    ? 'Reference'
    : 'Explanation';
}
