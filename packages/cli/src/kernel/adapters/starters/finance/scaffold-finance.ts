import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { DbEngine } from '../../../domain/db-engine.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import { FINANCE_STARTER } from '../../../domain/scaffold/starters.ts';
import { netscriptJsrSpecifier } from '../../../constants/jsr-specifiers.ts';
import { replaceOnce } from '../edit-source.ts';
import { writeStarterAppSpace } from '../shared/database-space.ts';
import { agentGuide, projectGuide } from '../shared/guides.ts';
import { localServer, signInImports } from '../shared/sign-in.ts';
import {
  examplePages,
  pageState,
  styled,
  workspaceFiles,
  workspaceNavigation,
} from '../shared/workspace.ts';
import {
  openStarterProject,
  starterConfiguration,
  starterVariables,
  type StarterWriterPorts,
} from '../starter-project.ts';
import { financeDatabaseSpace } from './database-schema.ts';
import { financeFiles } from './finance-files.ts';

/** Registry components installed on top of the standard scaffold UI set. */
const UI_COMPONENTS = [
  ['button-group', 'ButtonGroup'],
  ['item', 'Item'],
  ['facts', 'Facts'],
  ['stepper'],
  ['toggle-group'],
  ['input-group'],
  ['input-otp'],
  ['alert-dialog'],
  ['collapsible'],
] as const;

/** Turn the ordinary scaffold into the finance starter. */
export async function scaffoldFinance(
  context: StarterWriterPorts,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const project = openStarterProject(context, options);
  const { app, patch } = project;
  const service = FINANCE_STARTER.service.name;

  await project.remove([
    ...examplePages(options.appName, FINANCE_STARTER.service),
    `${app}/routes/sign-in.tsx`,
  ]);
  await project.addComponents(UI_COMPONENTS);
  await project.render(
    [
      ...workspaceFiles(options.appName),
      ...financeFiles(options.appName, options.dbEngine),
    ],
    starterVariables(options, FINANCE_STARTER),
  );
  const dbEngine = options.dbEngine as DbEngine;
  await writeStarterAppSpace(project, dbEngine, financeDatabaseSpace(dbEngine));
  await patch('deno.json', (source) =>
    starterConfiguration(source, options, {
      ...signInImports(),
      '@netscript/sdk/client': netscriptJsrSpecifier('sdk', '/client'),
      '@netscript/sdk/discovery': netscriptJsrSpecifier('sdk', '/discovery'),
      '@netscript/plugin-workers-core/contracts/v1': netscriptJsrSpecifier(
        'plugin-workers-core',
        '/contracts/v1',
      ),
      '@netscript/plugin-sagas-core': netscriptJsrSpecifier('plugin-sagas-core'),
      '@netscript/plugin-sagas-core/contracts/v1': netscriptJsrSpecifier(
        'plugin-sagas-core',
        '/contracts/v1',
      ),
      '@netscript/charts': netscriptJsrSpecifier('charts'),
    }));
  await patch(
    `${app}/utils.ts`,
    (source) =>
      pageState(source, {
        service,
        types: ['Account'],
        fields: STATE,
      }),
  );
  await patch(`${app}/vite.config.ts`, localServer);
  await patch(
    `${app}/navigation.ts`,
    (source) =>
      replaceOnce(
        workspaceNavigation(source, LINKS),
        '  appRoutes.health.href(),\n];',
        '  appRoutes.health.href(),\n  appRoutes.noAccess.href(),\n];',
      ),
  );
  await patch(`${app}/client.ts`, (source) => styled(source, 'finance'));
  await patch(`${app}/AGENTS.md`, (source) => agentGuide(source, AGENT_FILES, EXTEND));
  await patch('README.md', projectGuide);
  return await project.finish();
}

const STATE =
  '  /** The signed-in team member with active role and permissions. Every signed-in page has one. */\n' +
  '  account?: Account;\n';

const LINKS = "  { href: appRoutes.overview.href(), label: 'Overview', match: 'exact' },\n" +
  "  { href: appRoutes.invoices.href(), label: 'Invoices', match: 'prefix' },\n" +
  "  { href: appRoutes.expenses.href(), label: 'Expenses', match: 'prefix' },\n" +
  "  { href: appRoutes.payments.href(), label: 'Payments', match: 'exact' },\n" +
  "  { href: appRoutes.imports.href(), label: 'Imports', match: 'prefix' },\n" +
  "  { href: appRoutes.audit.href(), label: 'Audit log', match: 'exact' },\n" +
  "  { href: appRoutes.team.href(), label: 'Team', match: 'exact' },\n" +
  "  { href: appRoutes.webhooks.href(), label: 'Webhooks', match: 'exact' },\n";

const AGENT_FILES = [
  [
    'contracts/versions/v1/finance.contract.ts',
    'the v1 service contract, schemas, and 16 finance permissions',
  ],
  [
    'contracts/versions/v1/finance-import.ts',
    'the columns of an import file and the check of each value, for the service and the browser',
  ],
  ['routes/(signed-in)/_middleware.ts', 'the signed-in guard requiring an assigned team role'],
  ['lib/finance.ts', 'typed finance service client and local webhook sink loader'],
  ['lib/sign-in.ts', 'multi-provider sign-in (password, email code, scanner-safe magic link)'],
  ['lib/navigation.ts', 'permission-filtered sidebar links for all eight screens'],
  ['routes/(_components)/finance-parts.tsx', 'amounts, people, states and titled sections'],
  ['routes/(_components)/finance-lists.tsx', 'the tabs, the search and the pages of every list'],
  ['routes/(_components)/side-panel.tsx', 'forms that open beside a page'],
  ['routes/(_components)/invoice-print.tsx', 'the invoice on paper, as the customer gets it'],
  ['routes/(_components)/overview-charts.tsx', 'money in and out, spending and top customers'],
  ['routes/(_components)/open-invoices.tsx', 'open invoices on a line of time'],
  ['islands/CashFlowChart.tsx', 'cash flow in two views'],
  ['islands/auth/SignInMethods.tsx', 'the ways to sign in, in one card'],
  ['islands/auth/MagicLinkConfirm.tsx', 'fragment-to-POST magic link confirmation island'],
  [
    'assets/finance.css',
    'page layout, with every color, corner, font and text size from the theme',
  ],
  ['components/ui/mod.ts', 'app-owned Fresh UI components'],
  ['/design/composition', 'the live L0-L4 ownership and layout guide'],
] as const;

const EXTEND = '## Extend the finance app\n\n' +
  'Change `contracts/versions/v1/finance.contract.ts` first, add the permission check in ' +
  '`services/finance/src/routers/v1.ts` and `services/finance/src/tests/access_test.ts`, then ' +
  'update the application use case, Drizzle adapter (always writing `appendAuditInTx` inside ' +
  'the same `inTx` transaction), and Fresh UI route. Build pages from `components/ui` and the ' +
  'parts in `routes/(_components)`. Keep `assets/finance.css` strictly on `--ns-*` design tokens ' +
  'without fixed colors or font families.';
