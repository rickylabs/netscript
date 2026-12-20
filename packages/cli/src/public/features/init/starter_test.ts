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
import { ScaffoldValidationError } from '../../../kernel/domain/errors.ts';
import type { InitOptions } from '../../../kernel/domain/scaffold/scaffold-options.ts';
import { applyStarter, SHOP_STARTER } from '../../../kernel/domain/scaffold/starters.ts';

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
  const { id, aliases, name, description, databases } = SHOP_STARTER;
  assertEquals(JSON.parse(json), {
    command: 'init',
    starters: [{ id, aliases, name, description, databases }],
  });
});

Deno.test('init creates the complete shop under its current and its earlier name', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    const [shop, earlier] = await Promise.all(['shop', 'showcase'].map(async (from) => {
      const path = join(parent, from);
      const args = ['--from', from, '--app-name', 'portal', '--path', path, '--ci', '--yes'];
      await netscript('netscript-dev.ts', 'my-shop', ...args, '--no-git');
      const target = join(path, 'my-shop');
      return {
        target,
        tasks: JSON.parse(await Deno.readTextFile(join(target, 'deno.json'))).tasks,
      };
    }));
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
    const pages = join(shop.target, 'apps/portal/routes');
    const open: string[] = [];
    for await (const { path } of walk(pages, { includeDirs: false, skip: [/\(\w+\)/] })) {
      const page = relative(pages, path).replaceAll('\\', '/');
      if (!page.startsWith('admin/')) open.push(page);
    }
    assertEquals(open.sort(), [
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
    assertStringIncludes(setup, "run('db', 'seed')");
    assertStringIncludes(await read('contracts/versions/v1/mod.ts'), 'shop: ShopV1');

    // The service brings its own tests. They run here as they do for the owner of the shop, except
    // for the type check, which needs the database client that the setup generates.
    const tests = await new Deno.Command(Deno.execPath(), {
      args: ['test', '-A', '--no-check', '--no-lock', 'src/'],
      cwd: join(shop.target, 'services/shop'),
      env: { NO_COLOR: '1' },
    }).output();
    const report = new TextDecoder().decode(tests.stdout) + new TextDecoder().decode(tests.stderr);
    assertEquals(tests.code, 0, report);
    assertMatch(report, /\b[1-9]\d* passed/);

    // The app carries its own name, and no name of the sample that it came from.
    assertStringIncludes(await read('apps/portal/routes/_layout.tsx'), '>my-shop</span>');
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

Deno.test('a dry run plans the example service and the starter and writes nothing', async () => {
  const parent = join(repository, '.llm/tmp', `dry-run-${crypto.randomUUID()}`);
  const plans = [['--service', '--db', 'sqlite'], ['--from', 'shop']].map(async (flags, i) => {
    const args = [...flags, '--path', parent, '--yes', '--dry-run', '--json'];
    const plan = JSON.parse(await netscript('netscript.ts', `planned-${i}`, ...args));
    assertEquals(plan.project.dryRun, true);
    assertEquals(plan.project.database, 'sqlite');
    return plan;
  });
  const [service, shop] = await Promise.all(plans);
  // The shop is the service project with the files of the starter.
  assert(shop.totals.filesCreated > service.totals.filesCreated);
  assert(service.totals.filesCreated > 200, `${service.totals.filesCreated} files planned`);
  assert(shop.nextSteps.includes('deno task setup'));
  await assertRejects(() => Deno.stat(parent), Deno.errors.NotFound);
});
