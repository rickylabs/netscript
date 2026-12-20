import { useState } from 'preact/hooks';
import { Icon } from '@netscript/fresh-ui/primitives';
import { Avatar } from '../../../packages/fresh-ui/registry/components/ui/avatar.tsx';
import { Badge } from '../../../packages/fresh-ui/registry/components/ui/badge.tsx';
import { Button } from '../../../packages/fresh-ui/registry/components/ui/button.tsx';
import { Checkbox } from '../../../packages/fresh-ui/registry/components/ui/checkbox.tsx';
import { ResponsiveTable } from '../../../packages/fresh-ui/registry/components/ui/responsive-table.tsx';
import { type Order, states } from './data.ts';

interface TableProps {
  rows: Order[];
  tonal: boolean;
  selected?: string;
  select: (id?: string) => void;
  open: (id: string) => void;
}

export function OrderTable({ rows, tonal, selected, select, open }: TableProps) {
  const [ascending, sort] = useState(false);
  return (
    <ResponsiveTable
      class='nw-table'
      caption='Orders'
      captionHidden
      rows={ascending ? rows.toReversed() : rows}
      getRowKey={(order) => order.id}
      emptyState='No orders match these filters.'
      columns={[
        {
          key: 'select',
          class: 'nw-select-cell',
          headerClass: 'nw-select-cell',
          label: 'Select',
          header: <span class='sr-only'>Select</span>,
          align: 'center',
          cell: ({ id }) => (
            <Checkbox
              class='nw-pick'
              aria-label={'Select ' + id}
              checked={selected === id}
              onChange={(e) => select(e.currentTarget.checked ? id : undefined)}
            >
              {null}
            </Checkbox>
          ),
        },
        {
          key: 'id',
          class: 'nw-id-cell',
          headerClass: 'nw-id-cell',
          label: 'Order',
          cell: ({ id }) => (
            <button type='button' class='nw-link' onClick={() => open(id)}>{id}</button>
          ),
        },
        {
          key: 'customer',
          class: 'nw-customer-cell',
          headerClass: 'nw-customer-cell',
          label: 'Customer',
          priority: 'primary',
          cell: ({ customer, email }) => (
            <span class='nw-person'>
              <Avatar name={customer} aria-hidden='true' />
              <span>
                <strong>{customer}</strong>
                <small>{email}</small>
              </span>
            </span>
          ),
        },
        {
          key: 'channel',
          class: 'nw-channel-cell',
          headerClass: 'nw-channel-cell',
          label: 'Channel',
          cell: (order) => order.channel,
        },
        {
          key: 'status',
          class: 'nw-status-cell',
          headerClass: 'nw-status-cell',
          label: 'Status',
          cell: ({ state }) => {
            const [label, tone, icon] = states[state];
            return (
              <Badge variant={tone} iconStart={tonal ? <Icon name={icon} size={16} /> : undefined}>
                {label}
              </Badge>
            );
          },
        },
        {
          key: 'date',
          class: 'nw-date-cell',
          headerClass: 'nw-date-cell',
          label: 'Date',
          header: (
            <button
              type='button'
              class='nw-link'
              aria-label={ascending ? 'Sort newest first' : 'Sort oldest first'}
              onClick={() => sort(!ascending)}
            >
              Date {!tonal && <Icon name={ascending ? 'chevron-up' : 'chevron-down'} size={14} />}
            </button>
          ),
          cell: (order) => order.date,
        },
        {
          key: 'total',
          class: 'nw-total-cell',
          headerClass: 'nw-total-cell',
          label: 'Total',
          align: 'end',
          cell: (order) => <strong>{order.total}</strong>,
        },
        {
          key: 'actions',
          class: 'nw-actions-cell',
          headerClass: 'nw-actions-cell',
          label: 'Details',
          header: <span class='sr-only'>Details</span>,
          align: 'center',
          cell: ({ id }) => (
            <Button
              size='icon'
              variant='ghost'
              aria-label={'Edit ' + id}
              onClick={() => open(id)}
            >
              <Icon name='ellipsis' size={tonal ? 22 : 15} />
            </Button>
          ),
        },
      ]}
    />
  );
}
