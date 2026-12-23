// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { definePage } from '@netscript/fresh/builders';
import type { JSX } from 'preact';

type Member = { id: string; name: string };
declare function listMembers(search: { team?: string; page?: number }): Promise<{ members: Member[] }>;
declare function MemberTable(props: { members: Member[] }): JSX.Element;

// #region sample
export const { handler, default: page } = definePage()
  .withLayer('members', MemberTable, () => listMembers({}))
  .build();
export { page as default };
// #endregion
