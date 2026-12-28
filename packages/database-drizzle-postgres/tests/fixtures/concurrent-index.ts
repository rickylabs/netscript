/** Fixture of the live suites for migrations that run outside a transaction. */
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { type Connection, createPool } from 'drizzle-orm/postgres';
import { defineDbSpace } from '../../mod.ts';
import { createPostgresMigrationPort } from '../../src/migrations/mod.ts';
import { createTestDatabase } from '../../src/testing/mod.ts';

const adminUrl = Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ?? '';
export const HEADER = '-- @netscript-no-transaction\n';
export const TABLE = `CREATE TABLE members (id int PRIMARY KEY, email text NOT NULL);
INSERT INTO members SELECT g, 'member' || g FROM generate_series(1, 2000) g;`;

type PortFactory = (
  ...migrations: readonly string[]
) => Promise<ReturnType<typeof createPostgresMigrationPort>>;

export interface Fixture {
  readonly url: string;
  readonly sql: Connection;
  /** Rows of one query. */
  rows<Row>(text: string, params?: readonly unknown[]): Promise<readonly Row[]>;
  /** A port for `app` with these migrations, named `0001`, `0002` and so on. */
  readonly port: PortFactory;
  /** The same over another connection URL. */
  portFor(connection: string): PortFactory;
  /** Recorded migrations in order. */
  journal(): Promise<readonly string[]>;
  /** Index name to whether queries use it. */
  indexes(): Promise<Readonly<Record<string, boolean>>>;
}

export function live(name: string, work: (fixture: Fixture) => Promise<void>): void {
  Deno.test({
    name: `concurrent index: ${name}`,
    ignore: !adminUrl,
    async fn() {
      await using database = await createTestDatabase({ adminUrl, prefix: 'notx' });
      const { url } = database;
      const pool = createPool({ url, max: 1 });
      const sql = await pool.acquire();
      const rows = async <Row>(text: string, params: readonly unknown[] = []) =>
        (await sql.query(text, params, { mode: 'object' })).rows as unknown as readonly Row[];
      const ports: AsyncDisposable[] = [];
      const portFor = (connection: string): PortFactory => async (...texts) => {
        const migrations = await Promise.all(texts.map(async (text, i) => ({
          id: String(i + 1).padStart(4, '0'),
          sql: text,
          digest: await migrationDigest(text),
        })));
        const spaces = [defineDbSpace('app', { schema: {}, migrations })];
        const port = createPostgresMigrationPort({ target: 'main', connection, spaces });
        ports.push(port);
        return port;
      };
      try {
        await work({
          url,
          sql,
          rows,
          port: portFor(url),
          portFor,
          journal: async () =>
            (await rows<{ id: string }>('SELECT id FROM app.__ns_migrations ORDER BY seq'))
              .map(({ id }) => id),
          indexes: async () =>
            Object.fromEntries(
              (await rows<{ name: string; valid: boolean }>(
                `SELECT i.relname AS name, x.indisvalid AND x.indisready AS valid
                   FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
                  WHERE x.indrelid = 'app.members'::regclass ORDER BY 1`,
              )).map(({ name, valid }) => [name, valid]),
            ),
        });
      } finally {
        for (const port of ports) await port[Symbol.asyncDispose]();
        pool.release(sql);
        await pool.end();
      }
    },
  });
}

export async function until(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('The expected state did not appear.');
}

/** Stop the backend that runs a concurrent statement. */
export const stopBuild = ({ rows }: Fixture): Promise<readonly unknown[]> =>
  rows(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND query ~ 'INDEX.* CONCURRENTLY'
        AND pid <> pg_backend_pid()`,
  );

/** Whether a build waits behind an open transaction. */
export const building = async ({ rows }: Fixture): Promise<boolean> =>
  (await rows(
    `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND state = 'active'
        AND pid <> pg_backend_pid() AND query ~ 'INDEX.* CONCURRENTLY' AND wait_event_type = 'Lock'`,
  )).length > 0;

/** A session with an open transaction that wrote to the table. A build has to wait for it. */
export async function blocker(url: string): Promise<{ end(): Promise<void> }> {
  const pool = createPool({ url, max: 1 });
  const connection = await pool.acquire();
  await connection.query('BEGIN');
  await connection.query(`UPDATE app.members SET email = email WHERE id = 1`);
  let open = true;
  return {
    async end() {
      if (!open) return;
      open = false;
      await connection.query('ROLLBACK');
      pool.release(connection);
      await pool.end();
    },
  };
}
