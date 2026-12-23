/**
 * Live PostgreSQL 18 acceptance suite for the Drizzle-backed starters
 * (`shop`, `analytics`, `assistant`, `finance`).
 *
 * Skips cleanly when `DRIZZLE_POSTGRES_URL` is unset. When set, creates an
 * isolated scratch database per starter, scaffolds `--db postgres`, verifies
 * strict type-checking, runs `db migrate`, idempotent `db seed`, `db check --live`,
 * full `getTableConfig` ↔ `pg_catalog` parity, the starter's own live database
 * concurrency/behavior suite, and incremental `schema.ts` -> `db generate` ->
 * `db migrate` -> `db check --live`.
 */

import { assert, assertEquals } from '@std/assert';
import { join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';

const BASE_PG_URL = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim();
const REPO_ROOT = resolve(new URL('../../../..', import.meta.url).pathname);
const CLI_DEV_BIN = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript-dev.ts');
const SHOWCASE_GATE_DIR = join(
  REPO_ROOT,
  'packages',
  'cli',
  'e2e',
  'src',
  'application',
  'gates',
  'scaffold',
  'showcase',
);

interface StarterLiveSpec {
  readonly starter: 'shop' | 'analytics' | 'assistant' | 'finance';
  readonly projectName: string;
  readonly editMarker: string;
  readonly editTable: string;
}

const STARTERS: readonly StarterLiveSpec[] = [
  {
    starter: 'shop',
    projectName: 'pg-shop-live',
    editMarker: "currency: text('currency').notNull(),",
    editTable: 'sellers',
  },
  {
    starter: 'analytics',
    projectName: 'pg-analytics-live',
    editMarker: "name: text('name').notNull(),",
    editTable: 'workspaces',
  },
  {
    starter: 'assistant',
    projectName: 'pg-assistant-live',
    editMarker: "title: text('title').notNull(),",
    editTable: 'threads',
  },
  {
    starter: 'finance',
    projectName: 'pg-finance-live',
    editMarker:
      "reportingCurrency: varchar('reporting_currency', { length: 8 }).notNull().default('USD'),",
    editTable: 'organization_settings',
  },
];

interface ExtractedColumn {
  readonly name: string;
  readonly notNull: boolean;
  readonly primaryKey: boolean;
}

interface ExtractedIndex {
  readonly name: string;
  readonly unique: boolean;
  readonly columns: readonly string[];
}

interface ExtractedFk {
  readonly columns: readonly string[];
  readonly foreignTable: string;
  readonly foreignColumns: readonly string[];
  readonly onDelete: string;
}

interface ExtractedTable {
  readonly name: string;
  readonly columns: readonly ExtractedColumn[];
  readonly primaryKeys: readonly (readonly string[])[];
  readonly uniqueConstraints: readonly (readonly string[])[];
  readonly indexes: readonly ExtractedIndex[];
  readonly foreignKeys: readonly ExtractedFk[];
}

function withDatabaseName(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function runCmd(
  args: readonly string[],
  cwd: string,
  envOverrides: Readonly<Record<string, string | undefined>> = {},
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Deno.env.toObject())) {
    env[key] = value;
  }
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  const out = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    cwd,
    env,
    clearEnv: true,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

function assertOk(
  result: { readonly code: number; readonly stdout: string; readonly stderr: string },
  label: string,
): void {
  assertEquals(
    result.code,
    0,
    `${label} failed (exit ${result.code})\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
  );
}

async function withScratchDatabase(
  baseUrl: string,
  prefix: string,
  fn: (dbUrl: string, dbName: string) => Promise<void>,
): Promise<void> {
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const dbName = `${prefix}_${suffix}`;
  const adminSpace = defineDbSpace('ns_test_admin', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
  const admin = await defineDatabase({
    targets: { admin: postgres({ connection: baseUrl, max: 1 }) },
    spaces: { admin: [adminSpace] },
  }).connect();
  try {
    await admin.spaces.ns_test_admin!.execute(async (d) => {
      await d.execute(sql.raw(`CREATE DATABASE "${dbName}"`));
    });
    try {
      await fn(withDatabaseName(baseUrl, dbName), dbName);
    } finally {
      await admin.spaces.ns_test_admin!.execute(async (d) => {
        await d.execute(sql.raw(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`));
      });
    }
  } finally {
    await admin.close();
  }
}

