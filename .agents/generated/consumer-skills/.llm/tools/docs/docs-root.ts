/** The folder of the pages that a documentation tool reads. */

/** `docs/site` is the published site, and `docs/content` has the pages that replace it. */
export const DOCS_ROOTS = ['docs/site', 'docs/content'] as const;

export type DocsRoot = typeof DOCS_ROOTS[number];

/** The lines of a help text for the option that {@link takeDocsRoot} reads. */
export const DOCS_ROOT_HELP =
  '  --docs-root <folder>  Pages to read: docs/site (default) or docs/content';

/** Read `--docs-root` and return the other arguments. Without the option a tool reads `docs/site`. */
export function takeDocsRoot(
  args: readonly string[],
): { readonly docsRoot: DocsRoot; readonly rest: readonly string[] } {
  const index = args.indexOf('--docs-root');
  if (index < 0) return { docsRoot: 'docs/site', rest: args };
  const value = args[index + 1]?.replace(/\/$/, '');
  const docsRoot = DOCS_ROOTS.find((root) => root === value);
  if (!docsRoot) {
    throw new Error(
      `--docs-root has the value "${value ?? ''}". Use ${DOCS_ROOTS.join(' or ')}.`,
    );
  }
  return { docsRoot, rest: args.toSpliced(index, 2) };
}

/** Decide whether a path in the repository is below one of the two folders. */
export function isDocsPath(path: string): boolean {
  const normalized = `/${path.replaceAll('\\', '/')}`;
  return DOCS_ROOTS.some((root) => normalized.includes(`/${root}/`));
}
