import { CommandPalette } from '@app/components/ui/command-palette.tsx';
import { navigate, NorthwindShell } from './shell.tsx';
import { NORTHWIND_OVERVIEW, OverviewPage } from './overview.tsx';
import { ORDERS } from './northwind.ts';

/**
 * The command palette open over the overview. It renders inline, without a modal scrim, so the
 * preview never moves focus away from the builder controls.
 */
function Command() {
  return (
    <NorthwindShell active='command'>
      <div class='nw-command-stage'>
        <div class='nw-command-backdrop' inert aria-hidden='true'>
          <OverviewPage data={NORTHWIND_OVERVIEW} />
        </div>
        <div class='nw-command-layer'>
          <CommandPalette
            scrim={false}
            open
            searchLabel='Search Northwind'
            placeholder='Search orders, customers or commands…'
            groups={[
              {
                id: 'orders',
                label: 'Recent orders',
                items: ORDERS.slice(0, 3).map((order) => ({
                  id: order.id,
                  label: `${order.id}, ${order.customer}`,
                  kind: order.city,
                  type: 'page' as const,
                  onSelect: () => navigate('order'),
                })),
              },
              {
                id: 'actions',
                label: 'Actions',
                items: [
                  {
                    id: 'new-order',
                    label: 'Create order',
                    shortcut: 'N',
                    onSelect: () => navigate('orders'),
                  },
                  {
                    id: 'export',
                    label: 'Export orders as CSV',
                    onSelect: () => navigate('orders'),
                  },
                  {
                    id: 'overview',
                    label: 'Go to overview',
                    shortcut: 'G O',
                    onSelect: () => navigate('overview'),
                  },
                ],
              },
            ]}
          />
        </div>
      </div>
    </NorthwindShell>
  );
}

export const examples = { command: Command };
