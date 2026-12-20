import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { walk } from '@std/fs';
import { fromFileUrl, join, relative } from '@std/path';
import { StarterRegistry } from '../../../kernel/application/registries/starter-registry.ts';
import { netscriptJsrSpecifier } from '../../../kernel/constants/jsr-specifiers.ts';
import { ScaffoldValidationError } from '../../../kernel/domain/errors.ts';
import type { InitOptions } from '../../../kernel/domain/scaffold/scaffold-options.ts';
import {
  ANALYTICS_STARTER,
  applyStarter,
  ASSISTANT_STARTER,
  SHOP_STARTER,
} from '../../../kernel/domain/scaffold/starters.ts';

const repository = fromFileUrl(new URL('../../../../../../', import.meta.url));
const defaults: InitOptions = {
  name: 'my-shop',
  importMode: 'local',
  force: false,
  ci: true,
  yes: true,
  dryRun: false,
  noGit: true,
  noAspire: false,
};

// The app checks CSS and SVG files that the workspace TypeScript check does not visit.
async function checkAppFormat(project: string) {
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: join(project, 'apps/portal'),
    args: ['fmt', '--check', '.'],
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const report = decode(result.stdout) + decode(result.stderr);
  assert(
    result.success,
    report.split('\n').filter((line) => /^(from |error)/.test(line)).join('\n') ||
      report.slice(-500),
  );
}

async function netscript(entrypoint: string, ...args: string[]): Promise<string> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', `packages/cli/bin/${entrypoint}`, 'init', ...args],
    cwd: repository,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const output = new TextDecoder().decode(result.stdout);
  assertEquals(result.code, 0, output + new TextDecoder().decode(result.stderr));
  return output;
}

/** Run the tests that the service of a starter brings, as the owner of the project does. */
async function testService(directory: string): Promise<void> {
  // The type check needs the database client that the setup generates.
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['test', '-A', '--no-check', '--no-lock', 'src/'],
    cwd: directory,
    env: { NO_COLOR: '1' },
  }).output();
  const report = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  assertEquals(code, 0, report);
  assertMatch(report, /\b[1-9]\d* passed/);
}

/** The pages and answers of a web app outside one of its folders. */
async function routesOutside(folder: string, routes: string): Promise<string[]> {
  const open: string[] = [];
  for await (const { path } of walk(routes, { includeDirs: false, skip: [/\(\w+\)/] })) {
    const page = relative(routes, path).replaceAll('\\', '/');
    if (!page.startsWith(`${folder}/`)) open.push(page);
  }
  return open.sort();
}

Deno.test('a starter fixes its service and database and rejects other choices', () => {
  const options = applyStarter(SHOP_STARTER, defaults);
  assertEquals(
    [options.serviceName, options.modelName, options.dbEngine, options.includeExampleService],
    ['shop', 'Order', 'sqlite', true],
  );
  assertEquals(
    applyStarter(SHOP_STARTER, { ...defaults, dbEngine: 'postgres' }).dbEngine,
    'postgres',
  );
  for (
    const [invalid, message] of [
      [{ noAspire: true }, 'Remove --no-aspire'],
      [{ dbEngine: 'none' }, '--db sqlite or --db postgres'],
      [{ dbEngine: 'mysql' }, '--db sqlite or --db postgres'],
      [{ serviceName: 'orders' }, 'uses the service "shop"'],
      [{ modelName: 'Invoice' }, 'with the model "Order"'],
    ] as const
  ) {
    assertThrows(
      () => applyStarter(SHOP_STARTER, { ...defaults, ...invalid }),
      ScaffoldValidationError,
      message,
    );
  }
});

Deno.test('the registry resolves current and earlier starter names', () => {
  const starters = new StarterRegistry();
  assertEquals(starters.require('shop'), SHOP_STARTER);
  assertEquals(starters.require('showcase'), SHOP_STARTER);
  assertEquals(starters.require('analytics'), ANALYTICS_STARTER);
  assertEquals(starters.require('assistant'), ASSISTANT_STARTER);
  assertEquals(starters.get('northwind'), undefined);
  const names = starters.entries().flatMap(([key, { id, aliases }]) => {
    assertEquals(key, id);
    return [id, ...aliases];
  });
  assertEquals(new Set(names).size, names.length, 'A name must select one starter');
});

