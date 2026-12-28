import type { SpaceDialect } from './space.ts';
import { comment, lineEnd, quoted, splitPostgresSql } from './split.ts';

/** First line of a PostgreSQL migration that runs outside a transaction. */
export const HEADER = '-- @netscript-no-transaction';
const header = /^\s*--[ \t]*@netscript-no-transaction[ \t]*(?:\r?\n|$)/;

/** Whether the first line asks to run outside a transaction. */
export const hasHeader = (sql: string): boolean => header.test(sql);

/**
 * An index statement that PostgreSQL refuses inside a transaction.
 * Names keep the quotes and the qualification of the migration.
 */
export type ConcurrentIndexStatement =
  | {
    /** `CREATE INDEX CONCURRENTLY`. */
    readonly action: 'create';
    /** Name of the new index. */
    readonly index: string;
    /** Table that gets the index. */
    readonly table: string;
    /** Whether the index is unique. */
    readonly unique: boolean;
    /** What follows the table: access method, columns, options and condition. */
    readonly definition: string;
  }
  | {
    /** `DROP INDEX CONCURRENTLY IF EXISTS`. */
    readonly action: 'drop';
    /** Name of the index. */
    readonly index: string;
  }
  | {
    /** `REINDEX INDEX CONCURRENTLY` or `REINDEX TABLE CONCURRENTLY`. */
    readonly action: 'reindex';
    /** Whether `name` is one index or a table with all of its indexes. */
    readonly object: 'index' | 'table';
    /** Name of the index or the table. */
    readonly name: string;
  };

/** How the text of a migration asks to run. */
export type MigrationMode =
  | {
    /** The statements and the journal entry commit together. */
    readonly kind: 'transaction';
  }
  | {
    /** One index statement runs outside a transaction. The journal entry follows it. */
    readonly kind: 'concurrent';
    /** The statement of the migration. */
    readonly statement: ConcurrentIndexStatement;
  }
  | {
    /** The text asks for something that cannot run. */
    readonly kind: 'refused';
    /** Unsupported dialect, or a statement that does not fit the mode. */
    readonly code: 'db.capability.unsupported' | 'db.policy.denied';
    /** What does not fit. */
    readonly problem: string;
    /** What to change. */
    readonly action: string;
  };

const word = /[a-zA-Z_\u0080-\uFFFF][a-zA-Z0-9_$\u0080-\uFFFF]*/y;

interface Token {
  readonly text: string;
  readonly at: number;
}

/** Words, quoted names and single characters. Reads only as far as the caller asks. */
function* lex(sql: string): Generator<Token, undefined> {
  for (let i = 0; i < sql.length;) {
    if (sql.startsWith('--', i)) i = lineEnd(sql, i);
    else if (sql.startsWith('/*', i)) i = comment(sql, i);
    else if (/\s/.test(sql[i])) i++;
    else {
      word.lastIndex = i;
      const isQuoted = sql[i] === '"' || sql[i] === "'";
      const text = isQuoted ? sql.slice(i, quoted(sql, i, false)) : word.exec(sql)?.[0] ?? sql[i];
      yield { text, at: i };
      i += text.length;
    }
  }
}

class Reader {
  private readonly tokens: Generator<Token, undefined>;
  private current: Token | undefined;

  constructor(private readonly sql: string) {
    this.tokens = lex(sql);
    this.skip();
  }

  /** Whether nothing is left. */
  get done(): boolean {
    return this.current === undefined;
  }

  /** The text from here to the end. */
  get rest(): string {
    return this.current ? this.sql.slice(this.current.at) : '';
  }

  /** Whether the next token fits. Does not move. */
  at(expected: RegExp): boolean {
    return this.current !== undefined && expected.test(this.current.text);
  }

  /** Move past these keywords or characters. Stops at the first that does not fit. */
  take(...expected: readonly string[]): boolean {
    for (const item of expected) {
      if (this.current?.text.toUpperCase() !== item) return false;
      this.skip();
    }
    return true;
  }

  /** Move past anything. */
  skip(): void {
    this.current = this.tokens.next().value;
  }

