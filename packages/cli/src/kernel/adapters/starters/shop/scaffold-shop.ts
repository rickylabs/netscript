import { dirname, join } from '@std/path';
import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import { SHOP_STARTER } from '../../../domain/scaffold/starters.ts';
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
  'routes/sign-in.tsx',
  'islands/RecordTable.tsx',
  'islands/WorkspaceCommands.tsx',
];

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

  const ordersPage = await read(`${app}/routes/records/index.tsx`);
  for (const path of replacedFiles(options.appName)) await context.fs.remove(join(root, path));

  const variables = {
    appName: options.appName,
    projectName: options.name,
    dbEngine: options.dbEngine,
    servicePort: String(options.servicePort),
    // SQLite already ignores the case of plain letters. PostgreSQL has to be asked.
    searchMode: options.dbEngine === 'postgres' ? ", mode: 'insensitive' as const" : '',
  };
  for (const [path, template] of shopFiles(options.appName, options.dbEngine)) {
    await write(path, renderTemplateAssetSync(template, variables));
  }
  for (const [route, through] of [['fulfil', 'job'], ['webhook', 'webhook']] as const) {
    await write(
      `${app}/routes/orders/[id]/${route}.ts`,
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
    `${app}/routes/orders/index.tsx`,
    orderVocabulary(replaceOnce(ordersPage, SERVICE_BUTTON, PRODUCTS_BUTTON)),
  );
  await patch(
    `${app}/routes/(_components)/dashboard-view.tsx`,
    (source) => orderVocabulary(replaceOnce(source, SERVICE_BUTTON, PRODUCTS_BUTTON)),
  );
  for (const path of SHARED_VIEWS) await patch(`${app}/${path}`, orderVocabulary);
  await patch(
    `${app}/client.ts`,
    (source) => source + "\nimport './assets/shop.css';\nimport './assets/assistant.css';\n",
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
      "  { href: appRoutes.products.href(), label: 'Products', match: 'exact' },\n" +
      "  { href: appRoutes.assistant.href(), label: 'Assistant', match: 'exact' },\n" +
      '  { href: appRoutes.settings.href()',
  );
  return replaceOnce(
    replaceOnce(
      linked,
      "  { href: appRoutes.examples.href(), label: 'Examples', match: 'prefix' },\n",
      '',
    ),
    '`/examples/crud`',
    '`/orders/40`',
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
  return orderVocabulary(
    replaceOnce(
      replaceSection(icons, '  Examples:', '  Health:', ''),
      'navIcons.Records',
      'navIcons.Orders',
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
    ['lib/shop.ts', 'typed calls from a page to the shop service and the plugins'],
    ['routes/products.tsx', 'a page with typed data, an unavailable state and an empty state'],
    ['routes/orders/[id].tsx', 'a page for one order, with a typed path parameter'],
    ['routes/orders/[id]/fulfil.ts', 'a form action that starts a background job'],
    ['routes/(_components)/dashboard-view.tsx', 'server-rendered dashboard composition'],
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
      'Change the contract first, then the use case in `services/shop/src/application/shop.ts`, its ' +
      'storage in `services/shop/src/adapters/`, and the page last. Every read of the back office ' +
      'names the seller, so keep the seller in new queries. Money is an integer in minor units.\n\n',
  );
}
