import type { ComponentChildren, VNode } from 'preact';
import { options } from 'preact';
import { renderToString } from 'preact-render-to-string';
import type { OverTimeProps } from '../../src/questions/over-time.tsx';
import { type Day, days } from '../browser/data.ts';

/** A chart with everything that a form of `OverTime` can need. */
export const SENT: OverTimeProps<Day> = {
  title: 'Invitations',
  data: days(31),
  x: 'day',
  y: 'invitations',
  label: 'Sent',
  before: { y: 'monthBefore', label: 'Month before' },
  goal: { value: 40, label: 'Goal 40' },
  count: { y: 'declined', label: 'Declined' },
  parts: [{ y: 'members', label: 'Members' }, { y: 'guests', label: 'Guests' }],
  groups: { by: (row) => `Week ${row.week}`, total: 'invitations' },
};

/** The HTML that a server sends for a part of a page. */
export function html(children: ComponentChildren): string {
  return renderToString(<>{children}</>);
}

/** The names of all event handlers that the elements of a page have. */
export function handlersOf(children: ComponentChildren): string[] {
  const found: string[] = [];
  const before = options.vnode;
  options.vnode = (vnode: VNode) => {
    if (typeof vnode.type === 'string') {
      const props = Object.entries(vnode.props);
      found.push(...props.flatMap(([name, value]) => /^on[A-Z]/.test(name) && value ? [name] : []));
    }
    before?.(vnode);
  };
  try {
    html(children);
  } finally {
    options.vnode = before;
  }
  return found;
}

/** How often a text occurs. */
export const count = (text: string, part: string): number => text.split(part).length - 1;