async function extractPgTableConfigs(projectRoot: string): Promise<readonly ExtractedTable[]> {
  const script = `
    import { isTable } from 'drizzle-orm';
    import { getTableConfig } from 'drizzle-orm/pg-core';
    import * as schema from './spaces/app/schema.ts';

    const tables = [];
    for (const value of Object.values(schema)) {
      if (!isTable(value)) continue;
      const cfg = getTableConfig(value);
      tables.push({
        name: cfg.name,
        columns: cfg.columns.map((c) => ({
          name: c.name,
          notNull: Boolean(c.notNull || c.primary),
          primaryKey: Boolean(c.primary),
        })),
        primaryKeys: cfg.primaryKeys.map((pk) => pk.columns.map((c) => c.name)),
        uniqueConstraints: [
          ...cfg.columns.filter((c) => c.isUnique).map((c) => [c.name]),
          ...cfg.uniqueConstraints.map((u) => u.columns.map((c) => c.name)),
        ],
        indexes: cfg.indexes.map((idx) => ({
          name: idx.config.name,
          unique: Boolean(idx.config.unique),
          columns: idx.config.columns.map((c) => c.name),
        })),
        foreignKeys: cfg.foreignKeys.map((fk) => {
          const ref = fk.reference();
          const target = getTableConfig(ref.foreignTable);
          return {
            columns: ref.columns.map((c) => c.name),
            foreignTable: target.name,
            foreignColumns: ref.foreignColumns.map((c) => c.name),
            onDelete: (fk.onDelete ?? 'no action').toLowerCase(),
          };
        }),
      });
    }
    console.log(JSON.stringify(tables));
  `;
  const res = await runCmd(
    ['eval', '--no-lock', script],
    join(projectRoot, 'database', 'postgres'),
  );
  assertOk(res, 'extractPgTableConfigs');
  return JSON.parse(res.stdout.trim()) as ExtractedTable[];
}

function mapPgDeleteCode(code: string): string {
  switch (code) {
    case 'c':
      return 'cascade';
    case 'r':
      return 'restrict';
    case 'n':
      return 'set null';
    case 'd':
      return 'set default';
    default:
      return 'no action';
  }
}

function readRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

async function collectTsFiles(root: string, subdirs: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for await (const entry of Deno.readDir(dir)) {
      const full = join(dir, entry.name);
      if (entry.isDirectory) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        await walk(full);
      } else if (entry.isFile && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
        out.push(full);
      }
    }
  };
  for (const sub of subdirs) {
    const target = join(root, sub);
    try {
      const stat = await Deno.stat(target);
      if (stat.isDirectory) await walk(target);
    } catch {
      // Optional directory
    }
  }
  return out.sort();
}

