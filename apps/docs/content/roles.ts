import type { FrontMatter } from './front-matter.ts';
import type { Page } from './page.ts';
import type { PassContext } from './site.ts';

type PageType = FrontMatter['type'];

const TEXT_ROLES = [
  'title',
  'lede',
  'meta',
  'body',
  'section',
  'subsection',
  'code',
  'result',
  'table',
  'tree',
  'figure',
  'caption',
  'callout',
  'margin-note',
  'recovery',
  'next',
] as const;

/** Name of a block in a `role` comment. `components/layout.tsx` has the place of each one. */
export type Role = typeof TEXT_ROLES[number] | 'step';

/** The page types whose sections can be numbered steps. */
const TYPES_WITH_STEPS: ReadonlySet<PageType> = new Set(['guide', 'start', 'tutorial']);

/** The roles that have a place on a page of this type. */
export function rolesOf(type: PageType): readonly Role[] {
  return TYPES_WITH_STEPS.has(type) ? [...TEXT_ROLES, 'step'] : TEXT_ROLES;
}

/** Report each block whose role has no place on its page. */
export function checkRoles(pages: readonly Page[], context: PassContext): readonly Page[] {
  for (const { blocks, file, frontMatter: { type } } of pages) {
    const roles = rolesOf(type);
    for (const { role, line } of blocks) {
      if (roles.includes(role)) continue;
      context.problems.add(
        file,
        line,
        `The role "${role}" has no place on a page of the type "${type}". ` +
          `Use one of ${roles.join(', ')}.`,
      );
    }
  }
  return pages;
}
