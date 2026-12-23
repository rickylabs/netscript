import { TEMPLATE_KEYS, type TemplateKey } from '../../../assets/manifest.ts';
import type { Starter } from '../../../domain/scaffold/starters.ts';
import { replaceOnce, replaceSection } from '../edit-source.ts';

/** The frame around the pages of a signed-in person, with its page search, forms and first page. */
export const workspaceFiles = (app: string): readonly (readonly [string, TemplateKey])[] => [
  [`apps/${app}/islands/WorkspaceCommands.tsx`, TEMPLATE_KEYS.starterCommands],
  [`apps/${app}/assets/page-form.css`, TEMPLATE_KEYS.starterPageFormCss],
  [`apps/${app}/lib/forms.ts`, TEMPLATE_KEYS.starterForms],
  [`apps/${app}/routes/index.ts`, TEMPLATE_KEYS.starterHomeRoute],
  [`apps/${app}/routes/(_components)/workspace-frame.tsx`, TEMPLATE_KEYS.starterFrame],
];

/** The example pages and their service parts, which a starter with its own pages does not use. */
export const examplePages = (
  app: string,
  { name, model }: Starter['service'],
): readonly string[] => [
  ...[
    `adapters/drizzle-${model.toLowerCase()}-repository.ts`,
    'adapters/record-activity.ts',
    `application/${model.toLowerCase()}.ts`,
    'domain/record-activity.ts',
    `domain/${model.toLowerCase()}.ts`,
    `domain/${model.toLowerCase()}_test.ts`,
  ].map((path) => `services/${name}/src/${path}`),
  ...[
    'WEB-LAYER.md',
    'islands/RecordTable.tsx',
    'islands/SettingsForm.tsx',
    'lib/scaffold-capabilities.ts',
    'lib/scaffold-contract.ts',
    'lib/scaffold-overview.ts',
    'lib/scaffold-plugin-capabilities.ts',
    'lib/scaffold-projections.ts',
    'lib/scaffold-records.ts',
    'routes/(_components)',
    'routes/(_shared)',
    'routes/dashboard.tsx',
    'routes/examples',
    'routes/index.tsx',
    'routes/partials',
    'routes/records',
    'routes/settings.tsx',
  ].map((path) => `apps/${app}/${path}`),
];

/** Replace the links to the example pages. The public pages of a starter bring their own frame. */
export function workspaceNavigation(source: string, links: string): string {
  const linked = replaceSection(
    source,
    "  { href: appRoutes.dashboard.href(), label: 'Overview'",
    "  { href: appRoutes.design.href(), label: 'Design'",
    links,
  );
  return replaceOnce(
    replaceOnce(linked, '`/examples/crud`', '`/design/tokens`'),
    '  appRoutes.signIn.href(),\n];',
    '  appRoutes.signIn.href(),\n  appRoutes.inbox.href(),\n  appRoutes.health.href(),\n];',
  );
}

/** Add what the middleware of a starter finds to the state that every page can read. */
export function pageState(
  source: string,
  { service, types, fields }: { service: string; types: readonly string[]; fields: string },
): string {
  const themed = "import type { AppTheme } from '@app/lib/theme.ts';\n";
  const imported = `import type { ${types.join(', ')} } from ` +
    `'../../contracts/versions/v1/${service}.contract.ts';\n`;
  return replaceOnce(
    replaceOnce(source, themed, themed + imported),
    'export interface State {\n',
    `export interface State {\n${fields}`,
  );
}

/** Load the styles of the shared pages, and then the ones of the starter. */
export const styled = (source: string, starter: string): string =>
  source +
  ['sign-in', 'page-form', 'reports', starter].map((name) => `import './assets/${name}.css';\n`)
    .join('');
