import { Badge, Button, PageHeader, ResponsiveTable, StatsGrid } from '@app/components/ui/mod.ts';
import { Avatar } from '@app/components/ui/avatar.tsx';

const people = [
  ['Maya Rossi', 'Administrator', 'Active', '2 min ago'],
  ['Jonas Weber', 'Editor', 'Active', '18 min ago'],
  ['Amara Okafor', 'Editor', 'Active', '1 h ago'],
  ['Li Chen', 'Viewer', 'Invited', 'Today'],
  ['Sofia Lindqvist', 'Billing', 'Active', 'Yesterday'],
  ['Tom Baker', 'Viewer', 'Expired', '8 days ago'],
  ['Elif Kaya', 'Viewer', 'Active', 'Yesterday'],
] as const;
const tone = { Active: 'success', Invited: 'warning', Expired: 'destructive' } as const;

export default function Members() {
  return (
    <main class='workspace-page'>
      <PageHeader class='workspace-heading'>
        <PageHeader.Layout>
          <PageHeader.Main>
            <PageHeader.Intro>
              <h1>Members</h1>
              <p>People who can sign in to Acme.</p>
            </PageHeader.Intro>
          </PageHeader.Main>
          <PageHeader.Actions>
            <Button type='link' href='/members/invite'>Invite a member</Button>
          </PageHeader.Actions>
        </PageHeader.Layout>
      </PageHeader>
      <StatsGrid>
        <StatsGrid.Card label='Members' value='48' detail='of 60 seats' />
        <StatsGrid.Card label='Active today' value='42' detail='6 more than last week' />
        <StatsGrid.Card label='Invitations' value='3' detail='1 expired' />
        <StatsGrid.Card label='Two-factor sign-in' value='92%' detail='44 of 48 members' />
      </StatsGrid>
      <ResponsiveTable
        caption='7 of 48 members'
        rows={people}
        getRowKey={(row) => row[0]}
        columns={[
          {
            key: 'name',
            label: 'Name',
            cell: ([name]) => (
              <span style='display:flex;align-items:center;gap:var(--ns-space-3)'>
                <Avatar name={name} />
                {name}
              </span>
            ),
          },
          { key: 'role', label: 'Role', cell: (row) => row[1] },
          {
            key: 'status',
            label: 'Status',
            cell: (row) => <Badge variant={tone[row[2]]}>{row[2]}</Badge>,
          },
          {
            key: 'activity',
            label: 'Last activity',
            cell: (row) => row[3],
          },
        ]}
      />
    </main>
  );
}
