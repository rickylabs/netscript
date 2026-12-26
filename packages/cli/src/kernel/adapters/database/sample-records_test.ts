import { assert, assertEquals, assertRejects } from '@std/assert';
import { MemoryFileSystemAdapter } from '../scaffold/memory-fs.ts';
import { Scaffolder } from '../scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../scaffold/template-adapter.ts';
import { renderTemplateAssetSync } from '../templates/template-asset.ts';
import { TEMPLATE_KEYS } from '../../assets/manifest.ts';
import { DatabaseScaffolder } from './scaffolder.ts';
import { generateDrizzleSeedScript } from '../../templates/drizzle/generate-drizzle-scripts.ts';

const moduleUrl = (source: string) => `data:application/typescript,${encodeURIComponent(source)}`;
const sampleSource = renderTemplateAssetSync(TEMPLATE_KEYS.serviceSampleRecords, {
  modelName: 'Shipment',
});
const { createSampleRecords } = await import(moduleUrl(sampleSource));
const orpcServerSpecifier = 'npm:@orpc/server@' +
  JSON.parse(await Deno.readTextFile(new URL('../../../../../../deno.json', import.meta.url)))
    .catalog['@orpc/server'];
const anchor = new Date('2026-11-01T15:00:00Z');

Deno.test('shared sample has forty deterministic neutral rows across sixty UTC days', () => {
  const rows = createSampleRecords(anchor);
  assertEquals(rows, createSampleRecords(new Date(anchor)));
  assertEquals(rows.length, 40);
  assertEquals(Object.keys(rows[0]).sort(), ['createdAt', 'name', 'status']);
  assertEquals(
    new Set(rows.map((row: { status: string }) => row.status)),
    new Set(['active', 'archived']),
  );
  assertEquals(rows[0].name, 'Seed Shipment');
  assertEquals(rows[0].createdAt, '2026-11-01T15:00:00.000Z');
  assertEquals(rows[39].createdAt, '2026-09-03T15:58:00.000Z');
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.createdAt.slice(0, 10), (counts.get(row.createdAt.slice(0, 10)) ?? 0) + 1);
  }
  assert(new Set(counts.values()).size >= 3, 'sample has single days and varied bursts');
  assert(
    rows.every((row: { name: string; createdAt: string }) =>
      !/\d+$/.test(row.name) && !row.createdAt.includes('T00:00:00')
    ),
  );
  assert(
    rows.every((row: { createdAt: string }, index: number) =>
      index === 0 || row.createdAt <= rows[index - 1].createdAt
    ),
    'timestamps and insertion order remain chronological',
  );
});