async function verifyPgCatalogParity(
  dbUrl: string,
  expectedTables: readonly ExtractedTable[],
): Promise<void> {
  const inspectSpace = defineDbSpace('ns_pg_parity', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
  const db = await defineDatabase({
    targets: { main: postgres({ connection: dbUrl, max: 1 }) },
    spaces: { main: [inspectSpace] },
  }).connect();

  let actualTableNames: string[] = [];
  let actualColumns: { table_name: string; column_name: string; not_null: boolean }[] = [];
  let actualPks: { table_name: string; cols: string }[] = [];
  let actualIndexes: {
    table_name: string;
    index_name: string;
    is_unique: boolean;
    cols: string;
  }[] = [];
  let actualFks: {
    table_name: string;
    cols: string;
    foreign_table: string;
    foreign_cols: string;
    confdeltype: string;
  }[] = [];

  try {
    await db.spaces.ns_pg_parity!.execute(async (d) => {
      const tblRes = await d.execute(sql.raw(`
        SELECT c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relkind = 'r' AND c.relname NOT LIKE '__ns_%'
        ORDER BY c.relname
      `));
      actualTableNames = readRows<{ table_name: string }>(tblRes).map((r) => r.table_name);

      const colRes = await d.execute(sql.raw(`
        SELECT c.relname AS table_name, a.attname AS column_name, a.attnotnull AS not_null
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app' AND c.relkind = 'r' AND c.relname NOT LIKE '__ns_%'
          AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum
      `));
      actualColumns = readRows<(typeof actualColumns)[number]>(colRes);

      const pkRes = await d.execute(sql.raw(`
        SELECT c.relname AS table_name,
               string_agg(a.attname, ',' ORDER BY u.ord) AS cols
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord) ON true
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = u.attnum
        WHERE n.nspname = 'app' AND con.contype = 'p' AND c.relname NOT LIKE '__ns_%'
        GROUP BY c.relname
      `));
      actualPks = readRows<(typeof actualPks)[number]>(pkRes);

      const idxRes = await d.execute(sql.raw(`
        SELECT t.relname AS table_name,
               i.relname AS index_name,
               ix.indisunique AS is_unique,
               string_agg(a.attname, ',' ORDER BY k.ord) AS cols
        FROM pg_index ix
        JOIN pg_class t ON t.oid = ix.indrelid
        JOIN pg_class i ON i.oid = ix.indexrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN LATERAL unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord) ON true
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
        WHERE n.nspname = 'app' AND t.relname NOT LIKE '__ns_%' AND NOT ix.indisprimary
        GROUP BY t.relname, i.relname, ix.indisunique
      `));
      actualIndexes = readRows<(typeof actualIndexes)[number]>(idxRes);

      const fkRes = await d.execute(sql.raw(`
        SELECT c.relname AS table_name,
               string_agg(a.attname, ',' ORDER BY u.ord) AS cols,
               fc.relname AS foreign_table,
               string_agg(fa.attname, ',' ORDER BY u.ord) AS foreign_cols,
               con.confdeltype::text AS confdeltype
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_class fc ON fc.oid = con.confrelid
        JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS u(attnum, fattnum, ord) ON true
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = u.attnum
        JOIN pg_attribute fa ON fa.attrelid = fc.oid AND fa.attnum = u.fattnum
        WHERE n.nspname = 'app' AND con.contype = 'f' AND c.relname NOT LIKE '__ns_%'
        GROUP BY con.oid, c.relname, fc.relname, con.confdeltype
      `));
      actualFks = readRows<(typeof actualFks)[number]>(fkRes);
    });
  } finally {
    await db.close();
  }

  const expectedTableNames = expectedTables.map((t) => t.name).sort();
  assertEquals(actualTableNames, expectedTableNames, 'PG app schema table list mismatch');

  for (const table of expectedTables) {
    const pkCols = new Set<string>([
      ...table.columns.filter((c) => c.primaryKey).map((c) => c.name),
      ...table.primaryKeys.flat(),
    ]);
    const gotCols = actualColumns.filter((c) => c.table_name === table.name);
    assertEquals(
      gotCols.map((c) => ({ name: c.column_name, notNull: c.not_null })),
      table.columns.map((c) => ({ name: c.name, notNull: c.notNull || pkCols.has(c.name) })),
      `PG columns/notNull mismatch on app.${table.name}`,
    );

    const expectedPk = table.primaryKeys.length > 0
      ? table.primaryKeys[0]!.join(',')
      : table.columns.filter((c) => c.primaryKey).map((c) => c.name).join(',');
    const gotPk = actualPks.find((p) => p.table_name === table.name)?.cols ?? '';
    assertEquals(gotPk, expectedPk, `PG primary key mismatch on app.${table.name}`);

    const gotUniqueSets = new Set(
      actualIndexes
        .filter((i) => i.table_name === table.name && i.is_unique)
        .map((i) => i.cols),
    );
    for (const uniq of table.uniqueConstraints) {
      assert(
        gotUniqueSets.has(uniq.join(',')),
        `Missing PG unique constraint/index (${uniq.join(',')}) on app.${table.name}`,
      );
    }

    const gotAllIdx = actualIndexes.filter((i) => i.table_name === table.name);
    for (const idx of table.indexes) {
      const found = gotAllIdx.find(
        (g) => g.cols === idx.columns.join(',') && g.is_unique === idx.unique,
      );
      assert(
        found !== undefined,
        `Missing PG ${idx.unique ? 'unique ' : ''}index (${
          idx.columns.join(',')
        }) on app.${table.name}`,
      );
    }

    const gotFkSigs = actualFks
      .filter((f) => f.table_name === table.name)
      .map((f) =>
        `${f.cols}->${f.foreign_table}(${f.foreign_cols}):${mapPgDeleteCode(f.confdeltype)}`
      )
      .sort();
    const expectedFkSigs = table.foreignKeys
      .map((f) =>
        `${f.columns.join(',')}->${f.foreignTable}(${f.foreignColumns.join(',')}):${f.onDelete}`
      )
      .sort();
    assertEquals(gotFkSigs, expectedFkSigs, `PG foreign keys mismatch on app.${table.name}`);
  }
}

for (const spec of STARTERS) {
  Deno.test({
    name:
      `live PG 18 starter (${spec.starter}): check, migrate, seed, parity, concurrency suite, db generate`,
    ignore: !BASE_PG_URL,
    sanitizeOps: false,
    sanitizeResources: false,
    async fn() {
      const baseUrl = BASE_PG_URL!;
      const tmpParent = join(REPO_ROOT, '.llm', 'tmp');
      await Deno.mkdir(tmpParent, { recursive: true });
      const workRoot = await Deno.makeTempDir({
        dir: tmpParent,
        prefix: `ns-pg18-${spec.starter}-`,
      });
      try {
        const initRes = await runCmd(
          [
            'run',
            '-A',
            '--unstable-kv',
            CLI_DEV_BIN,
            'init',
            spec.projectName,
            '--from',
            spec.starter,
            '--path',
            workRoot,
            '--db',
            'postgres',
            '--ci',
            '--yes',
            '--no-git',
          ],
          REPO_ROOT,
        );
        assertOk(initRes, `init --from ${spec.starter} --db postgres`);
        const projectRoot = join(workRoot, spec.projectName);

        // 1. Strict TypeScript check on the PostgreSQL Drizzle database, service, and contracts.
        const filesToCheck = await collectTsFiles(projectRoot, [
          'database',
          join('services', spec.starter),
          'contracts',
        ]);
        assert(filesToCheck.length >= 10, `Expected >= 10 TS files for ${spec.starter}`);
        const checkRes = await runCmd(['check', '--unstable-kv', ...filesToCheck], projectRoot);
        assertOk(checkRes, `${spec.starter} PG Drizzle + service deno check`);

        await withScratchDatabase(baseUrl, `ns_${spec.starter}`, async (dbUrl) => {
          const pgEnv = {
            ConnectionStrings__main: dbUrl,
            MAIN_URI: dbUrl,
            DATABASE_URL: dbUrl,
            CI: undefined,
            NODE_ENV: undefined,
            NETSCRIPT_ENV: undefined,
          };

          // 2. Migrate, seed, idempotent re-seed, and live catalog check.
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'migrate'], projectRoot, pgEnv),
            `${spec.starter} db migrate`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'seed'], projectRoot, pgEnv),
            `${spec.starter} db seed (1st)`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'seed'], projectRoot, pgEnv),
            `${spec.starter} db seed (2nd idempotent)`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'check', '--live'], projectRoot, pgEnv),
            `${spec.starter} db check --live`,
          );

          // 3. Full getTableConfig <-> live pg_catalog parity proof.
          const expectedTables = await extractPgTableConfigs(projectRoot);
          assert(expectedTables.length >= 10, `Expected >= 10 tables for ${spec.starter}`);
          await verifyPgCatalogParity(dbUrl, expectedTables);

          // 4. Starter's own database concurrency & behavior suite against live PG 18.
          const templatePath = join(
            SHOWCASE_GATE_DIR,
            'database',
            `${spec.starter}-database_test.ts.template`,
          );
          const testTarget = join(
            projectRoot,
            'services',
            spec.starter,
            'src',
            'database_test.ts',
          );
          await Deno.copyFile(templatePath, testTarget);
          const suiteRes = await runCmd(
            ['test', '-A', '--minimum-dependency-age=0', 'src/database_test.ts'],
            join(projectRoot, 'services', spec.starter),
            pgEnv,
          );
          assertOk(suiteRes, `${spec.starter} live PG 18 database_test.ts`);

          // 5. Incremental edit schema.ts -> db generate -> db migrate -> db check --live.
          const schemaPath = join(
            projectRoot,
            'database',
            'postgres',
            'spaces',
            'app',
            'schema.ts',
          );
          const originalSchema = await Deno.readTextFile(schemaPath);
          assert(
            originalSchema.includes(spec.editMarker),
            `Expected marker in ${spec.starter} schema.ts: ${spec.editMarker}`,
          );
          await Deno.writeTextFile(
            schemaPath,
            originalSchema.replace(
              spec.editMarker,
              `${spec.editMarker}\n  auditNote: text('audit_note'),`,
            ),
          );
          assertOk(
            await runCmd(
              ['task', 'netscript', 'db', 'generate', '--name', 'add_audit_note'],
              projectRoot,
              pgEnv,
            ),
            `${spec.starter} db generate --name add_audit_note`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'migrate'], projectRoot, pgEnv),
            `${spec.starter} db migrate (incremental)`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'check'], projectRoot, pgEnv),
            `${spec.starter} db check (incremental)`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'check', '--live'], projectRoot, pgEnv),
            `${spec.starter} db check --live (incremental)`,
          );

          // 6. Verify workspace `deno task db:generate` refreshes snapshot.json and passes live check.
          const afterFirstSchema = await Deno.readTextFile(schemaPath);
          await Deno.writeTextFile(
            schemaPath,
            afterFirstSchema.replace(
              "auditNote: text('audit_note'),",
              "auditNote: text('audit_note'),\n  scriptNote: text('script_note'),",
            ),
          );
          assertOk(
            await runCmd(
              ['task', 'db:generate', '--name', 'add_script_note'],
              join(projectRoot, 'database', 'postgres'),
              pgEnv,
            ),
            `${spec.starter} deno task db:generate --name add_script_note`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'migrate'], projectRoot, pgEnv),
            `${spec.starter} db migrate (db:generate)`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'check'], projectRoot, pgEnv),
            `${spec.starter} db check (db:generate)`,
          );
          assertOk(
            await runCmd(['task', 'netscript', 'db', 'check', '--live'], projectRoot, pgEnv),
            `${spec.starter} db check --live (db:generate)`,
          );

          // Confirm both newly generated columns exist in live PostgreSQL 18.
          const verifySpace = defineDbSpace('ns_pg_col_check', {
            schema: {},
            migrations: [],
            rls: { enabled: false },
          });
          const verifyDb = await defineDatabase({
            targets: { main: postgres({ connection: dbUrl, max: 1 }) },
            spaces: { main: [verifySpace] },
          }).connect();
          let colCount = 0;
          try {
            await verifyDb.spaces.ns_pg_col_check!.execute(async (d) => {
              const rows = await d.execute(sql.raw(`
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'app' AND table_name = '${spec.editTable}' AND column_name IN ('audit_note', 'script_note')
              `));
              colCount = readRows<unknown>(rows).length;
            });
          } finally {
            await verifyDb.close();
          }
          assertEquals(
            colCount,
            2,
            `Expected app.${spec.editTable}.{audit_note,script_note} to exist in PG 18 after incremental migrates`,
          );
        });
      } finally {
        await Deno.remove(workRoot, { recursive: true }).catch(() => {});
      }
    },
  });
}
