// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { definePartial } from '@netscript/fresh/builders';
import { defineRouteContract } from '@netscript/fresh/route';
import type { JSX } from 'preact';
import { z } from 'zod';

type Member = { id: string; name: string };
const membersPartial = defineRouteContract({
  pathSchema: z.object({ workspace: z.string() }),
  searchSchema: z.object({
    team: z.string().catch('all'),
    page: z.coerce.number().int().min(1).catch(1),
  }),
}).bind('/partials/:workspace/members');
declare function listMembers(search: { team?: string; page?: number }): Promise<{ members: Member[] }>;
declare function MemberTable(props: { members: Member[] }): JSX.Element;

// #region sample
export default definePartial({
  route: membersPartial,
  name: 'members',
  loader: (ctx) => listMembers(ctx.search),
  component: MemberTable,
}).page;
// #endregion
