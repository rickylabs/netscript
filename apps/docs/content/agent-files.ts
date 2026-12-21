import { resolveDocsUrl } from '../../../tools/docs-site/url-resolver.ts';
/** Writes the files that a coding agent reads first: `llms.txt` and the page list. */
import {
  processDocsSources,
  toSummary,
} from '../../../packages/mcp/src/infrastructure/filesystem-docs-corpus.ts';
import { compareDocsCodePoints } from '../../../packages/mcp/src/domain/docs/docs-corpus-port.ts';
import { describe } from './copies.ts';
import { type Page, textOf } from './page.ts';

export interface AgentIndexOptions {
  readonly baseUrl: string;
  /** Address of the complete documentation, while this one is a preview. */
  readonly currentSiteUrl?: string;
  readonly version: string;
  /** The pages that a person wrote. */
  readonly pages: readonly Page[];
  /** The pages from the source. Each has HTML and Markdown. */
  readonly reference: readonly Page[];
}

/**
 * The text of `llms.txt`.
 *
 * `build-agent-docs-bundle.ts` and `netscript agent init` need the section "Task router".
 */
export function writeLlmsIndex(options: AgentIndexOptions): string {
  const { baseUrl, currentSiteUrl, pages, reference, version } = options;
  const components = reference.filter(({ key }) => key.startsWith('design-system/components'));
  const modules = reference.filter(({ key, frontMatter }) =>
    key.startsWith('reference/') && frontMatter.type === 'reference'
  );
  const commands = reference.filter(({ frontMatter }) => frontMatter.type === 'command');
  const address = ({ key }: Page, file = '') =>
    new URL(resolveDocsUrl(baseUrl, `${key && `${key}/`}${file}`), baseUrl).href;
  const lines = [
    '# NetScript',
    '',
    '> A TypeScript framework for full-stack web apps and distributed systems.',
    '',
    `These pages describe NetScript ${version}. Add \`index.md\` to the address of a page to read it ` +
    'as Markdown.',
    ...(currentSiteUrl
      ? [
        '',
        'This preview of the new documentation is incomplete. The complete documentation is at ' +
        `${new URL('llms.txt', currentSiteUrl).href}.`,
      ]
      : []),
    '',
    '## Task router',
    '',
    ...pages.map((page) => `- [${page.frontMatter.title}](${address(page)}): ${describe(page)}`),
  ];
  const sectionHeaders: Readonly<Record<string, string>> = {
    Components: 'You want to browse or use a Fresh UI component',
  };
  for (
    const [title, entries] of [['Modules', modules], ['Commands', commands], [
      'Components',
      components,
    ]] as const
  ) {
    if (entries.length === 0) continue;
    // The situation is the same for every entry, so the list says it once.
    lines.push(
      '',
      `## ${title}`,
      '',
      `${sectionHeaders[title] ?? entries[0].frontMatter.when}:`,
      '',
    );
    for (const page of entries) {
      lines.push(`- [${page.frontMatter.title}](${address(page, 'index.md')}): ${ledeOf(page)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

/** The first line of a page, which says what the module or the command does. */
function ledeOf({ blocks }: Page): string {
  const lede = blocks.find(({ role }) => role === 'lede');
  return textOf(lede?.nodes ?? []).replace(/\s+/g, ' ').trim();
}

/**
 * The page list as JSON, in the form that the tool `list_docs` of the MCP server returns.
 *
 * The server's own parser reads the copies, so the list cannot differ from what the server shows.
 */
export function writePageList(copies: ReadonlyMap<string, string>): string {
  const sources = [...copies].map(([key, source]) => ({ slug: `${key}/index.md`, source }));
  const { documents, rejected } = processDocsSources(sources);
  const [tooLong] = rejected.keys();
  if (tooLong) {
    throw new Error(
      `The Markdown copy of "${tooLong}" is longer than the MCP server accepts. Split the page.`,
    );
  }
  return `${
    JSON.stringify(
      [...documents.values()].map(toSummary).sort((left, right) =>
        compareDocsCodePoints(left.slug, right.slug)
      ),
    )
  }\n`;
}
