/** Order of the steps of `netscript db adopt`, and the plan that a person confirms. */
import { assertEquals, assertStringIncludes } from '@std/assert';
import {
  type AdoptPreflightReport,
  adoptPrismaDatabase,
  type AdoptPrismaDatabaseRequest,
} from '../../src/kernel/application/database/adopt-prisma-database.ts';
import type { AdoptSchemaPlan } from '../../src/kernel/application/database/adopt-schema-plan.ts';
import { formatAdoptConfirmationSummary } from '../../src/public/features/db/operations/adopt-db-command.ts';

const PREFLIGHT: AdoptPreflightReport = {
  ok: true,
  target: 'main',
  spaces: [{
    spaceId: 'ns_auth',
    status: 'ready',
    tablesInPublic: ['auth_users'],
    tablesInTargetSchema: [],
    w5OnlyTablesToCreate: [],
    canonicalDigest: 'a'.repeat(64),
    plannedSql: ['ALTER TABLE "public"."auth_users"\n  SET SCHEMA "ns_auth"'],
    keptDefinitions: [{ table: 'auth_users', definition: 'index "mine"', text: 'CREATE …' }],
    droppedDefinitions: [{ table: 'auth_users', definition: 'index "old"', text: 'CREATE …' }],
  }],
  unknownColumns: [],
  incompatibleColumns: [],
  checkViolations: [],
  duplicateTables: [],
  lockNotice: 'ALTER COLUMN TYPE rewrites tables under ACCESS EXCLUSIVE lock.',
};
const PLAN: AdoptSchemaPlan = {
  ok: true,
  status: 'convert',
  location: 'database/postgres/schema',
  files: ['database/postgres/schema/shop/orders.prisma'],
  models: [{
    file: 'database/postgres/schema/shop/orders.prisma',
    model: 'Order',
    table: 'orders',
  }],
  pluginModels: [],
  problems: [],
  extensions: ['citext'],
  database: 'matches',
  conflicts: [],
  fromDatabase: [{
    space: 'public',
    table: 'orders',
    part: 'index "orders_open"',
    actual: 'CREATE INDEX orders_open ON orders USING btree (id) WHERE open',
  }],
  onlyInDatabase: [{ space: 'public', table: 'audit', actual: 'table' }],
  changes: [
    { file: 'database/postgres/mod.ts', action: 'create' },
    { file: 'database/postgres/schema/shop/orders.prisma', action: 'remove' },
  ],
};

async function run(
  options: {
    readonly request?: Partial<AdoptPrismaDatabaseRequest>;
    readonly preflight?: Partial<AdoptPreflightReport>;
    readonly plan?: Partial<AdoptSchemaPlan>;
    readonly confirm?: boolean;
  } = {},
): Promise<readonly [exitCode: number, stage: string, steps: readonly string[]]> {
  const steps: string[] = [];
  const step = <T>(name: string, result: T): Promise<T> => {
    steps.push(name);
    return Promise.resolve(result);
  };
  const result = await adoptPrismaDatabase({
    projectRoot: '/unused',
    target: 'main',
    ownerUrl: 'postgresql://127.0.0.1:5432/app',
    ...options.request,
  }, {
    preflight: () => step('preflight', { ...PREFLIGHT, ...options.preflight }),
    draftWorkspace: () => step('draft', { plan: { ...PLAN, ...options.plan } }),
    confirm: () => step('confirm', options.confirm ?? true),
    executeSpaces: () =>
      step('database', { target: 'main', adoptedSpaces: ['ns_auth'], skippedSpaces: [] }),
    applyWorkspace: () => step('files', { filesWritten: [], filesRemoved: [] }),
  });
  return [result.exitCode, result.stage, steps];
}

Deno.test('db adopt plans the database and the files before the first change', async () => {
  const plan = ['preflight', 'draft'];
  assertEquals(await run(), [0, 'completed', [...plan, 'confirm', 'database', 'files']]);
  assertEquals(await run({ request: { yes: true } }), [
    0,
    'completed',
    [...plan, 'database', 'files'],
  ]);
  assertEquals(await run({ request: { dryRun: true } }), [0, 'dry_run', plan]);
  assertEquals(await run({ confirm: false }), [3, 'aborted', [...plan, 'confirm']]);
  const violation = {
    space: 'ns_sagas',
    table: 'saga_instances',
    constraint: 'saga_instances_status_check',
    offendingRows: 2,
  };
  assertEquals(
    await run({ request: { yes: true }, preflight: { ok: false, checkViolations: [violation] } }),
    [2, 'preflight_failed', plan],
  );
  assertEquals(
    await run({
      request: { yes: true },
      plan: { ok: false, problems: [{ file: 'a.prisma', message: 'No.' }] },
    }),
    [2, 'preflight_failed', plan],
  );
  assertEquals(await run({ request: { yes: true, skipWorkspaceCutover: true } }), [
    0,
    'completed',
    ['preflight', 'database'],
  ]);
});

Deno.test('the plan names the SQL, the models, the files and what only the database has', () => {
  const summary = formatAdoptConfirmationSummary(PREFLIGHT, PLAN);
  for (
    const line of [
      'ACCESS EXCLUSIVE',
      '  ALTER TABLE "public"."auth_users" SET SCHEMA "ns_auth";\n',
      '  Stays on the table: "auth_users" index "mine"\n',
      '  Goes with a column that the space does not have: "auth_users" index "old"\n',
      'Models to convert (1):\n  Order -> "orders" (database/postgres/schema/shop/orders.prisma)\n',
      'Definitions taken from the database:\n  "orders" index "orders_open": CREATE INDEX',
      'Only in the database, unchanged:\n  "audit"\n',
      'Extensions that a new database needs:\n  citext\n',
      'Files:\n  create database/postgres/mod.ts\n  remove database/postgres/schema/shop/orders.prisma',
    ]
  ) assertStringIncludes(summary, line);
});
