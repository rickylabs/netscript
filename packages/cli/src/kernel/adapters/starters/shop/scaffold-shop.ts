import { dirname, join } from '@std/path';
import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import { SHOP_STARTER } from '../../../domain/scaffold/starters.ts';
import { UI_DEFAULT_THEME } from '../../../domain/ui/ui-config.ts';
import { installUiRegistryItems } from '../../../application/ui/registry.ts';
import { TEMPLATE_KEYS } from '../../../assets/manifest.ts';
import { netscriptJsrSpecifier } from '../../../constants/jsr-specifiers.ts';
import { readTemplateAssetSync, renderTemplateAssetSync } from '../../templates/template-asset.ts';
import type { StarterWriterPorts } from '../scaffold-starter.ts';
import { replaceOnce, replaceSection, replaceToEnd } from './edit-source.ts';
import { orderVocabulary, replacedFiles, shopFiles } from './shop-files.ts';

/** Views of the ordinary scaffold that the shop keeps, with its own words. */
const SHARED_VIEWS = [
  'lib/scaffold-contract.ts',
  'lib/scaffold-capabilities.ts',
  'lib/scaffold-plugin-capabilities.ts',
  'islands/RecordTable.tsx',
  'islands/WorkspaceCommands.tsx',
];

/** Components of the registry that the shop uses next to the ones of every app. */
const UI_COMPONENTS = [['button-group', 'ButtonGroup'], ['item', 'Item']] as const;

/** Packages that the sign-in of the shop needs next to the ordinary imports. */
const SIGN_IN_PACKAGES = [
  ['service', '/auth'],
  ['service', '/rate-limit'],
  ['auth-better-auth', ''],
  ['auth-better-auth', '/passwordless'],
  ['email', ''],
  ['email', '/smtp'],
  ['plugin-auth-core', '/sdk'],
] as const;

const SERVICE_BUTTON =
  "{ true && <Button type='link' href={appRoutes.serviceExample.href()}>Open service ↗</Button>}";
const PRODUCTS_BUTTON =
  "<Button type='link' href={appRoutes.products.href()}>View products</Button>";