  /** Move past one name. */
  name(): string | undefined {
    const text = this.current?.text;
    if (text === undefined || !/^["a-zA-Z_\u0080-\uFFFF]/.test(text)) return undefined;
    this.skip();
    return text;
  }

  /** Move past a name with an optional schema. */
  qualified(): string | undefined {
    let result = this.name();
    while (result !== undefined && this.take('.')) {
      const part = this.name();
      result = part === undefined ? undefined : result + '.' + part;
    }
    return result;
  }
}

/** The values that PostgreSQL reads as true. It has a few for false and rejects any other. */
const enabled = /^(?:1|(['"]?)(?:true|on)\1)$/i;
const optionEnd = /^[,)]$/;

/** `REINDEX (CONCURRENTLY, VERBOSE) TABLE …` means the same as the keyword behind `TABLE`. */
function concurrentOption(reader: Reader): boolean {
  if (!reader.take('(')) return false;
  let found = false;
  while (!reader.done && !reader.take(')')) {
    if (reader.take('CONCURRENTLY')) {
      const accepted = reader.at(enabled);
      if (accepted) reader.skip();
      found = reader.at(optionEnd);
    } else reader.skip();
  }
  return found;
}

interface IndexCommand {
  /** The command, for messages. */
  readonly name: string;
  /** Absent when the statement has a form that cannot be checked after it ran. */
  readonly statement?: ConcurrentIndexStatement;
  /** The form that a second run can repeat, when the statement does not have it. */
  readonly repeatable?: string;
}

function createIndex(reader: Reader): IndexCommand | undefined {
  const unique = reader.take('UNIQUE');
  if (!reader.take('INDEX', 'CONCURRENTLY')) return undefined;
  const name = 'CREATE INDEX CONCURRENTLY';
  // PostgreSQL picks a name when none is given. Nobody could find such an index again.
  if (reader.take('ON')) return { name };
  reader.take('IF', 'NOT', 'EXISTS');
  const index = reader.name();
  if (index === undefined || !reader.take('ON')) return { name };
  reader.take('ONLY');
  const table = reader.qualified();
  return table === undefined
    ? { name }
    : { name, statement: { action: 'create', index, table, unique, definition: reader.rest } };
}

function dropIndex(reader: Reader): IndexCommand | undefined {
  if (!reader.take('INDEX', 'CONCURRENTLY')) return undefined;
  const name = 'DROP INDEX CONCURRENTLY';
  const ifExists = reader.take('IF', 'EXISTS');
  const index = reader.qualified();
  reader.take('RESTRICT');
  if (index === undefined || !reader.done) return { name };
  return ifExists
    ? { name, statement: { action: 'drop', index } }
    : { name, repeatable: `${name} IF EXISTS ${index};` };
}

function reindex(reader: Reader): IndexCommand | undefined {
  const option = concurrentOption(reader);
  const object = reader.take('INDEX') ? 'index' : reader.take('TABLE') ? 'table' : undefined;
  if (object === undefined) reader.skip();
  if (!reader.take('CONCURRENTLY') && !option) return undefined;
  const name = 'REINDEX CONCURRENTLY';
  const target = reader.qualified();
  return object === undefined || target === undefined || !reader.done
    ? { name }
    : { name, statement: { action: 'reindex', object, name: target } };
}

/** Read a statement that builds, drops or rebuilds an index concurrently. */
function concurrentIndex(sql: string): IndexCommand | undefined {
  const reader = new Reader(sql);
  if (reader.take('CREATE')) return createIndex(reader);
  if (reader.take('DROP')) return dropIndex(reader);
  if (reader.take('REINDEX')) return reindex(reader);
  return undefined;
}

const refused = (
  problem: string,
  action: string,
  code: Extract<MigrationMode, { kind: 'refused' }>['code'] = 'db.policy.denied',
): MigrationMode => Object.freeze({ kind: 'refused', code, problem, action });

/**
 * Read from its text how a migration runs. The first line `-- @netscript-no-transaction` runs one
 * concurrent index statement outside a transaction on PostgreSQL. The digest covers this line.
 *
 * @param dialect Target SQL dialect.
 * @param sql Bundled SQL text.
 * @returns The mode, or the reason why the migration cannot run.
 * @example
 * ```ts
 * import { migrationMode } from '@netscript/database-drizzle/control-plane';
 * const mode = migrationMode(
 *   'postgres',
 *   '-- @netscript-no-transaction\nCREATE INDEX CONCURRENTLY members_email ON members (email);',
 * );
 * ```
 */
export function migrationMode(dialect: SpaceDialect, sql: string): MigrationMode {
  const outside = hasHeader(sql);
  if (dialect !== 'postgres') {
    return outside
      ? refused(
        `The first line \`${HEADER}\` works only on PostgreSQL. The dialect is ${dialect}.`,
        'Remove the line.',
        'db.capability.unsupported',
      )
      : Object.freeze({ kind: 'transaction' });
  }
  const statements = splitPostgresSql(sql);
  if (!outside) {
    for (const statement of statements) {
      const command = concurrentIndex(statement);
      if (command) {
        const { name, repeatable } = command;
        return refused(
          `${name} cannot run inside a transaction.`,
          `Put the statement alone into a migration with \`${HEADER}\` as its first line.` +
            (repeatable ? ` Write \`${repeatable}\`.` : ''),
        );
      }
    }
    return Object.freeze({ kind: 'transaction' });
  }
  if (statements.length !== 1) {
    return refused(
      `A migration that runs outside a transaction holds one statement. This one has ${statements.length}.`,
      'Put each statement into its own migration.',
    );
  }
  const command = concurrentIndex(statements[0]);
  if (command?.repeatable) {
    return refused(
      `${command.name} needs IF EXISTS. A run can stop after the drop and before the migration ` +
        `is recorded, and the next run then finds no index.`,
      `Write \`${command.repeatable}\`.`,
    );
  }
  return command?.statement
    ? Object.freeze({ kind: 'concurrent', statement: Object.freeze(command.statement) })
    : refused(
      'The statement cannot run outside a transaction.',
      `Use CREATE INDEX CONCURRENTLY with an index name, ` +
        `DROP INDEX CONCURRENTLY IF EXISTS for one index, ` +
        `REINDEX INDEX CONCURRENTLY or REINDEX TABLE CONCURRENTLY. ` +
        `For any other statement remove the line \`${HEADER}\`.`,
    );
}
