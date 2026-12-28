import { useState } from 'preact/hooks';
import { ActionMenu, Popover } from '../../packages/fresh-ui/interactive.ts';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { ContextMenu } from '../../packages/fresh-ui/registry/components/ui/context-menu.tsx';
import { HoverCard } from '../../packages/fresh-ui/registry/components/ui/hover-card.tsx';
import {
  type MenuEntry,
  MenuItems,
} from '../../packages/fresh-ui/registry/components/ui/menu-items.tsx';
import { Menubar } from '../../packages/fresh-ui/registry/components/ui/menubar.tsx';

const customers = Array.from({ length: 60 }, (_, index) => ({
  id: `customer-${index + 1}`,
  label: `Customer ${index + 1}`,
}));

/** The three surfaces that float, with every kind of row, in the theme that the address names. */
export function FloatingSurfaces() {
  const [mine, setMine] = useState(true),
    [actions, setActions] = useState(false);
  const order: readonly MenuEntry[] = [
    { id: 'order', kind: 'label', label: 'Order' },
    { id: 'edit', label: 'Edit order', shortcut: 'E' },
    { id: 'print', label: 'Print packing slip', shortcut: 'P', disabled: true },
    {
      id: 'mine',
      kind: 'checkbox',
      label: 'Assign to me',
      checked: mine,
      onCheckedChange: setMine,
    },
    {
      id: 'send',
      kind: 'submenu',
      label: 'Send to',
      items: [
        { id: 'warehouse', label: 'Warehouse' },
        { id: 'carrier', label: 'Carrier' },
      ],
    },
    { id: 'line', kind: 'separator' },
    { id: 'state', kind: 'label', label: 'State' },
    {
      id: 'paid',
      kind: 'radio',
      label: 'Paid',
      checked: true,
      onCheckedChange: () => {},
    },
    {
      id: 'open',
      kind: 'radio',
      label: 'Open',
      checked: false,
      onCheckedChange: () => {},
    },
    { id: 'end', kind: 'separator' },
    {
      id: 'cancel',
      label: 'Cancel order',
      intent: 'destructive',
      shortcut: 'X',
    },
  ];
  return (
    <main>
      <h1>Floating surfaces</h1>
      <Menubar
        label='Orders'
        menus={[
          { id: 'order', label: 'Order', items: order },
          {
            id: 'customers',
            label: 'Customers',
            items: [
              { id: 'all', kind: 'label', label: 'All customers' },
              ...customers,
            ],
          },
        ]}
      />
      <p>
        <HoverCard
          triggerLabel='Maya Rossi'
          title='Maya Rossi'
          description='14 orders, the last one yesterday'
          meta='Customer since 2024'
        />
      </p>
      <Popover.Root>
        <Popover.Trigger class='ns-btn' data-variant='outline' data-size='md'>
          Share
        </Popover.Trigger>
        <Popover.Content>
          <Popover.Title>Share this order</Popover.Title>
          <Popover.Description>
            Everyone with the link can read it for seven days.
          </Popover.Description>
          <Popover.Close class='ns-btn' data-variant='solid' data-size='sm'>
            Copy link
          </Popover.Close>
        </Popover.Content>
      </Popover.Root>
      <ActionMenu.Root open={actions} onOpenChange={setActions}>
        <ActionMenu.Trigger
          class='ns-btn'
          data-variant='outline'
          data-size='md'
        >
          Actions
        </ActionMenu.Trigger>
        <ActionMenu.Content class='ns-menu-items__content' aria-label='Actions'>
          <MenuItems
            onClose={() => setActions(false)}
            items={[{ id: 'copy', label: 'Copy order' }, {
              id: 'mail',
              label: 'Mail order',
            }]}
          />
        </ActionMenu.Content>
      </ActionMenu.Root>
      <ContextMenu label='Order SO-10479' items={order}>
        <Button type='button' variant='outline'>SO-10479</Button>
      </ContextMenu>
    </main>
  );
}
