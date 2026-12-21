import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
import plan from '../../../docs/content/_data/planned-routes.json' with { type: 'json' };
import { dirname, join, relative } from '@std/path/posix';
import { lineOf, type Page, visit } from './page.ts';
import type { PassContext } from './site.ts';

/** Until methodology has its own page, both spellings lead to the dashboard method. */
export const aliases: ReadonlyMap<string, string> = new Map(
  Object.entries({ ...plan.aliases, '/benchmarks/methodology/': '/benchmarks/' })
    .map((
      [from, to],
    ) => [pageKey(from), to === '/benchmarks/methodology/' ? 'benchmarks' : pageKey(to)]),
);

/** Resolve only the path. Preserve the original spelling of the query and fragment. */
export function linkTarget(
  url: string,
  file: string,
  currentKey: string,
): { key: string; suffix: string } {
  const [path] = url.split(/[?#]/, 1);
  const suffix = url.slice(path.length);
  if (!path) return { key: currentKey, suffix };
  const key = pageKey(
    path.endsWith('.md') && !path.startsWith('/') ? join(dirname(file), path) : path,
  );
  return {
    key: aliases.get(key) ?? key,
    suffix: suffix +
      (aliases.has(key) && key.endsWith('/methodology') && !suffix.includes('#') ? '#method' : ''),
  };
}

/** Generated destinations that authored pages can link to before the reference is assembled. */
export const GENERATED_KEYS: ReadonlySet<string> = new Set([
  'create',
  'reference',
  'reference/ai',
  'reference/ai/a2ui',
  'reference/ai/tools',
  'reference/charts',
  'reference/cli',
  'reference/cli/compile',
  'reference/cli/deploy',
  'reference/cli/deploy-desktop-release',
  'reference/directory-ldap',
  'reference/fresh-ui',
  'reference/mcp',
  'reference/plugin-auth-core',
  'reference/plugin-notifications',
  'reference/plugin-sagas',
  'reference/plugin-streams',
  'reference/plugin-triggers',
  'reference/plugin/health',
  'reference/runtime-config',
  'reference/service/commands',
  'reference/telemetry',
  'reference/telemetry/ai',
]);

/**
 * Resolve the links between pages.
 *
 * A link names a page by its address, such as `/guides/ui/change-the-theme/`, or by the path of its
 * Markdown file. A planned page has no Markdown file yet, and its links lead to the current site.
 */
export function resolveLinks(
  pages: readonly Page[],
  context: Omit<PassContext, 'repoRoot' | 'version' | 'codeCheck' | 'contents' | 'coverage'>,
): readonly Page[] {
  const keys = new Set(pages.map((page) => page.key));
  for (const key of Object.keys(context.planned)) {
    if (keys.has(key)) {
      context.problems.add(
        context.plannedFile,
        context.plannedLine(key),
        `The planned page "${key}" has a Markdown file now. Remove its entry here.`,
      );
    }
  }
  for (const page of pages) {
    for (const { nodes } of page.blocks) {
      visit(nodes, (node) => {
        if (node.type !== 'link' || /^(?:#|https?:|mailto:)/.test(node.url)) return;
        const { key, suffix } = linkTarget(
          node.url,
          relative(context.contentDir, page.file),
          page.key,
        );
        const local = keys.has(key) || context.generatedKeys?.has(key);
        const planned = context.planned[key];
        if (!local && planned === undefined) {
          context.problems.add(
            page.file,
            lineOf(node),
            `The link "${node.url}" leads to no page. Correct it, or add the page to ` +
              `${context.plannedFile}.`,
          );
          return;
        }
        const address = local
          ? pageAddress(context.baseUrl, key)
          : new URL(planned.slice(1), context.currentSiteUrl).href;
        node.url = address + suffix;
        node.data = { ...node.data, key } as typeof node.data;
      });
    }
  }
  return pages;
}

/** Path of a page on the host, with the base path of this site. */
export function pageAddress(baseUrl: string, key: string): string {
  return resolveDocsUrl(baseUrl, key ? `${key}/` : '/');
}

/** Address of the types that the code of a page loads when the reader opens them. */
export function typesAddress(baseUrl: string, key: string): string {
  return resolveDocsUrl(baseUrl, `types/${key || 'index'}.json`);
}

/** Key of a page, from its address or from the path of its Markdown file in the content folder. */
export function pageKey(path: string): string {
  return path.split(/[?#]/, 1)[0].replace(/^\/|\/$/g, '').replace(/\.md$/, '').replace(
    /(^|\/)index$/,
    '',
  );
}
