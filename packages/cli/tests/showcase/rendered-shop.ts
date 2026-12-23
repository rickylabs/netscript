/** Files of the shop starter outside a project, so that a test can load them. */
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import workspace from '../../../../deno.json' with { type: 'json' };
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';
import { shopDatabaseSpace } from '../../src/kernel/adapters/starters/shop/database-schema.ts';

const starters = fromFileUrl(new URL('../../src/kernel/assets/starters/', import.meta.url));

function addressOf(specifier: string): string {
  const catalog = workspace.catalog as Record<string, string>;
  if (specifier in catalog) return `npm:${specifier}@${catalog[specifier]}`;
  for (const [pkg, version] of Object.entries(catalog)) {
    if (specifier.startsWith(`${pkg}/`)) {
      return `npm:${pkg}@${version}${specifier.slice(pkg.length)}`;
    }
  }
  return import.meta.resolve(specifier);
}

/** A template of the shop, or the one that all starters share. */
async function readStarterTemplate(template: string): Promise<string> {
  const read = (starter: string) =>
    Deno.readTextFile(join(starters, starter, `${template}.template`));
  try {
    return await read('shop');
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return await read('shared');
  }
}

export interface RenderedShop extends AsyncDisposable {
  readonly root: string;
  /** Load one of the rendered files. */
  load<T>(path: string): Promise<T>;
}

/** Render templates of the shop into a new folder. The keys are templates, the values are targets. */
async function renderShop(files: Readonly<Record<string, string>>): Promise<RenderedShop> {
  const root = await Deno.makeTempDir({ prefix: 'shop-starter-' });
  const write = async (path: string, text: string) => {
    const target = join(root, path);
    await Deno.mkdir(dirname(target), { recursive: true });
    await Deno.writeTextFile(target, text);
  };
  const database = toFileUrl(join(root, 'database/mod.ts')).href;
  const bundle = shopDatabaseSpace('sqlite');
  await write(
    'database/schema.ts',
    bundle.schemaTs.replace(
      /from '(drizzle-orm[^']*)'/g,
      (_, specifier) => `from '${addressOf(specifier)}'`,
    ),
  );
  const digestHex = await migrationDigest(bundle.initSql);
  await write(
    'database/mod.ts',
    `import * as appSchema from './schema.ts';\n` +
      `import { defineAppDatabase, defineDbSpace, sqlite } from '${
        addressOf('@netscript/database-drizzle-sqlite')
      }';\n` +
      `import { createSqliteMigrationPort } from '${
        addressOf('@netscript/database-drizzle-sqlite/migrations')
      }';\n` +
      `export { appSchema };\n` +
      `export const appSpace = defineDbSpace('app', {\n` +
      `  schema: appSchema,\n` +
      `  migrations: [{ id: '0001_init', sql: ${JSON.stringify(bundle.initSql)}, digest: ${
        JSON.stringify(digestHex)
      } }],\n` +
      `});\n` +
      `export async function openTestDatabase(file: string) {\n` +
      `  const port = createSqliteMigrationPort({ target: 'main', connection: file, spaces: [appSpace] });\n` +
      `  const plan = await port.plan('main');\n` +
      `  await port.apply(plan);\n` +
      `  await port[Symbol.asyncDispose]();\n` +
      `  return await defineAppDatabase({ target: sqlite({ connection: file }), space: appSpace }).connect();\n` +
      `}\n` +
      `export type AppDb = Awaited<ReturnType<typeof openTestDatabase>>;\n`,
  );
  for (const [template, path] of Object.entries(files)) {
    const source = renderTemplate(await readStarterTemplate(template), {
      projectName: 'my-shop',
      serviceName: 'shop',
      dbEngine: 'sqlite',
    });
    // The files are outside the workspace here, so each package gets its address.
    await write(
      path,
      source.replaceAll("from '@database'", `from '${database}'`).replace(
        /from '((?:@netscript\/|@orpc\/|@std\/|drizzle-orm|zod)[^']*)'/g,
        (_, specifier) => `from '${addressOf(specifier)}'`,
      ),
    );
  }
  return {
    root,
    load: (path) => import(toFileUrl(join(root, path)).href),
    [Symbol.asyncDispose]: () => Deno.remove(root, { recursive: true }),
  };
}

const CONTRACT = { 'service/contract.ts': 'contracts/versions/v1/shop.contract.ts' };

/** The background jobs and the checkout saga, with the contract that they use. */
export const renderJobs = (): Promise<RenderedShop> =>
  renderShop({
    ...CONTRACT,
    'background/services.ts': 'workers/services.ts',
    'background/checkout.ts': 'workers/jobs/checkout.ts',
    'background/fulfil-order.ts': 'workers/jobs/fulfil-order.ts',
    'background/checkout-saga.ts': 'sagas/checkout/checkout-saga.ts',
  });

/** Files of the shop service, with the contract that they use. */
export const renderService = (files: readonly string[]): Promise<RenderedShop> =>
  renderShop({
    ...CONTRACT,
    ...Object.fromEntries(files.map((file) => [`service/${file}`, `services/shop/src/${file}`])),
  });

/** Files of the web app that need nothing but the contract. */
export const renderApp = (files: readonly string[]): Promise<RenderedShop> =>
  renderShop({
    ...CONTRACT,
    'app/lib/scaffold-contract.ts': 'apps/web/lib/scaffold-contract.ts',
    ...Object.fromEntries(files.map((file) => [`app/${file}`, `apps/web/${file}`])),
  });
