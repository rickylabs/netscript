/**
 * The log of a database and its receivers. The log keeps a commit until every receiver has it.
 * They get it in turn, and a commit that one of them does not take holds back the later ones.
 */
import { type Change, DELIVERED, NEXT, type Statement, WAITING } from '../../data/live.ts';

export const RECEIVERS = ['Stream', 'Cache', 'Handler'] as const;
const ALL = RECEIVERS.length;

export interface Commit {
  readonly number: number;
  readonly statement: Statement;
  /** How many receivers have it. */
  received: number;
}

/** What a place in the picture of the log shows. */
export interface Entry {
  readonly id: number | 'more';
  readonly sql: string;
  /** The same in a few words. */
  readonly brief: string;
  readonly received: number;
}

export class ChangeLog {
  isStreamUp = false;
  readonly #commits: Commit[] = [];
  #turn = 0;

  constructor() {
    for (const statement of DELIVERED) this.#add(statement, ALL);
    for (const statement of WAITING) this.#add(statement);
  }

  /** How many commits still wait for a receiver. */
  get behind(): number {
    return this.#commits.filter(isOpen).length;
  }

  write(): void {
    this.#add(NEXT[this.#turn++ % NEXT.length]);
  }

  /** The next receiver gets the oldest commit that waits. */
  deliver(): { receiver: number; change: Change; isLast: boolean } | undefined {
    const commit = this.#commits.find(isOpen);
    if (!commit || !this.isStreamUp) return undefined;
    const receiver = commit.received++;
    return { receiver, change: commit.statement.change, isLast: !isOpen(commit) };
  }

  /** The entries that fit into so many places. When more wait, the last place counts them. */
  entries(places: number): Entry[] {
    const all = this.#commits;
    const open = all.findIndex(isOpen);
    const first = Math.max(0, Math.min(all.length - places, (open < 0 ? all.length : open) - 1));
    const shown = all.slice(first);
    const rest = shown.length > places ? shown.splice(places - 1) : [];
    const entries: Entry[] = shown.map(({ number, statement, received }) => ({
      id: number,
      sql: statement.sql,
      brief: briefOf(statement.change),
      received,
    }));
    if (rest.length) {
      const text = `${rest.length} more`;
      entries.push({ id: 'more', sql: text, brief: text, received: 0 });
    }
    return entries;
  }

  #add(statement: Statement, received = 0): void {
    this.#commits.push({ number: this.#commits.length + 1, statement, received });
  }
}

const isOpen = ({ received }: Commit): boolean => received < ALL;

export function isDelivered({ received }: Entry): boolean {
  return received === ALL;
}

function briefOf({ id, role, name }: Change): string {
  if (!role) return `${id}, deleted`;
  return name ? `${id}, new` : `${id} → ${role}`;
}
