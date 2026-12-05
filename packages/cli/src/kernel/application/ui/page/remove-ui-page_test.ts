import { assert, assertEquals, assertRejects } from '@std/assert';
import { MemoryFileSystemAdapter } from '../../../adapters/scaffold/memory-fs.ts';
import { DenoProcess } from '../../../adapters/runtime/process/deno-process.ts';
import { DenoGeneratedSourceFormatter } from '../../../adapters/runtime/process/deno-generated-source-formatter.ts';
import { readTemplateAsset } from '../../../adapters/templates/template-asset.ts';
import { TEMPLATE_KEYS } from '../../../assets/manifest.ts';
import { LEGACY_UI_PAGE_GENERATIONS } from './legacy-page-templates.ts';
import { removeUiPage } from './remove-ui-page.ts';
import { planUiPage, scaffoldUiPage, uiPageFiles } from './web-scaffold.ts';
import type { GeneratedSourceFormatterPort } from '../../../ports/generated-source-formatter-port.ts';

const ROOT = '/workspace/app';
const ROUTER = `${ROOT}/router.ts`;
const PAGE = `${ROOT}/routes/admin/catalog/index.tsx`;
const FORMATTER = {
  formatContents: (files: readonly { readonly content: string }[]) =>
    Promise.resolve(files.map((file) => file.content)),
};

class InterruptedFileSystem extends MemoryFileSystemAdapter {
  failRouterWrite = false;
  failDelete = false;

  override writeFile(path: string, content: string): Promise<void> {
    if (this.failRouterWrite && path === ROUTER) {
      return Promise.reject(new Error('Interrupted write'));
    }
    return super.writeFile(path, content);
  }

  override remove(path: string): Promise<void> {
    if (this.failDelete && path === PAGE) return Promise.reject(new Error('Interrupted delete'));
    return super.remove(path);
  }
}

async function fixture(): Promise<InterruptedFileSystem> {
  const fs = new InterruptedFileSystem();
  await fs.writeFile(
    ROUTER,
    `import { createRouteReference } from '@netscript/fresh/route';
export const appRoutes = {
  home: routes.$route,
} as const;
`,
  );
  await scaffoldUiPage({ projectRoot: ROOT, path: 'admin/catalog' }, fs);
  return fs;
}

Deno.test('page removal writes router before deleting files and can retry that interruption boundary', async () => {
  const fs = await fixture();
  let manifests = 0;
  const remove = () =>
    removeUiPage({ projectRoot: ROOT, path: 'admin/catalog' }, fs, () => {
      manifests++;
      return Promise.resolve();
    }, FORMATTER);
  const before = new Map(fs.getFiles());
  fs.failRouterWrite = true;
  await assertRejects(remove, Error, 'Interrupted write');
  assertEquals(fs.getFiles(), before);
  assertEquals(manifests, 0);
  fs.failRouterWrite = false;
  fs.failDelete = true;
  await assertRejects(remove, Error, 'Interrupted delete');
  assert(await fs.exists(PAGE));
  assert(!(await fs.readFile(ROUTER)).includes('admin.catalog'));
  assertEquals(manifests, 0);
  fs.failDelete = false;
  assertEquals((await remove()).status, 'removed');
  assert(!await fs.exists(PAGE));
  assert(!await fs.exists(`${ROOT}/routes/admin`));
  assert(await fs.exists(`${ROOT}/routes`));
  assertEquals(manifests, 1);
});

Deno.test('missing page with a formatted registration still refuses without mutation', async () => {
  const fs = await fixture();
  await fs.remove(PAGE);
  await fs.writeFile(
    ROUTER,
    `export const appRoutes = {
  'admin.catalog': createRouteReference(
    "/admin/catalog",
    { id: 'admin.catalog', kind: 'page' },
  ),
} as const;
`,
  );
  const before = new Map(fs.getFiles());
  await assertRejects(
    () =>
      removeUiPage(
        { projectRoot: ROOT, path: 'admin/catalog' },
        fs,
        () => Promise.resolve(),
        FORMATTER,
      ),
    Error,
    'page is missing but its registration remains',
  );
  assertEquals(fs.getFiles(), before);
});