Deno.test('emitted Drizzle seed populates an empty table, preserves edits on rerun and closes on error', async () => {
  const adapterStubUrl = moduleUrl(`
    export const rows = new Map<number, { name: string; status: string; createdAt: string }>();
    export const appliedSeeds = new Set<string>();
    export let closes = 0;
    let serial: Promise<unknown> = Promise.resolve();
    export let fail = false;
    export function setFail(value = true) { fail = value; }
    export function sqlite(_opts: unknown) { return {}; }
    export function fromAspire(_target: string) { return () => 'file:./memory.db'; }
    export function defineDatabase(_opts: unknown) {
      return {
        connect: async () => ({
          spaces: {
            app: {
              execute: (run: (d: unknown) => Promise<unknown>) =>
                serial = serial.catch(() => {}).then(() => {
                  if (fail) throw new Error('database failure');
                  const d = {
                    run: async (query: { _sql?: string; _seedId?: string }) => {
                      if (query?._seedId) appliedSeeds.add(query._seedId);
                    },
                    all: async (query: { _kind?: string }) => {
                      if (query?._kind === 'check_seed') {
                        return appliedSeeds.has('0001_initial_records') ? [{ ok: 1 }] : [];
                      }
                      if (query?._kind === 'check_empty') {
                        return rows.size > 0 ? [{ ok: 1 }] : [];
                      }
                      return [];
                    },
                    insert: (_table: unknown) => ({
                      values: async (batch: Array<{ name: string; status: string; createdAt: string }>) => {
                        for (const item of batch) rows.set(rows.size + 1, { ...item });
                      },
                    }),
                    transaction: <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(d),
                  };
                  return run(d);
                }),
            },
          },
          close: async () => { closes++; },
        }),
      };
    }
  `);
  const sqlStubUrl = moduleUrl(`
    export function sql(strings: TemplateStringsArray, ...values: unknown[]) {
      const joined = strings.join('?');
      if (joined.includes('SELECT 1 AS ok FROM') && joined.includes('__ns_seeds')) {
        return { _kind: 'check_seed' };
      }
      if (joined.includes('INSERT OR IGNORE INTO') && joined.includes('__ns_seeds')) {
        return { _seedId: String(values[0] ?? '0001_initial_records') };
      }
      return { _sql: joined };
    }
    sql.raw = (raw: string) => {
      if (raw.includes('SELECT 1 AS ok FROM')) return { _kind: 'check_empty' };
      return { _sql: raw };
    };
  `);
  const schemaStubUrl = moduleUrl(`export const shipments = { _name: 'shipments' };`);
  const spaceStubUrl = moduleUrl(`export const appSpace = { id: 'app' };`);

  const adapterStub = await import(adapterStubUrl);
  const source = generateDrizzleSeedScript({
    engine: 'sqlite',
    configKey: 'main',
    modelName: 'Shipment',
    tableName: 'shipments',
  })
    .replace("'@std/path'", JSON.stringify(import.meta.resolve('@std/path')))
    .replace("'drizzle-orm'", JSON.stringify(sqlStubUrl))
    .replace("'@netscript/database-drizzle-sqlite'", JSON.stringify(adapterStubUrl))
    .replace("'../spaces/app/schema.ts'", JSON.stringify(schemaStubUrl))
    .replace("'../spaces/app/space.ts'", JSON.stringify(spaceStubUrl));

  const fixture = await Deno.makeTempDir();
  const marker = new URL(`file://${fixture}/.netscript/sample-seed.json`);
  const emitted = new URL(`file://${fixture}/database/sqlite/scripts/seed.ts`);
  await Deno.mkdir(new URL('./', emitted), { recursive: true });
  await Deno.writeTextFile(emitted, source);
  const { runSeed } = await import(emitted.href);
  try {
    adapterStub.setFail();
    await assertRejects(
      () => runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' }),
      Error,
      'database failure',
    );
    await assertRejects(() => Deno.readTextFile(marker), Deno.errors.NotFound);
    adapterStub.setFail(false);

    // An interrupted private candidate is not a published request.
    await Deno.mkdir(new URL('./', marker), { recursive: true });
    await Deno.writeTextFile(new URL('sample-seed.interrupted.tmp', marker), '{');
    const observed: string[] = [];
    let seeding = true;
    const reader = (async () => {
      while (seeding) {
        try {
          const request = JSON.parse(await Deno.readTextFile(marker));
          assertEquals(request.version, 1);
          observed.push(request.seedId);
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    })();
    try {
      await Promise.all(
        Array.from(
          { length: 8 },
          () => runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' }),
        ),
      );
    } finally {
      seeding = false;
      await reader;
    }
    assertEquals(adapterStub.rows.size, 40);
    const seedRequest = await Deno.readTextFile(marker);
    assertEquals(JSON.parse(seedRequest).version, 1);
    assert(observed.every((id) => id === JSON.parse(seedRequest).seedId));
    // Fresh auto-increment IDs preserve chronology, so the default descending CRUD page is recent.
    const inserted = [...adapterStub.rows.values()];
    assertEquals(inserted[0].name, 'Account review');
    assertEquals(inserted.at(-1).name, 'Seed Shipment');
    adapterStub.rows.get(40).name = 'Owner edited this';
    await runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' });
    assertEquals(adapterStub.rows.size, 40);
    assertEquals(adapterStub.rows.get(40).name, 'Owner edited this');
    assertEquals(adapterStub.closes, 10);
    await Promise.all(
      Array.from({ length: 8 }, () => runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' })),
    );
    assertEquals(await Deno.readTextFile(marker), seedRequest);
    assertEquals(adapterStub.closes, 18);
    adapterStub.setFail();
    await assertRejects(
      () => runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' }),
      Error,
      'database failure',
    );
    assertEquals(adapterStub.closes, 19);
    assertEquals(await Deno.readTextFile(marker), seedRequest);
    adapterStub.setFail(false);
    await Deno.writeTextFile(marker, '{');
    await assertRejects(
      () => runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' }),
      SyntaxError,
    );
    await Deno.writeTextFile(marker, JSON.stringify({ version: 1, seedId: 'corrupt' }));
    await assertRejects(
      () => runSeed({ mode: 'manual', connectionUrl: 'file:./test.db' }),
      Error,
      'Invalid sample seed handoff',
    );
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

for (const engine of ['postgres', 'mysql', 'sqlite', 'turso', 'mssql'] as const) {
  Deno.test(`${engine} generates the neutral portable Drizzle space, DTO contract and idempotent model-named seed`, async () => {
    const fs = new MemoryFileSystemAdapter();
    const adapter = new StringTemplateAdapter(fs);
    const scaffolder = new DatabaseScaffolder(new Scaffolder(adapter, fs), fs, adapter);
    await scaffolder.scaffold({
      projectName: 'sample',
      targetPath: '/project',
      engine,
      modelName: 'Shipment',
      importMode: 'jsr',
    });
    const schema = await fs.readFile(`/project/database/${engine}/spaces/app/schema.ts`);
    for (const column of ['id', 'name', 'status', 'created_at']) {
      assert(schema.includes(`'${column}'`), `${engine} schema omitted ${column}`);
    }
    assert(!/amount|currency|ownerName|reference|updatedAt/.test(schema));
    const dto = await fs.readFile(`/project/database/${engine}/spaces/app/dto.ts`);
    assert(!dto.includes('drizzle-orm'));
    const dtoUrl = moduleUrl(dto.replace("'zod'", JSON.stringify(import.meta.resolve('zod'))));
    const { ShipmentSchema, ShipmentCreateInput } = await import(dtoUrl);
    const sample = { ...createSampleRecords(anchor)[0], id: 1 };
    assertEquals(ShipmentSchema.parse(sample).name, 'Seed Shipment');
    assertEquals(ShipmentCreateInput.parse({ name: 'New record' }), { name: 'New record' });
    const seed = await fs.readFile(`/project/database/${engine}/scripts/seed.ts`);
    assert(seed.includes('d.insert(appSchema.shipments).values('));
    assert(seed.includes('Seed Shipment'));
    const markerUrl = new URL(
      '../../../.netscript/sample-seed.json',
      `file:///project/database/${engine}/scripts/seed.ts`,
    );
    assertEquals(markerUrl.href, 'file:///project/.netscript/sample-seed.json');

    // Execute the real generated service contract with this engine's Drizzle DTO schema.
    const contractSource = renderTemplateAssetSync(TEMPLATE_KEYS.serviceContract, {
      serviceName: 'shipments',
      modelName: 'Shipment',
    })
      .replace("'@database/zod'", JSON.stringify(dtoUrl))
      .replace("'zod'", JSON.stringify(import.meta.resolve('zod')))
      .replace("'@orpc/server'", JSON.stringify(orpcServerSpecifier))
      .replace(
        "'@netscript/contracts'",
        JSON.stringify(new URL('../../../../../contracts/mod.ts', import.meta.url).href),
      )
      .replace(
        "'@netscript/contracts/crud'",
        JSON.stringify(new URL('../../../../../contracts/crud.ts', import.meta.url).href),
      );
    const contract = await import(moduleUrl(contractSource));
    assertEquals(contract.ShipmentsShipmentSchemaV1.parse(sample).status, 'active');
    assertEquals(
      contract.ShipmentsShipmentCreateInputSchemaV1.parse({
        name: 'New record',
        status: 'archived',
      }),
      { name: 'New record', status: 'archived' },
    );
    assertEquals(
      contract.ShipmentsShipmentSchemaV1.safeParse({ ...sample, status: 'invented' }).success,
      false,
    );
    assertEquals(
      contract.ShipmentsShipmentCreateInputSchemaV1.safeParse({
        name: 'New record',
        status: 'invalid',
      }).success,
      false,
    );
    const listSchema = contract.ShipmentsCrudContractV1.list['~orpc'].inputSchemas?.[0];
    assertEquals(
      listSchema.parse({ status: 'active', page: 2, limit: 10, sortBy: 'name', sortOrder: 'asc' })
        .status,
      'active',
    );
    assertEquals(listSchema.safeParse({ status: 'invented' }).success, false);
    const entity = renderTemplateAssetSync(TEMPLATE_KEYS.serviceDomainEntity, {
      searchMode: '',
      serviceName: 'shipments',
      modelName: 'Shipment',
      projectName: 'sample',
    });
    const domain = await import(moduleUrl(entity));
    for (const sortBy of [undefined, 'id', 'unsafe']) {
      assertEquals(domain.listQuery({ page: 1, limit: 10, sortBy, sortOrder: 'desc' }).orderBy, [{
        id: 'desc',
      }]);
    }
    assertEquals(
      domain.listQuery({ page: 2, limit: 10, status: 'active', sortBy: 'name', sortOrder: 'asc' }),
      {
        skip: 10,
        take: 10,
        where: { status: 'active' },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      },
    );
    assertEquals(
      domain.listQuery({ page: 1, limit: 10, sortBy: 'status', sortOrder: 'desc' }).orderBy,
      [{ status: 'desc' }, { id: 'desc' }],
    );
  });
}

Deno.test('memory sample supports status filtering and stable sorting before pagination', async () => {
  const source = renderTemplateAssetSync(TEMPLATE_KEYS.serviceMemoryRepository, {
    serviceName: 'members',
    projectName: 'sample',
    entityName: 'members',
  }).replace("'./sample-records.ts'", JSON.stringify(moduleUrl(sampleSource)));
  const { createMemoryMembersRepository } = await import(moduleUrl(source));
  const repository = createMemoryMembersRepository();
  const query = { offset: 0, limit: 2, status: 'active', sortBy: 'name', sortOrder: 'asc' };
  const first = await repository.list(query);
  const second = await repository.list({ ...query, offset: 2 });
  assertEquals(first.total, 27);
  assert(first.items.every((row: { status: string }) => row.status === 'active'));
  assert(first.items[0].name <= first.items[1].name);
  assert(first.items[1].name <= second.items[0].name);
  // Equal status values exercise ID ties in both directions and across a page boundary.
  const tiedQuery = { ...query, limit: 40, sortBy: 'status' };
  const ascending = await repository.list(tiedQuery);
  const descending = await repository.list({ ...tiedQuery, sortOrder: 'desc' });
  const activeIds = Array.from({ length: 40 }, (_, i) => i + 1).filter((id) => id % 3 !== 0);
  assertEquals(ascending.items.map((row: { id: number }) => row.id), activeIds);
  assertEquals(descending.items.map((row: { id: number }) => row.id), activeIds.toReversed());
  const tiedPage = await repository.list({ ...tiedQuery, sortOrder: 'desc', offset: 2, limit: 2 });
  assertEquals(
    tiedPage.items.map((row: { id: number }) => row.id),
    activeIds.toReversed().slice(2, 4),
  );
  const copy = await repository.updateStatus(first.items[0].id, 'archived');
  assertEquals(copy.status, 'archived');
  assertEquals(first.items[0].status, 'active');
  assertEquals((await createMemoryMembersRepository().list(query)).total, 27);
});

Deno.test('database search uses PostgreSQL insensitive mode without leaking it into SQLite', async () => {
  for (const searchMode of ['', ", mode: 'insensitive' as const"]) {
    const source = renderTemplateAssetSync(TEMPLATE_KEYS.serviceDomainEntity, {
      serviceName: 'shipments',
      modelName: 'Shipment',
      projectName: 'sample',
      searchMode,
    });
    const { listQuery } = await import(moduleUrl(source));
    const query = listQuery({
      page: 2,
      limit: 3,
      search: ' seed ',
      status: 'active',
      sortOrder: 'desc',
    });
    assertEquals(query.where.status, 'active');
    assertEquals(
      query.where.name,
      searchMode ? { contains: 'seed', mode: 'insensitive' } : { contains: 'seed' },
    );
    assertEquals(query.skip, 3);
  }
});

Deno.test('memory search returns a matching total and page for lowercase name', async () => {
  const source = renderTemplateAssetSync(TEMPLATE_KEYS.serviceMemoryRepository, {
    serviceName: 'members',
    projectName: 'sample',
    entityName: 'members',
  }).replace("'./sample-records.ts'", JSON.stringify(moduleUrl(sampleSource)));
  const { createMemoryMembersRepository } = await import(moduleUrl(source));
  const repository = createMemoryMembersRepository();
  const exact = await repository.list({
    offset: 0,
    limit: 2,
    search: 'seed',
    sortOrder: 'desc',
  });
  assertEquals(exact.total, 1);
  assertEquals(exact.items[0].name, 'Seed Shipment');
  const matches = await repository.list({
    offset: 2,
    limit: 3,
    search: 'integration',
    sortOrder: 'desc',
  });
  assertEquals(matches.total, 5);
  assertEquals(matches.items.length, 3);
  assert(matches.items.every((row: { name: string }) => row.name === 'Integration review'));
});

Deno.test('sample records never exceed the seed instant, including early UTC and midnight', () => {
  for (const iso of ['2026-11-01T00:00:00Z', '2026-11-01T01:02:03Z', '2026-11-01T23:59:59Z']) {
    const instant = new Date(iso);
    for (const row of createSampleRecords(instant)) {
      assert(Date.parse(row.createdAt) <= instant.getTime());
    }
  }
});
