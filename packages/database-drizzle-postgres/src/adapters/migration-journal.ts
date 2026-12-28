import type { MigrationStep } from '@netscript/database-drizzle/migrations';
import { quoteIdent } from '../domain/identifiers.ts';
import type { PostgresClientPort } from '../ports/pool.ts';

/** Create the schema and its journal. Names resolve in the schema until the transaction ends. */
export async function openJournal(
  client: PostgresClientPort,
  namespace: string,
  signal?: AbortSignal,
): Promise<void> {
  const nsIdent = quoteIdent(namespace, 'namespace');
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${nsIdent}`, [], { signal });
  await client.query(`SET LOCAL search_path = ${nsIdent}, pg_catalog`, [], { signal });
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${nsIdent}."__ns_migrations" (
      seq bigserial PRIMARY KEY,
      id text NOT NULL UNIQUE,
      digest text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`,
    [],
    { signal },
  );
}

/** Add the entry of one step. */
export async function recordStep(
  client: PostgresClientPort,
  { namespace, id, digest }: MigrationStep,
  signal?: AbortSignal,
): Promise<void> {
  await client.query(
    `INSERT INTO ${
      quoteIdent(namespace, 'namespace')
    }."__ns_migrations" (id, digest) VALUES ($1, $2)`,
    [id, digest],
    { signal },
  );
}
