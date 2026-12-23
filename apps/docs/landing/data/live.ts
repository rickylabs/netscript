/** Live data: the rows of an open page, and the commits that change them. */

export interface Change {
  readonly id: string;
  /** Without a role the row goes away. */
  readonly role?: string;
  /** Only a new row has a name. */
  readonly name?: string;
}

export interface Statement {
  readonly sql: string;
  readonly change: Change;
}

export interface Member {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export const MEMBERS: readonly Member[] = [
  { id: 'jonas', name: 'Jonas Weber', role: 'admin' },
  { id: 'li', name: 'Li Chen', role: 'viewer' },
  { id: 'maya', name: 'Maya Rossi', role: 'admin' },
  { id: 'tom', name: 'Tom Baker', role: 'viewer' },
];

const setRole = (id: string, role: string): Statement => ({
  sql: `UPDATE members SET role = '${role}' WHERE id = '${id}'`,
  change: { id, role },
});
const add = (id: string, name: string, role: string): Statement => ({
  sql: `INSERT INTO members VALUES ('${id}', '${name}', '${role}')`,
  change: { id, name, role },
});
const remove = (id: string): Statement => ({
  sql: `DELETE FROM members WHERE id = '${id}'`,
  change: { id },
});

/** The commits that everybody has, and the ones that wait for the stream. */
export const DELIVERED: readonly Statement[] = [
  setRole('jonas', 'admin'),
  add('tom', 'Tom Baker', 'viewer'),
];
export const WAITING: readonly Statement[] = [setRole('li', 'editor'), remove('tom')];

/** What the button writes, one after the other. */
export const NEXT: readonly Statement[] = [
  add('ana', 'Ana Sousa', 'viewer'),
  setRole('ana', 'editor'),
  setRole('jonas', 'editor'),
  setRole('li', 'viewer'),
  remove('ana'),
  setRole('jonas', 'admin'),
];

export const LIVE_NEWS = {
  first:
    'The stream is down, so the third commit waits in the log. The fourth one waits behind it.',
  started: 'The waiting commits are delivered again, in the same order.',
  stopped: 'The stream is down. New commits stay in the log.',
  written: 'The commit is in the log and is delivered in order.',
  kept: 'The commit stays in the log until the stream is back.',
  done: 'Everyone has every commit. PostgreSQL can clear the log.',
} as const;