Deno.test('init --list-starters prints the registry without creating a project', async () => {
  const [text, json] = await Promise.all([
    netscript('netscript.ts', '--list-starters'),
    netscript('netscript.ts', '--list-starters', '--json'),
  ]);
  assertStringIncludes(text, `Shop: ${SHOP_STARTER.description}`);
  assertEquals(JSON.parse(json), {
    command: 'init',
    starters: [SHOP_STARTER, ASSISTANT_STARTER, ANALYTICS_STARTER].map((
      { id, aliases, name, description, databases },
    ) => ({ id, aliases, name, description, databases })),
  });
});

Deno.test('published starters import charts from the same release as the CLI', async () => {
  const parent = join(repository, '.llm/tmp', `charts-${crypto.randomUUID()}`);
  try {
    await netscript(
      'netscript.ts',
      'reports',
      '--from',
      'analytics',
      '--path',
      parent,
      '--yes',
      '--ci',
      '--no-git',
    );
    const config = JSON.parse(await Deno.readTextFile(join(parent, 'reports/deno.json')));
    assertEquals(config.imports['@netscript/charts'], netscriptJsrSpecifier('charts'));
  } finally {
    await Deno.remove(parent, { recursive: true });
  }
});

Deno.test('init creates the complete shop under its current and its earlier name', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    const [shop, earlier] = await Promise.all(['shop', 'showcase'].map(async (from) => {
      const path = join(parent, from);
      const args = ['--from', from, '--app-name', 'portal', '--path', path, '--ci', '--yes'];
      if (from === 'showcase') args.push('--preset', 'cupertino');
      await netscript('netscript-dev.ts', 'my-shop', ...args, '--no-git');
      const target = join(path, 'my-shop');
      return {
        target,
        tasks: JSON.parse(await Deno.readTextFile(join(target, 'deno.json'))).tasks,
      };
    }));
    await checkAppFormat(shop.target);
    const read = (path: string) => Deno.readTextFile(join(shop.target, path));
    assert(shop.tasks.setup, 'The documented setup task must exist');
    assert(shop.tasks.netscript, 'The documented CLI task must exist');
    // Published instructions pair `--from showcase` with this task name.
    assertEquals(earlier.tasks, { ...shop.tasks, 'showcase:setup': 'deno task setup' });

    const schema = await read('database/sqlite/schema/schema.prisma');
    const models = ['Seller', 'Product', 'ProductVariant', 'Customer', 'OrderGroup', 'Order'];
    const checkout = ['Checkout', 'CheckoutLine'];
    const accounts = ['SellerMember', 'AuthUser', 'AuthSession', 'AuthAccount', 'AuthVerification'];
    for (const model of [...models, 'OrderLine', ...checkout, ...accounts]) {
      assertEquals(schema.split(`model ${model} {`).length, 2, `One model ${model} is expected`);
    }
    // Every page of the back office is behind the middleware that asks for a sign-in.
    assertEquals(await routesOutside('admin', join(shop.target, 'apps/portal/routes')), [
      '_app.tsx',
      '_layout.tsx',
      'api/assistant/chat.ts',
      'api/assistant/chat/[sessionId].ts',
      'api/assistant/mcp.ts',
      'cart.tsx',
      'checkout.tsx',
      'health.tsx',
      'inbox.tsx',
      'index.tsx',
      'no-access.tsx',
      'orders/[token].tsx',
      'orders/index.tsx',
      'products/[slug].tsx',
      'products/index.tsx',
      'sign-in.tsx',
      'sign-out.ts',
    ]);
    assertStringIncludes(
      await read('apps/portal/routes/admin/_middleware.ts'),
      'if (!account.seller)',
    );
    // The activity belongs to one seller, for the writer and for the reader.
    const activity = '`/shop/sellers/${sellerId}/activity`';
    assertStringIncludes(await read('services/shop/src/adapters/record-activity.ts'), activity);
    assertStringIncludes(
      await read('apps/portal/lib/scaffold-plugin-capabilities.ts'),
      activity,
    );
    const order = await read('apps/portal/routes/admin/orders/[id].tsx');
    assertStringIncludes(order, 'OrderFulfilment');
    // The shop installs both the components and their styles in the customer's app.
    assertStringIncludes(
      await read('apps/portal/islands/SalesCharts.tsx'),
      '@netscript/charts/over-time',
    );
    assertStringIncludes(await read('apps/portal/client.ts'), 'reports.css');
    assertStringIncludes(
      await read('apps/portal/routes/_app.tsx'),
      '@layer theme, base, ns-chart,',
    );
    const styles = await read('apps/portal/assets/styles.css');
    const exports = await read('apps/portal/components/ui/mod.ts');
    for (const part of ['facts', 'price', 'product-card', 'quantity']) {
      assertStringIncludes(exports, `from './${part}.tsx'`);
      assertStringIncludes(styles, `@import './ui/${part}.css'`);
      await Deno.stat(join(shop.target, 'apps/portal/components/ui', `${part}.tsx`));
      await Deno.stat(join(shop.target, 'apps/portal/assets/ui', `${part}.css`));
    }
    const cart = await read('apps/portal/routes/cart.tsx');
    assertStringIncludes(cart, "mode='submit'");
    assertStringIncludes(cart, 'min={0}');
    assertStringIncludes(cart, 'max={line.available}');
    // A new list or variant starts with the values for that address.
    const filters = await read('apps/portal/islands/CatalogueFilters.tsx');
    assertStringIncludes(filters, 'f-client-nav={false}');
    assertStringIncludes(filters, "defaultValue={query.search ?? ''}");
    assertStringIncludes(filters, 'defaultValue={query.sort}');
    const catalogue = await read('apps/portal/routes/products/index.tsx');
    assertStringIncludes(catalogue, 'key={listAddress(query, { page: query.page })}');
    const product = await read('apps/portal/routes/products/[slug].tsx');
    assertStringIncludes(product, 'key={selected.id}');
    assertStringIncludes(product, 'label={`${product.name}, ${selected.name}`}');
    // The shop has its own pages, so the app does not ship the example pages of the scaffold.
    for (const path of ['routes/examples', 'routes/partials', 'routes/records', 'WEB-LAYER.md']) {
      await assertRejects(() => Deno.stat(join(shop.target, 'apps/portal', path)));
    }
    assertStringIncludes(await read('README.md'), 'Run `deno task setup`');
    // PostgreSQL has to be asked to ignore the case of a search. SQLite does it by itself.
    const store = 'services/shop/src/adapters/prisma-shop-store.ts';
    assert(!(await read(store)).includes('mode:'));
    await netscript(
      'netscript-dev.ts',
      'pg-shop',
      '--from',
      'shop',
      '--db',
      'postgres',
      '--path',
      parent,
      '--ci',
      '--yes',
      '--no-git',
    );
    assertStringIncludes(
      await Deno.readTextFile(join(parent, 'pg-shop', store)),
      "contains: search, mode: 'insensitive' as const",
    );
    assertStringIncludes(
      await Deno.readTextFile(join(parent, 'pg-shop/services/shop/src/adapters/sign-in.ts')),
      "provider: 'postgresql'",
    );
    const setup = await read('starter/setup.ts');
    for (const plugin of ['workers', 'sagas', 'triggers', 'streams']) {
      assertStringIncludes(setup, `'${plugin}'`);
    }
    // The local inbox shows sign-in codes, so the development server stays on this computer.
    const vite = await read('apps/portal/vite.config.ts');
    assertStringIncludes(vite, "const host = env.NETSCRIPT_VITE_HOST ?? '127.0.0.1';");
    assertStringIncludes(vite, "'import.meta.env.NETSCRIPT_VITE_HOST': JSON.stringify(host)");
    assert(!vite.includes('0.0.0.0'));
    // The shop signs people in by itself.
    assert(!setup.includes("'auth'"));
    assertStringIncludes(await read('services/shop/src/adapters/sign-in.ts'), "provider: 'sqlite'");
    assertStringIncludes(await read('contracts/versions/v1/mod.ts'), 'shop: ShopV1');

    await testService(join(shop.target, 'services/shop'));

    // Storefront and back office share a brand. Page titles keep the project name.
    assertStringIncludes(await read('apps/portal/routes/_layout.tsx'), '>Forma</span>');
    assertStringIncludes(await read('apps/portal/routes/admin/index.tsx'), 'Overview | my-shop');
    assertStringIncludes(await read('apps/portal/static/pictures/studio.svg'), 'data:image/jpeg');
    assertEquals(
      JSON.parse(await read('apps/portal/components.json')).settings.primary,
      '#a33b19',
    );
    assertEquals(JSON.parse(await read('apps/portal/tokens.config.json')).preset, 'studio-utility');
    assertEquals(
      JSON.parse(
        await Deno.readTextFile(
          join(earlier.target, 'apps/portal/tokens.config.json'),
        ),
      ).preset,
      'cupertino',
    );
    const sampleName = /northwind/i;
    const leftovers: string[] = [];
    const skip = [/[\\/]node_modules$/, /[\\/]my-shop[\\/](?:packages|plugins)$/];
    for await (const entry of walk(shop.target, { includeDirs: false, skip })) {
      const path = relative(shop.target, entry.path);
      if (
        /northwind|showcase/i.test(path) || sampleName.test(await Deno.readTextFile(entry.path))
      ) {
        leftovers.push(path);
      }
    }
    assertEquals(leftovers, []);
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});

