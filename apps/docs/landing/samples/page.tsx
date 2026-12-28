// deno-fmt-ignore-file The line breaks of the region belong to the page.
import { baseContract } from '@netscript/contracts';
import { definePage } from '@netscript/fresh/builders';
import { defineRouteContract } from '@netscript/fresh/route';
import { createServiceClient } from '@netscript/sdk/client';
import { createQueryFactories } from '@netscript/sdk/query';
import type { JSX } from 'preact';
import { z } from 'zod';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const teams = ['platform', 'design', 'sales', 'support'] as const;
const path = z.object({ workspace: z.string() });
const search = path.extend({ team: z.enum(['all', ...teams]), page: z.number().int() });
const member = z.object({ id: z.string(), name: z.string() });
const invitation = z.object({ email: z.email(), sentAt: z.string() });
const inviteList = z.object({ workspace: z.string(), items: z.array(invitation) });
type InviteList = z.infer<typeof inviteList>;
type Member = z.infer<typeof member>;
const team = z.object({ name: z.string(), members: z.number() });
const contracts = {
  workspace: { get: baseContract.input(path).output(z.object({ name: z.string() })) },
  teams: { list: baseContract.input(path).output(z.object({ teams: z.array(team) })) },
  signIns: { perDay: baseContract.input(path).output(z.object({ points: z.array(z.number()) })) },
  members: { list: baseContract.input(search).output(z.object({ members: z.array(member) })) },
  invites: { list: baseContract.input(path).output(inviteList) },
};
const api = createQueryFactories({
  workspace: {
    contract: contracts.workspace,
    client: createServiceClient({ contract: contracts.workspace, serviceName: 'workspace' }),
  },
  teams: {
    contract: contracts.teams,
    client: createServiceClient({ contract: contracts.teams, serviceName: 'teams' }),
  },
  signIns: {
    contract: contracts.signIns,
    client: createServiceClient({ contract: contracts.signIns, serviceName: 'signIns' }),
  },
  members: {
    contract: contracts.members,
    client: createServiceClient({ contract: contracts.members, serviceName: 'members' }),
  },
  invites: {
    contract: contracts.invites,
    client: createServiceClient({ contract: contracts.invites, serviceName: 'invites' }),
  },
});
const membersPartial = defineRouteContract({
  pathSchema: path,
  searchSchema: z.object({
    team: z.enum(['all', ...teams]).catch('all'),
    page: z.coerce.number().int().min(1).catch(1),
  }),
}).bind('/partials/:workspace/members');
declare function Header(props: { name: string }): JSX.Element;
declare function SidePanel(props: { teams: z.infer<typeof team>[] }): JSX.Element;
declare function SignInChart(props: { points: number[] }): JSX.Element;
declare function MemberTable(props: { members: Member[] }): JSX.Element;
declare function Invites(props: InviteList): JSX.Element;
declare function ChartSkeleton(): JSX.Element;
declare function TableSkeleton(): JSX.Element;

// #region sample
const cached = { staleTime: HOUR, cacheTime: DAY };

export const { handler, default: page } = definePage()
  .withRouteContract({
    pathSchema: z.object({ workspace: z.string() }),
    searchSchema: z.object({
      team: z.enum(['all', ...teams]).catch('all'),
      page: z.coerce.number().int().min(1).catch(1),
    }),
  })
  .withStreaming()

  .withLayer('header', Header, ({ path }) => //@header
    api.workspace.get(path, cached)) //@end-header

  .withLayer('panel', SidePanel, ({ path }) => //@panel
    api.teams.list(path, cached)) //@end-panel

  .withLayer('signIns', SignInChart, { //@chart
    loader: ({ path }) => api.signIns.perDay(path),
    delivery: 'stream',
    fallback: <ChartSkeleton />,
  }) //@end-chart

  .withLayer('members', MemberTable, { //@members
    loader: ({ path, search }) =>
      api.members.list.getCachedEntry({
        ...path,
        ...search,
      }),
    partial: ({ path, search }) =>
      membersPartial.href({ path, search }),
    staleTime: 15_000,
    staleReloadMode: 'background',
    fallback: <TableSkeleton />,
  }) //@end-members

  .withLayer('invites', Invites, ({ path }) => //@island
    api.invites.list(path)) //@end-island

  .withLayout((slots) => (
    <div class='grid grid-cols-[11rem_1fr] gap-1'>
      <header class='col-span-2'>
        {slots.header()} {/*@header*/}
      </header>
      <aside>{slots.panel()}</aside> {/*@panel*/}
      <main class='grid grid-cols-2 gap-1'>
        <figure class='col-span-2'>
          {slots.signIns()} {/*@chart*/}
        </figure>
        <section>{slots.members()}</section> {/*@members*/}
        <aside>{slots.invites()}</aside> {/*@island*/}
      </main>
    </div>
  ))
  .build();

export { page as default };
// #endregion