/** Turn the ordinary scaffold into the shop starter. */
export async function scaffoldShop(
  context: StarterWriterPorts,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const start = performance.now();
  const filesCreated: string[] = [];
  const root = options.targetPath;
  const app = `apps/${options.appName}`;
  const write = async (path: string, source: string) => {
    const absolute = join(root, path);
    await context.scaffolder.createDir(dirname(absolute));
    await context.scaffolder.writeFile(absolute, source, true);
    filesCreated.push(absolute);
  };
  const read = (path: string) => context.fs.readFile(join(root, path));
  const patch = async (path: string, transform: (source: string) => string) =>
    write(path, transform(await read(path)));

  // The ordinary pages become the back office. Read them before their old files go away.
  const [ordersPage, settingsPage, healthPage] = await Promise.all(
    ['records/index', 'settings', 'health']
      .map((page) => read(`${app}/routes/${page}.tsx`)),
  );
  for (const path of replacedFiles(options.appName)) await context.fs.remove(join(root, path));
  const components = await installUiRegistryItems({
    projectRoot: join(root, app),
    names: UI_COMPONENTS.map(([name]) => name),
    overwrite: false,
    theme: UI_DEFAULT_THEME,
  }, { fs: context.fs });
  filesCreated.push(...components.copiedFiles);

  const variables = {
    appName: options.appName,
    projectName: options.name,
    dbEngine: options.dbEngine,
    servicePort: String(options.servicePort),
    // SQLite already ignores the case of plain letters. PostgreSQL has to be asked.
    authProvider: options.dbEngine === 'postgres' ? 'postgresql' : 'sqlite',
    searchMode: options.dbEngine === 'postgres' ? ", mode: 'insensitive' as const" : '',
  };
  for (const [path, template] of shopFiles(options.appName, options.dbEngine)) {
    await write(path, renderTemplateAssetSync(template, variables));
  }
  for (const [route, through] of [['fulfil', 'job'], ['webhook', 'webhook']] as const) {
    await write(
      `${app}/routes/admin/orders/[id]/${route}.ts`,
      renderTemplateAssetSync(TEMPLATE_KEYS.shopFulfilRoute, { through }),
    );
  }
  await patch(
    `database/${options.dbEngine}/schema/schema.prisma`,
    (source) =>
      replaceToEnd(source, 'model Order {', readTemplateAssetSync(TEMPLATE_KEYS.shopSchema)),
  );
  await patch('deno.json', (source) => rootConfiguration(source, options));

  await write(
    `${app}/routes/admin/orders/index.tsx`,
    pageTitle(orderVocabulary(
      replaceOnce(
        replaceOnce(ordersPage, SERVICE_BUTTON, PRODUCTS_BUTTON),
        "'../(_components)/",
        "'../../(_components)/",
      ),
    )),
  );
  await write(`${app}/routes/admin/settings.tsx`, pageTitle(settingsPage));
  await write(`${app}/routes/admin/health.tsx`, systemHealthPage(healthPage));
  await patch(`${app}/routes/(_components)/health-view.tsx`, systemHealthLink);
  await patch(
    `${app}/islands/SettingsForm.tsx`,
    (source) => systemHealthLink(accessSettings(source)),
  );
  await patch(`${app}/utils.ts`, accountState);
  await patch(`${app}/vite.config.ts`, localServer);
  await patch(
    `${app}/components/ui/mod.ts`,
    (source) =>
      source +
      UI_COMPONENTS.map(([name, component]) => `export { ${component} } from './${name}.tsx';\n`)
        .join(''),
  );
  for (const path of SHARED_VIEWS) await patch(`${app}/${path}`, orderVocabulary);
  await patch(`${app}/lib/scaffold-capabilities.ts`, signInCapability);
  await patch(`${app}/lib/scaffold-plugin-capabilities.ts`, sellerOverview);
  await patch('services/shop/src/domain/record-activity.ts', sellerRecord);
  await patch('services/shop/src/adapters/record-activity.ts', sellerActivity);
  await patch(
    `${app}/client.ts`,
    (source) =>
      `${source}\n${
        ['shop', 'store', 'assistant'].map((name) => `import './assets/${name}.css';\n`).join('')
      }`,
  );
  await patch(`${app}/navigation.ts`, navigation);
  await patch(`${app}/routes/_layout.tsx`, layout);
  await patch(`${app}/AGENTS.md`, agentGuide);
  await patch(
    'README.md',
    (source) =>
      replaceOnce(
        source,
        'A NetScript application scaffolded with',
        'Run `deno task setup`, then `deno task aspire:start`. ' +
          'Read [the starter guide](starter/README.md).\n\n' +
          'A NetScript application scaffolded with',
      ),
  );
  if (!options.dryRun) {
    // Load Vite tooling only when writing this starter, preserving ordinary CLI permissions.
    const { writeFreshRouteManifestSync } = await import('../../scaffold/fresh-route-manifest.ts');
    writeFreshRouteManifestSync(join(root, app));
  }
  return {
    filesCreated,
    filesSkipped: [],
    directoriesCreated: [],
    totalOperations: filesCreated.length,
    durationMs: performance.now() - start,
  };
}

function rootConfiguration(source: string, options: ValidatedInitOptions): string {
  const config = JSON.parse(source);
  // Match the existing @netscript/fresh and @netscript/ai dependency pins.
  config.imports['@tanstack/ai'] = 'npm:@tanstack/ai@0.68.0';
  config.imports['@durable-streams/client'] = 'npm:@durable-streams/client@0.2.7';
  config.imports['@durable-streams/tanstack-ai-transport'] =
    'npm:@durable-streams/tanstack-ai-transport@0.0.10';
  config.imports['@std/assert'] = 'jsr:@std/assert@^1';
  config.imports['@std/http/cookie'] = 'jsr:@std/http@^1/cookie';
  for (const [name, subpath] of SIGN_IN_PACKAGES) {
    config.imports[`@netscript/${name}${subpath}`] = netscriptJsrSpecifier(name, subpath);
  }
  config.tasks.setup = 'deno run -A --unstable-kv starter/setup.ts';
  // `--from showcase` keeps the setup task name that its published instructions use.
  if (options.from !== SHOP_STARTER.id) config.tasks['showcase:setup'] = 'deno task setup';
  config.tasks.netscript = options.importMode === 'local'
    ? 'deno run -A packages/cli/bin/netscript-dev.ts'
    : `deno run -A ${netscriptJsrSpecifier('cli')}`;
  return JSON.stringify(config, null, 2) + '\n';
}