Deno.test('init creates the complete analytics app for both databases', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    await Promise.all(['sqlite', 'postgres'].map((engine) => {
      const args = ['--from', 'analytics', '--app-name', 'portal', '--db', engine];
      return netscript(
        'netscript-dev.ts',
        engine,
        ...args,
        ...['--path', parent, '--ci', '--yes', '--no-git'],
      );
    }));
    await checkAppFormat(join(parent, 'sqlite'));
    const read = (path: string) => Deno.readTextFile(join(parent, path));
    for (
      const [engine, provider, isolation] of [
        ['sqlite', 'sqlite', 'Serializable'],
        ['postgres', 'postgresql', 'RepeatableRead'],
      ]
    ) {
      const source = `${engine}/services/analytics/src/adapters`;
      assertStringIncludes(await read(`${source}/sign-in.ts`), `provider: '${provider}'`);
      assertStringIncludes(await read(`${source}/prisma-reports.ts`), `'${isolation}'`);
      const schema = await read(`${engine}/database/${engine}/schema/schema.prisma`);
      for (const model of ['Workspace', 'Site', 'AnalyticsEvent', 'DailyTotal', 'AuthUser']) {
        assertEquals(schema.split(`model ${model} {`).length, 2, `One model ${model} is expected`);
      }
    }

    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/components.json')).settings.primary,
      '#4542c6',
    );
    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/tokens.config.json')).preset,
      'studio-ledger',
    );
    assertStringIncludes(
      await read('sqlite/apps/portal/routes/(_components)/workspace-frame.tsx'),
      '>Relay</span>',
    );
    assertStringIncludes(await read('sqlite/apps/portal/islands/TrafficCharts.tsx'), 'setCompare');
    // Rankings and the lists in the live report keep their columns on a phone.
    const app = 'sqlite/apps/portal';
    for (
      const [file, count] of [
        ['routes/(_components)/ranked-list.tsx', 1],
        ['islands/LiveReport.tsx', 2],
        ['routes/workspaces/[workspace]/sites/[site]/events.tsx', 1],
      ] as const
    ) {
      assertEquals((await read(`${app}/${file}`)).split("layout='row'").length - 1, count);
    }
    // Every page of a workspace is behind the middleware that asks for a sign-in.
    assertEquals(await routesOutside('workspaces', join(parent, 'sqlite/apps/portal/routes')), [
      '_app.tsx',
      '_layout.tsx',
      'api/collect.ts',
      'health.tsx',
      'inbox.tsx',
      'index.ts',
      'sign-in.tsx',
      'sign-out.ts',
    ]);
    assertStringIncludes(await read('sqlite/README.md'), 'Run `deno task setup`');
    assertStringIncludes(await read('sqlite/apps/portal/vite.config.ts'), "?? '127.0.0.1';");

    // The setup puts the background files at the same place in the project.
    const setup = await read('sqlite/starter/setup.ts');
    const resources = join(parent, 'sqlite/starter/resources');
    for await (const { path } of walk(resources, { includeDirs: false })) {
      assertStringIncludes(setup, `'${relative(resources, path).replaceAll('\\', '/')}'`);
    }
    await testService(join(parent, 'sqlite/services/analytics'));
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});

