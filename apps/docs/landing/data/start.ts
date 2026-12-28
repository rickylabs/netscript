/** The command that creates an app from a starter. */
export const starterCommand = (starter: string): string =>
  `deno run -A jsr:@netscript/cli init my-app --from ${starter}`;

/** The finished apps that a new project can start from. */
export interface Starter {
  /** The name in the command. */
  readonly value: string;
  readonly label: string;
  readonly text: string;
  /** What its picture shows. */
  readonly picture: string;
}

export const STARTERS: readonly Starter[] = [
  {
    value: 'shop',
    label: 'Shop',
    text: 'A store with checkout, orders and an admin.',
    picture: 'The store page of the shop starter',
  },
  {
    value: 'assistant',
    label: 'Assistant',
    text: 'A chat with tools, notes, tasks and approvals.',
    picture: 'A chat in the assistant starter',
  },
  {
    value: 'analytics',
    label: 'Analytics',
    text: 'Page views, events and funnels.',
    picture: 'The overview of the analytics starter',
  },
  {
    value: 'finance',
    label: 'Finance',
    text: 'Invoices, approvals, roles and an audit log.',
    picture: 'The overview of the finance starter',
  },
];
