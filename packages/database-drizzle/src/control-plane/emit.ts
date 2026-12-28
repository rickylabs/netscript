import { DbError } from '@netscript/database/contracts';
import { migrationDigest, normalizeSql } from '../domain/digest.ts';
import { distinct, identifier } from '../domain/order.ts';
import { localId } from '../domain/migration-plan.ts';
import { acceptedMode } from '../application/migration-step-error.ts';
import type { SpaceDialect } from '../domain/space.ts';
import { adapterCommand, splitSqlForDialect } from '../domain/split.ts';
import { normalizeFields } from '../dto/wire.ts';
import { dtoDeclaration, dtoHeader, quote, rowType, type WireFields } from './emit-dto.ts';

const DIALECTS = new Set<SpaceDialect>(['postgres', 'mysql', 'mssql', 'sqlite', 'turso']);

/** Build-time space registration. Bindings stay in the author's schema module. */
export interface SpaceEmission {
  /** Logical space name (physical schema on PostgreSQL/MSSQL, prefix root on MySQL/SQLite/Turso). */
  readonly id: string;
  /** Target SQL dialect. Defaults to `'postgres'`. */
  readonly dialect?: 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso';
  /** Other spaces that must be available first. */
  readonly dependsOn?: readonly string[];
  /** Whether to require PostgreSQL row-level security. */
  readonly rls?: boolean;
  /** PascalCase model names and their storage and wire fields. */
  readonly entities: Readonly<Record<string, WireFields>>;
  /** Authoritative journal order. The emitter computes the digests. */
  readonly migrations: readonly { readonly id: string; readonly sql: string }[];
  /** Include explicit extensions and views exported by a sibling bindings.ts. */
  readonly bindings?: boolean;
}

/** Complete generated surface. Only the DTO module is browser-safe. */
export interface GeneratedSpace {
  /** Standalone validated DTOs. */
  readonly 'dto.ts': string;
  /** Server-side registration and structural row types. */
  readonly 'space.generated.ts': string;
  /** Typed journal containing all migration SQL. */
  readonly 'migrations.generated.ts': string;
}

function journal(dialect: SpaceDialect, space: string, input: SpaceEmission['migrations']) {
  if (!Array.isArray(input)) throw new TypeError('Expected migrations.');
  const seen = new Set<string>();
  return Array.from(input, ({ id, sql }: SpaceEmission['migrations'][number]) => {
    localId(id);
    const statements = splitSqlForDialect(dialect, sql);
    if (seen.has(id) || !statements.length || statements.some(adapterCommand)) {
      throw new TypeError('Invalid migration.');
    }
    acceptedMode(dialect, space + '.' + id, sql);
    seen.add(id);
    return { id, sql: normalizeSql(sql) };
  });
}

/**
 * Emit deterministic ESM source. The caller reviews the three files before writing.
 * Supply tables and relations in schema.ts. With bindings enabled on PostgreSQL, provide
 * both extensions and views in bindings.ts; on other dialects provide views in bindings.ts.
 */
export async function emitSpace(input: SpaceEmission): Promise<GeneratedSpace> {
  const {
    id,
    dialect = 'postgres',
    dependsOn = [],
    rls = false,
    entities,
    migrations,
    bindings = false,
  } = input;
  identifier(id);
  if (
    !DIALECTS.has(dialect) ||
    id === 'public' || id === 'information_schema' || id.startsWith('pg_') ||
    !Array.isArray(dependsOn) || typeof rls !== 'boolean' || typeof bindings !== 'boolean' ||
    !entities || typeof entities !== 'object' || Array.isArray(entities)
  ) throw new TypeError('Invalid space.');
  if (dialect !== 'postgres' && rls) {
    throw new DbError('db.capability.unsupported', { space: id });
  }
  const dependencies = [...distinct(dependsOn)].sort();
  if (dependencies.includes(id)) throw new TypeError('Circular dependency.');
  const steps = journal(dialect, id, migrations);
  const names = Object.keys(entities).sort();
  if (!names.length) throw new TypeError('Expected at least one entity.');
  const types: string[] = [];
  const dto = [dtoHeader];
  for (const name of names) {
    if (!/^[A-Z][A-Za-z0-9]{0,62}$/.test(name)) throw new TypeError('Invalid entity name.');
    const fields = normalizeFields(entities[name]);
    types.push(
      'export type ' + name + 'Row = ' + rowType(fields) + ';',
      'export type { ' + name + 'SchemaValue as ' + name + "Dto } from './dto.ts';",
    );
    dto.push(dtoDeclaration(name + 'Schema', fields));
  }
  const bundle = await Promise.all(
    steps.map(async ({ id, sql }) =>
      '  { id: ' + quote(id) + ', sql: ' + quote(sql) + ', digest: ' +
      quote(await migrationDigest(sql)) + ' },'
    ),
  );
  const fmtIgnore = '// deno-fmt-ignore-file\n';
  const spaceModuleLines = dialect === 'postgres'
    ? [
      '// deno-fmt-ignore-file',
      "import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';",
      "import * as schema from './schema.ts';",
      "import { migrations } from './migrations.generated.ts';",
      ...(bindings ? ["import { extensions, views } from './bindings.ts';"] : []),
      ...types,
      'export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace(' + quote(id) + ', {',
      '  schema, migrations, dependsOn: ' + JSON.stringify(dependencies) + ', rls: { enabled: ' +
      rls + ' },',
      ...(bindings ? ['  extensions, views,'] : []),
      '});',
      '',
    ]
    : [
      '// deno-fmt-ignore-file',
      "import { defineDbSpace, type DbSpaceDescriptor } from '@netscript/database-drizzle';",
      "import * as schema from './schema.ts';",
      "import { migrations } from './migrations.generated.ts';",
      ...(bindings ? ["import { views } from './bindings.ts';"] : []),
      ...types,
      'export const space: DbSpaceDescriptor<typeof schema> = defineDbSpace(' + quote(id) + ', {',
      '  dialect: ' + quote(dialect) + ', schema, migrations, dependsOn: ' +
      JSON.stringify(dependencies) + ',',
      ...(bindings ? ['  views,'] : []),
      '});',
      '',
    ];
  return Object.freeze({
    'dto.ts': fmtIgnore + dto.join(''),
    'migrations.generated.ts': [
      '// deno-fmt-ignore-file',
      "import type { SpaceMigration } from '@netscript/database-drizzle';",
      'export const migrations: readonly SpaceMigration[] = [',
      ...bundle,
      '];',
      '',
    ].join('\n'),
    'space.generated.ts': spaceModuleLines.join('\n'),
  });
}

/** Reject extra, missing or changed generated text without writing any files. */
export async function verifyEmission(input: SpaceEmission, files: GeneratedSpace): Promise<void> {
  const copy = Object.entries(files);
  const expected = await emitSpace(input);
  if (
    copy.length !== 3 ||
    copy.some(([name, value]) =>
      !Object.hasOwn(expected, name) || Reflect.get(expected, name) !== value
    )
  ) {
    throw new Error('Generated space differs from its registration.');
  }
}