Deno.test('page removal unlinks the top-bar entry that ui:add page wrote', async () => {
  const fs = new MemoryFileSystemAdapter();
  const navigationPath = `${ROOT}/navigation.ts`;
  const navigation = await readTemplateAsset(TEMPLATE_KEYS.appNavigation);
  await fs.writeFile(
    ROUTER,
    `import { createRouteReference } from '@netscript/fresh/route';
export const appRoutes = {
  home: routes.$route,
} as const;
`,
  );
  await fs.writeFile(navigationPath, navigation);
  await scaffoldUiPage({ projectRoot: ROOT, path: 'notes' }, fs);
  assert((await fs.readFile(navigationPath)).includes("appRoutes['notes']"));

  const preview = await removeUiPage(
    { projectRoot: ROOT, path: 'notes', dryRun: true },
    fs,
    () => Promise.resolve(),
    FORMATTER,
  );
  assertEquals(preview.navigationChanged, true);
  assert((await fs.readFile(navigationPath)).includes("appRoutes['notes']"));

  const result = await removeUiPage(
    { projectRoot: ROOT, path: 'notes' },
    fs,
    () => Promise.resolve(),
    FORMATTER,
  );
  assertEquals(result.navigationChanged, true);
  assertEquals(await fs.readFile(navigationPath), navigation);
});

Deno.test('page removal works when the app has no navigation.ts', async () => {
  const fs = await fixture();
  const result = await removeUiPage(
    { projectRoot: ROOT, path: 'admin/catalog' },
    fs,
    () => Promise.resolve(),
    FORMATTER,
  );
  assertEquals(result.status, 'removed');
  assertEquals(result.navigationChanged, false);
  assert(!await fs.exists(`${ROOT}/navigation.ts`));
});

Deno.test('page removal ignores the route binding the Fresh generator injects', async () => {
  const fs = await fixture();
  const generated = await fs.readFile(PAGE);
  // What `generate routes` / the Vite plugin writes into every page module (WI-12 binding pass).
  await fs.writeFile(
    PAGE,
    generated
      .replace(
        "import { definePage } from '@app/utils.ts';\n",
        "import { definePage } from '@app/utils.ts';\nimport { routes } from '@app/.generated/routes.ts';\n",
      )
      .replace('definePage()\n', 'definePage()\n  .withRoute(routes.admin.catalog.$route)\n'),
  );
  const result = await removeUiPage(
    { projectRoot: ROOT, path: 'admin/catalog' },
    fs,
    () => Promise.resolve(),
    FORMATTER,
  );
  assertEquals(result.status, 'removed');
  assert(!await fs.exists(PAGE));
});

Deno.test('page removal still refuses a page the author edited', async () => {
  const fs = await fixture();
  await fs.writeFile(PAGE, (await fs.readFile(PAGE)).replace('Start building', 'My notes'));
  await assertRejects(
    () =>
      removeUiPage(
        { projectRoot: ROOT, path: 'admin/catalog' },
        fs,
        () => Promise.resolve(),
        FORMATTER,
      ),
    Error,
    'has diverged',
  );
});

const DATA_PAGE = `${ROOT}/routes/orders/index.tsx`;
const DATA_ISLAND = `${ROOT}/routes/orders/(_islands)/OrdersIsland.tsx`;
const DATA_LOADER = `${ROOT}/routes/orders/(_shared)/query-loaders.ts`;

/** `ui:add page admin/catalog` exactly as the v0.0.7 and v0.0.8 CLIs wrote it. */
const V008_CATALOG_PAGE = `import { appRoutes } from '@app/router.ts';
import { definePage } from '@app/utils.ts';

export const catalogPage = definePage()
  .withRoute(appRoutes['admin.catalog'])
  .withMeta(() => ({ title: 'Catalog' }))
  .withLayer('catalog', () => <main><h1>Catalog</h1></main>, () => ({}))
  .withLayout((slots) => slots.catalog())
  .build();

export const { default: page } = catalogPage;
export { page as default };
`;

/** An app with one generated query client, as `netscript init --service` writes it. */
async function dataApp(): Promise<MemoryFileSystemAdapter> {
  const fs = new MemoryFileSystemAdapter();
  await fs.writeFile(
    ROUTER,
    `import { createRouteReference } from '@netscript/fresh/route';
export const appRoutes = {
  home: routes.$route,
  'orders': createRouteReference('/orders', { id: 'orders', kind: 'page' }),
} as const;
`,
  );
  await fs.writeFile(
    `${ROOT}/lib/orders.ts`,
    `import { createQueryFactories } from '@netscript/sdk/query';
export const ordersName = 'orders';
export const ordersQueries = createQueryFactories({
  service: { contract: ordersContract, client: ordersClient },
}).service;
`,
  );
  await fs.writeFile(
    // The binding resolves contracts two levels above the app root.
    '/contracts/versions/v1/orders.contract.ts',
    `export const OrdersCrudContractV1 = createCrudContract({ resource: 'orders' });\n`,
  );
  return fs;
}

