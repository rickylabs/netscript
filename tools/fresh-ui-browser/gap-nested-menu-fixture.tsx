import { useEffect, useState } from 'preact/hooks';
import { ContextMenu } from '../../packages/fresh-ui/registry/components/ui/context-menu.tsx';
import type { MenuEntry } from '../../packages/fresh-ui/registry/components/ui/menu-items.tsx';
import { Menubar } from '../../packages/fresh-ui/registry/components/ui/menubar.tsx';

const states = ['Paid', 'Packed', 'Shipped'];
const towns = ['Basel', 'Bern', 'Zurich'];

/** Menus with submenus: one with every kind of row, a long one, and one with a third level. */
export function NestedMenus() {
  const [mine, setMine] = useState(true), [state, setState] = useState('Paid');
  const [last, setLast] = useState('nothing');
  // A test takes rows away while a menu is open.
  const [without, setWithout] = useState<readonly string[]>([]);
  useEffect(() => {
    const take = (event: Event) => setWithout((event as CustomEvent<string[]>).detail);
    addEventListener('without', take);
    return () => removeEventListener('without', take);
  }, []);
  const action = (label: string): MenuEntry => ({
    id: label,
    label,
    onSelect: () => setLast(label),
  });
  const choices: readonly MenuEntry[] = states.map((label) => ({
    id: label,
    kind: 'radio',
    label,
    checked: label === state,
    onCheckedChange: () => setState(label),
  }));
  const order: readonly MenuEntry[] = [
    { id: 'order', kind: 'label', label: 'Order 1042' },
    { ...action('Edit order'), shortcut: 'E' },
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
      items: ['Warehouse', 'Carrier', 'Accounting'].map(action),
    },
    { id: 'state', kind: 'submenu', label: 'Status', items: choices },
    { id: 'line', kind: 'separator' },
    { ...action('Cancel order'), shortcut: 'X', intent: 'destructive' } as MenuEntry,
  ];
  const orders = Array.from(
    { length: 40 },
    (_, index): MenuEntry =>
      index === 19
        ? { id: 'more', kind: 'submenu', label: 'More orders', items: states.map(action) }
        : action(`Order ${1001 + index}`),
  );
  const send: readonly MenuEntry[] = [
    action('Print'),
    {
      id: 'to',
      kind: 'submenu',
      label: 'Send to',
      items: [
        action('Carrier'),
        action('Accounting'),
        { id: 'store', kind: 'submenu', label: 'Warehouse', items: towns.map(action) },
      ],
    },
    action('Archive'),
  ];
  return (
    <main>
      <h1>Nested menus</h1>
      <Menubar
        label='Orders'
        menus={[
          {
            id: 'order',
            label: 'Order 1042',
            items: order.filter(({ id }) => !without.includes(id)),
          },
          { id: 'orders', label: 'All', items: orders },
          { id: 'send', label: 'Send', items: send },
        ]}
      />
      <p>Last action: {last}</p>
      <ContextMenu label='Order SO-10479' items={order}>SO-10479</ContextMenu>
    </main>
  );
}