function navigation(source: string): string {
  const linked = replaceOnce(
    orderVocabulary(source),
    '  { href: appRoutes.settings.href()',
    "  { href: appRoutes.customers.href(), label: 'Customers', match: 'exact' },\n" +
      "  { href: appRoutes.products.href(), label: 'Products', match: 'prefix' },\n" +
      "  { href: appRoutes.assistant.href(), label: 'Assistant', match: 'exact' },\n" +
      '  { href: appRoutes.settings.href()',
  );
  const edits = [
    ["  { href: appRoutes.examples.href(), label: 'Examples', match: 'prefix' },\n", ''],
    ["  { href: appRoutes.signIn.href(), label: 'Sign in', match: 'exact' },\n", ''],
    ['appRoutes.health.href()', 'appRoutes.systemHealth.href()'],
    ['`/examples/crud`', '`/admin/orders/40`'],
    [
      'return !chromelessRoutePrefixes.some((prefix) => isUnderPrefix(pathname, prefix));',
      'return isUnderPrefix(pathname, appRoutes.dashboard.href());',
    ],
  ] as const;
  return replaceSection(
    edits.reduce((result, [before, after]) => replaceOnce(result, before, after), linked),
    '/**\n * Route prefixes whose pages render their own chrome',
    'function isUnderPrefix',
    '',
  );
}

function layout(source: string): string {
  const icons = replaceSection(
    source,
    '  Records:',
    '  Settings:',
    "  Orders: 'M6 3h9l3 3v15H6z M9 10h6 M9 14h6 M9 18h4',\n" +
      "  Customers: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c0-4 4-6 8-6s8 2 8 6',\n" +
      "  Products: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10',\n" +
      "  Assistant: 'M4 4h16v12H9l-5 4z M8 9h8 M8 12h5',\n",
  );
  const edits = [
    ['navIcons.Records', 'navIcons.Orders'],
    ["import { appTheme } from '@app/lib/theme.ts';\n", ''],
    ['import { Breadcrumb, SidebarShell }', 'import { Breadcrumb, Button, SidebarShell }'],
    ['RootLayout({ Component, url })', 'RootLayout({ Component, state, url })'],
    // The shop opens its sign-in page by itself, and its overview has one address.
    ["  'Sign in': 'M14 4h6v16h-6 M3 12h12 M10 7l5 5-5 5',\n", ''],
    [
      `isCurrentNavigation(item, pathname) ||
                (item.label === 'Overview' && pathname === '/'),`,
      'isCurrentNavigation(item, pathname),',
    ],
  ] as const;
  const shell = edits.reduce(
    (result, [before, after]) => replaceOnce(result, before, after),
    replaceSection(icons, '  Examples:', '  Health:', ''),
  );
  return orderVocabulary(
    replaceSection(
      shell,
      'footer={',
      '      >',
      `footer={state.account && (
          <div class='shop-account'>
            <div>
              <strong>{state.account.name}</strong>
              <span>{state.account.email}</span>
            </div>
            <form method='post' action={appRoutes.signOut.href()} f-client-nav={false}>
              <Button type='submit' variant='outline' size='sm'>Sign out</Button>
            </form>
          </div>
        )}
`,
    ),
  );
}

/** The state of all services is a page of the back office. `/health` is the public check. */
const systemHealthLink = (source: string): string =>
  replaceOnce(source, 'appRoutes.health.', 'appRoutes.systemHealth.');