Deno.test('init creates the complete assistant app for both databases', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    await Promise.all(['sqlite', 'postgres'].map((engine) => {
      const args = ['--from', 'assistant', '--app-name', 'portal', '--db', engine];
      return netscript(
        'netscript-dev.ts',
        engine,
        ...args,
        ...['--path', parent, '--ci', '--yes', '--no-git'],
      );
    }));
    await checkAppFormat(join(parent, 'sqlite'));
    const read = (path: string) => Deno.readTextFile(join(parent, path));
    for (const [engine, provider] of [['sqlite', 'sqlite'], ['postgres', 'postgresql']]) {
      const source = `${engine}/services/assistant/src/adapters`;
      assertStringIncludes(await read(`${source}/sign-in.ts`), `provider: '${provider}'`);
      // SQLite ignores the case of a search by itself.
      const search = await read(`${source}/prisma-notes.ts`);
      assertEquals(search.includes("mode: 'insensitive'"), engine === 'postgres');
      const schema = await read(`${engine}/database/${engine}/schema/schema.prisma`);
      for (const model of ['Thread', 'Turn', 'Action', 'Note', 'Task', 'AuthUser']) {
        assertEquals(schema.split(`model ${model} {`).length, 2, `One model ${model} is expected`);
      }
    }

    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/components.json')).settings.primary,
      '#08705b',
    );
    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/tokens.config.json')).preset,
      'studio-cloud',
    );
    assertStringIncludes(
      await read('sqlite/apps/portal/routes/(_components)/workspace-frame.tsx'),
      '>Cove</span>',
    );
    assertStringIncludes(await read('sqlite/apps/portal/static/cove.svg'), '<svg');
    // Every page of a chat, a note or a task is behind the middleware that asks for a sign-in.
    assertEquals(await routesOutside('(signed-in)', join(parent, 'sqlite/apps/portal/routes')), [
      '_app.tsx',
      '_layout.tsx',
      'health.tsx',
      'inbox.tsx',
      'index.ts',
      'sign-in.tsx',
      'sign-out.ts',
    ]);
    assertStringIncludes(await read('sqlite/README.md'), 'Run `deno task setup`');
    assertStringIncludes(await read('sqlite/apps/portal/vite.config.ts'), "?? '127.0.0.1';");

    // The setup puts the background files at the same place in the project.
    const setup = await read('sqlite/starter/setup.ts');
    const resources = join(parent, 'sqlite/starter/resources');
    for await (const { path } of walk(resources, { includeDirs: false })) {
      assertStringIncludes(setup, `'${relative(resources, path).replaceAll('\\', '/')}'`);
    }
    await testService(join(parent, 'sqlite/services/assistant'));
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});

Deno.test('a dry run plans the example service and the starter and writes nothing', async () => {
  const parent = join(repository, '.llm/tmp', `dry-run-${crypto.randomUUID()}`);
  const choices = [
    ['--service', '--db', 'sqlite'],
    ['--from', 'shop'],
    ['--from', 'assistant'],
    ['--from', 'analytics'],
  ];
  const plans = choices.map(async (flags, i) => {
    const args = [...flags, '--path', parent, '--yes', '--dry-run', '--json'];
    const plan = JSON.parse(await netscript('netscript.ts', `planned-${i}`, ...args));
    assertEquals(plan.project.dryRun, true);
    assertEquals(plan.project.database, 'sqlite');
    return plan;
  });
  const [service, ...starters] = await Promise.all(plans);
  assert(service.totals.filesCreated > 200, `${service.totals.filesCreated} files planned`);
  for (const starter of starters) {
    // A starter is the service project with its own files.
    assert(starter.totals.filesCreated > service.totals.filesCreated);
    assert(starter.nextSteps.includes('deno task setup'));
  }
  await assertRejects(() => Deno.stat(parent), Deno.errors.NotFound);
});
