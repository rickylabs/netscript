import { migrationDigest } from '@netscript/database-drizzle/migrations';
import type { DbEngine } from '../../../domain/db-engine.ts';
import {
  buildSpaceSnapshotJson,
  normalizeGeneratedMigrationSql,
} from '../../database/drizzle/control-plane-adapter.ts';
import type { StarterProject } from '../starter-project.ts';

/** Engine-specific Drizzle `app` space sources owned by a starter. */
export interface StarterAppSpaceFiles {
  readonly schemaTs: string;
  readonly initSql: string;
  readonly kitSnapshotJson: string;
  readonly dtoTs: string;
}

/**
 * Write the starter's `database/<engine>/spaces/app/` schema, DTOs, initial
 * migration SQL, authentic Drizzle Kit snapshot, fast-path snapshot, and
 * `migrations.generated.ts`.
 */
export async function writeStarterAppSpace(
  project: StarterProject,
  engine: DbEngine,
  files: StarterAppSpaceFiles,
): Promise<void> {
  const initSql = normalizeGeneratedMigrationSql(engine, files.initSql);
  const initDigest = await migrationDigest(initSql);
  const migrationsTs = `// deno-fmt-ignore-file
import type { SpaceMigration } from '@netscript/database-drizzle';

export const migrations: readonly SpaceMigration[] = [
  {
    id: '0001_init',
    sql: ${JSON.stringify(initSql)},
    digest: ${JSON.stringify(initDigest)},
  },
];
`;
  const snapshotJson = buildSpaceSnapshotJson('app', engine, initSql);
  const base = `database/${engine}/spaces/app`;

  await project.write(`${base}/schema.ts`, files.schemaTs);
  await project.write(`${base}/dto.ts`, files.dtoTs);
  await project.write(`${base}/migrations.generated.ts`, migrationsTs);
  await project.write(`${base}/snapshot.json`, snapshotJson);
  await project.write(`${base}/migrations/0001_init/migration.sql`, initSql);
  await project.write(`${base}/migrations/0001_init/snapshot.json`, files.kitSnapshotJson);
}
