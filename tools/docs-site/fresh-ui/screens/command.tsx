import { CommandPalette } from '@app/components/ui/command-palette.tsx';
import { navigate, ShopShell } from './shell.tsx';
import { OverviewPage, SHOP_OVERVIEW } from './overview.tsx';
import { ORDERS } from './shop.ts';

/**
 * The command palette open over the overview. It renders inline, without a modal scrim, so the
 * preview never moves focus away from the builder controls.
 */
function Command() {
  return (
    <ShopShell active='command'>
      <div class='shop-command-stage'>
        <div class='shop-command-backdrop' inert aria-hidden='true'>
          <OverviewPage data={SHOP_OVERVIEW} />
        </div>
        <div class='shop-command-layer'>
          <CommandPalette
            scrim={false}
            open
            searchLabel='Search Acme'
            placeholder='Orders, customers, commands'
            footer={
              <>
                <span>
                  <kbd>↑↓</kbd> to move
                </span>
                <span>
                  <kbd>↵</kbd> to open
                </span>
                <span>
                  <kbd>esc</kbd> to clear
                </span>
              </>
            }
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
    </ShopShell>
  );
}

export const examples = { command: Command };