/** The local inbox shows sign-in codes, so only this computer can open the development server. */
function localServer(source: string): string {
  const build = "'import.meta.env.NETSCRIPT_BUILD': JSON.stringify(command === 'build')";
  const changes: [string, string][] = [
    [
      "  const env = loadEnv(mode, appRoot, '');\n",
      "  const env = loadEnv(mode, appRoot, '');\n" +
      '  // The local inbox shows sign-in codes. With a host that others can reach, it stays closed.\n' +
      "  const host = env.NETSCRIPT_VITE_HOST ?? '127.0.0.1';\n",
    ],
    ["      host: env.NETSCRIPT_VITE_HOST ?? '0.0.0.0',\n", '      host,\n'],
    [
      `    define: { ${build} },\n`,
      `    define: {\n      ${build},\n` +
      "      'import.meta.env.NETSCRIPT_VITE_HOST': JSON.stringify(host),\n    },\n",
    ],
  ];
  return changes.reduce((text, [from, to]) => replaceOnce(text, from, to), source);
}

/** Pages can read the person who is signed in. The guard of the back office sets it. */
function accountState(source: string): string {
  return replaceOnce(
    replaceOnce(
      source,
      "import type { AppTheme } from '@app/lib/theme.ts';\n",
      "import type { AppTheme } from '@app/lib/theme.ts';\n" +
        "import type { Account } from '../../contracts/versions/v1/shop.contract.ts';\n",
    ),
    'export interface State {\n',
    'export interface State {\n  /** The person who is signed in. Every page under `/admin` has one. */\n' +
      '  account?: Account;\n',
  );
}

/** Sign-in is a part of the shop, so it needs no plugin and no identity provider. */
function signInCapability(source: string): string {
  const edits = [
    ['readFile, stat }', 'readFile }'],
    [
      'Connect an identity provider to sign in.',
      'People who work for the shop sign in with a code by email.',
    ],
    [
      'const identity = installed.get(id);',
      "if (id === 'auth') {\n" +
      "            return { id, label: labels[id], state: 'ready', description: descriptions[id] };\n" +
      '          }\n' +
      '          const identity = installed.get(id);',
    ],
  ] as const;
  return edits.reduce(
    (result, [before, after]) => replaceOnce(result, before, after),
    replaceSection(source, "if (id === 'auth') {", "if (!resource && id !== 'ai')", ''),
  );
}

/** A change of an order belongs to the seller of the order. */
function sellerRecord(source: string): string {
  return replaceOnce(
    source,
    '  readonly reference: string;\n',
    '  readonly reference: string;\n  readonly sellerId: number;\n',
  );
}

/** Every seller has its own activity stream, so no seller reads the orders of another one. */
function sellerActivity(source: string): string {
  const edits = [
    [
      "const RECORD_ACTIVITY_PATH = '/scaffold/shop/records';",
      'const activityPath = (sellerId: number) => `/shop/sellers/${sellerId}/activity`;',
    ],
    ['let producer: ReturnType<', 'const producers = new Map<number, ReturnType<'],
    ['>> | undefined;', '>>>();'],
    [
      'if (producer?.closed) producer = undefined;\n        producer ??= createServiceStreamProducer({',
      'const open = producers.get(record.sellerId);\n' +
      '        const producer = open && !open.closed ? open : createServiceStreamProducer({',
    ],
    ['RECORD_ACTIVITY_PATH,', 'activityPath(record.sellerId),'],
    [
      '        const receipt =',
      '        producers.set(record.sellerId, producer);\n        const receipt =',
    ],
  ] as const;
  return edits.reduce((result, [before, after]) => replaceOnce(result, before, after), source);
}