/** Write the data page `orders` as the named released generation wrote it. */
async function writeGeneration(fs: MemoryFileSystemAdapter, id: string): Promise<void> {
  const generation = LEGACY_UI_PAGE_GENERATIONS.find((candidate) => candidate.id === id);
  assert(generation, `unknown generation ${id}`);
  const plan = await planUiPage({ projectRoot: ROOT, path: 'orders', island: true }, fs);
  for (const file of uiPageFiles(plan.context, generation.render(plan.context))) {
    await fs.writeFile(file.path, file.content);
  }
}

function removeOrders(
  fs: MemoryFileSystemAdapter,
  formatter: Pick<GeneratedSourceFormatterPort, 'formatContents'> = FORMATTER,
) {
  return removeUiPage(
    { projectRoot: ROOT, path: 'orders' },
    fs,
    () => Promise.resolve(),
    formatter,
  );
}

Deno.test('a page written by the v0.0.7-v0.0.8 CLI is recognised and removed', async () => {
  const fs = await fixture();
  await fs.writeFile(PAGE, V008_CATALOG_PAGE);
  const result = await removeUiPage(
    { projectRoot: ROOT, path: 'admin/catalog' },
    fs,
    () => Promise.resolve(),
    FORMATTER,
  );
  assertEquals(result.status, 'removed');
  assert(!await fs.exists(PAGE));
  assert(!(await fs.readFile(ROUTER)).includes('admin.catalog'));
});

Deno.test('the frozen v0.0.7-v0.0.8 generation reproduces the released page byte for byte', async () => {
  const fs = await fixture();
  const plan = await planUiPage({ projectRoot: ROOT, path: 'admin/catalog' }, fs);
  const v008 = LEGACY_UI_PAGE_GENERATIONS.find((generation) => generation.id === 'v0.0.7-v0.0.8');
  assert(v008);
  assertEquals(v008.render(plan.context), { page: V008_CATALOG_PAGE });
});

for (const id of ['v0.0.9-v0.0.10', 'v0.0.7-v0.0.8']) {
  Deno.test(`a data page written by the ${id} CLI is removed with its island and loader`, async () => {
    const fs = await dataApp();
    await writeGeneration(fs, id);
    const result = await removeOrders(fs);
    assertEquals(result.status, 'removed');
    assertEquals([...result.files].sort(), [DATA_ISLAND, DATA_LOADER, DATA_PAGE].sort());
    for (const path of result.files) assert(!await fs.exists(path));
    assert(!await fs.exists(`${ROOT}/routes/orders`));
  });
}

Deno.test('a page mixing generations is never deleted', async () => {
  const fs = await dataApp();
  await writeGeneration(fs, 'v0.0.7-v0.0.8');
  const current = await planUiPage({ projectRoot: ROOT, path: 'orders', island: true }, fs);
  const island = current.files.find((file) => file.role === 'island');
  assert(island);
  await fs.writeFile(island.path, island.content);
  const before = new Map(fs.getFiles());
  await assertRejects(() => removeOrders(fs), Error, 'has diverged');
  assertEquals(fs.getFiles(), before);
});

Deno.test('an edited legacy page is never deleted', async () => {
  const fs = await dataApp();
  await writeGeneration(fs, 'v0.0.9-v0.0.10');
  await fs.writeFile(
    DATA_ISLAND,
    (await fs.readFile(DATA_ISLAND)).replace('No records yet', 'Nothing to ship'),
  );
  const before = new Map(fs.getFiles());
  await assertRejects(() => removeOrders(fs), Error, `has diverged: ${DATA_ISLAND}`);
  assertEquals(fs.getFiles(), before);
});

Deno.test('a legacy page the app reformatted with deno fmt is still recognised', async () => {
  const formatter = new DenoGeneratedSourceFormatter(new DenoProcess());
  const fs = await dataApp();
  await writeGeneration(fs, 'v0.0.7-v0.0.8');
  const [page, loader] = await formatter.formatContents([
    { targetPath: DATA_PAGE, content: await fs.readFile(DATA_PAGE) },
    { targetPath: DATA_LOADER, content: await fs.readFile(DATA_LOADER) },
  ]);
  await fs.writeFile(DATA_PAGE, page);
  await fs.writeFile(DATA_LOADER, loader);
  assertEquals((await removeOrders(fs, formatter)).status, 'removed');
});