/** Name the page first and then the project, as the other pages of the shop do. */
function pageTitle(source: string): string {
  const title = /title: '([^']+) — ([^']+)'/;
  if (!title.test(source)) throw new Error('The shop starter expects a page with a title.');
  return source.replace(title, "title: '$2 | $1'");
}

/** The overview shows the activity of one seller, and no order numbers of the others. */
function sellerOverview(source: string): string {
  const edits = [
    [
      "import { scaffoldServiceClient } from './scaffold-service-context.ts';\n",
      "import { scaffoldServiceClient } from './scaffold-service-context.ts';\n" +
      "import { shopClient } from './shop.ts';\n",
    ],
    [
      "const ACTIVITY_STREAM_PATH = '/scaffold/shop/records';",
      'const activityPath = (sellerId: number) => `/shop/sellers/${sellerId}/activity`;',
    ],
    [
      '        return { label: job.name, detail: latest?.progressMessage ?? (latest ? ',
      '        // A progress message can name an order of another seller.\n' +
      '        return { label: job.name, detail: (latest ? ',
    ],
    [
      "    if (id === 'streams') {\n",
      "    if (id === 'streams') {\n" +
      "      if (!request) return { state: 'empty', description: 'Sign in to see the activity.' };\n" +
      '      const { client, context } = shopClient(request);\n' +
      '      const { seller } = await client.account.get(undefined, { context });\n' +
      '      if (!seller) {\n' +
      "        return { state: 'unauthorized', description: 'Only staff can see the activity.' };\n" +
      '      }\n',
    ],
    [
      'buildStreamUrl(ACTIVITY_STREAM_PATH, getServiceUrl(name))',
      'buildStreamUrl(activityPath(seller.id), getServiceUrl(name))',
    ],
  ] as const;
  return edits.reduce((result, [before, after]) => replaceOnce(result, before, after), source);
}

function accessSettings(source: string): string {
  return replaceOnce(
    replaceSection(
      source,
      '<p>Sign in through your configured provider.</p>',
      '</section>',
      '<p>{auth.description}</p>',
    ),
    'EmptyState, ',
    '',
  );
}

/** The state of every service, for staff only. `/health` stays a small public answer. */
function systemHealthPage(source: string): string {
  const edits = [
    ["'./(_components)/", "'../(_components)/"],
    ["'./(_shared)/", "'../(_shared)/"],
    ['appRoutes.health)', 'appRoutes.systemHealth)'],
    ['Liveness route for the', 'The state of every service of the'],
  ] as const;
  return edits.reduce(
    (result, [before, after]) => replaceOnce(result, before, after),
    replaceSection(
      source,
      '/**',
      'import HealthView',
      '/** The state of the app and of every service behind it. */\n',
    ),
  );
}

/** Name the files of the shop instead of the example pages that it does not have. */
function agentGuide(source: string): string {
  const examples = [
    [
      'contracts/versions/v1/shop.contract.ts',
      'the contract of the shop service, in the project folder',
    ],
    [
      'routes/admin/_middleware.ts',
      'the guard of the back office, which finds the signed-in person',
    ],
    ['lib/shop.ts', 'typed calls from a page to the shop service and the plugins'],
    ['lib/storefront.ts', 'what the storefront reads, and the start of a checkout'],
    ['routes/products/[slug].tsx', 'a public page that works without JavaScript'],
    ['routes/checkout.tsx', 'a form that keeps its values and shows an error at each field'],
    [
      'routes/admin/products/index.tsx',
      'a list with a search and pages, an unavailable state and an empty state',
    ],
    ['routes/admin/products/[id].tsx', 'a form that changes saved data, for staff only'],
    ['routes/admin/orders/[id].tsx', 'a page for one order, with a typed path parameter'],
    ['routes/admin/orders/[id]/fulfil.ts', 'a form action that starts a background job'],
    [
      'routes/admin/index.tsx',
      'an overview that asks the service for figures instead of reading every order',
    ],
    ['components/ui/mod.ts', 'the app-owned Button, Input, Card, Badge and other UI exports'],
    ['/design/composition', 'the live L0-L4 ownership and layout guide'],
  ];
  const listed = replaceSection(
    source,
    'inspect these local canonical examples:',
    '## Default architecture',
    `inspect these files:\n\n${
      examples.map(([path, purpose]) => `- \`${path}\` - ${purpose}`).join('\n')
    }\n\n`,
  );
  return replaceSection(
    listed,
    '## Copy versus delete',
    'Before finishing,',
    '## Extend the shop\n\n' +
      'Change the contract first, then the use case in `services/shop/src/application/`, its ' +
      'storage in `services/shop/src/adapters/`, and the page last. Every read of the back office ' +
      'names the seller, so keep the seller in new queries. Money is an integer in minor units. ' +
      'The steps of a checkout can run twice, so a new step must not have a second effect.\n\n',
  );
}
