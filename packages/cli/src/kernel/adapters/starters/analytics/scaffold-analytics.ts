import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import { ANALYTICS_STARTER } from '../../../domain/scaffold/starters.ts';
import { TEMPLATE_KEYS } from '../../../assets/manifest.ts';
import { netscriptJsrSpecifier } from '../../../constants/jsr-specifiers.ts';
import { readTemplateAssetSync } from '../../templates/template-asset.ts';
import { replaceToEnd } from '../edit-source.ts';
import { agentGuide, projectGuide } from '../shared/guides.ts';
import { reportFiles, reportLayers } from '../shared/reports.ts';
import { localServer, signInFiles, signInImports } from '../shared/sign-in.ts';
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
import { analyticsFiles } from './analytics-files.ts';

/** Components of the registry that the analytics app uses next to the ones of every app. */
const UI_COMPONENTS = [['button-group', 'ButtonGroup'], ['item', 'Item']] as const;

/** Turn the ordinary scaffold into the analytics starter. */
export async function scaffoldAnalytics(
  context: StarterWriterPorts,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const project = openStarterProject(context, options);
  const { app, patch } = project;
  const service = ANALYTICS_STARTER.service.name;

  await project.remove(examplePages(options.appName, ANALYTICS_STARTER.service));
  await project.addComponents(UI_COMPONENTS);
  await project.render([
    ...signInFiles(options.appName, service),
    ...reportFiles(options.appName),
    ...workspaceFiles(options.appName),
    ...analyticsFiles(options.appName, options.dbEngine),
  ], {
    ...starterVariables(options, ANALYTICS_STARTER),
    // A report reads several tables at one moment. SQLite has only one isolation level.
    snapshotIsolation: options.dbEngine === 'postgres' ? 'RepeatableRead' : 'Serializable',
  });
  await patch(
    `database/${options.dbEngine}/schema/schema.prisma`,
    (source) =>
      replaceToEnd(source, 'model Site {', readTemplateAssetSync(TEMPLATE_KEYS.analyticsSchema)),
  );
  await patch('deno.json', (source) =>
    starterConfiguration(source, options, {
      ...signInImports(),
      // The service gives every event to the workers.
      '@netscript/sdk/client': netscriptJsrSpecifier('sdk', '/client'),
      '@netscript/plugin-workers-core/contracts/v1': netscriptJsrSpecifier(
        'plugin-workers-core',
        '/contracts/v1',
      ),
    }));
  await patch(
    `${app}/utils.ts`,
    (source) =>
      pageState(source, {
        service,
        types: ['Account', 'Site', 'WorkspaceMembership'],
        fields: STATE,
      }),
  );
  await patch(`${app}/routes/_app.tsx`, reportLayers);
  await patch(`${app}/vite.config.ts`, localServer);
  await patch(`${app}/navigation.ts`, (source) => workspaceNavigation(source, LINKS));
  await patch(
    `${app}/client.ts`,
    (source) => styled(source, 'analytics'),
  );
  await patch(`${app}/AGENTS.md`, (source) => agentGuide(source, AGENT_FILES, EXTEND));
  await patch('README.md', projectGuide);
  return await project.finish();
}

/** The middleware of the pages finds them. */
const STATE = '  /** The person who is signed in. Every page under `/workspaces` has one. */\n' +
  '  account?: Account;\n' +
  '  /** The open workspace with its sites, on every page under its address. */\n' +
  '  workspace?: WorkspaceMembership;\n  sites?: readonly Site[];\n' +
  '  /** The open site, on every page under its address. */\n  site?: Site;\n';

/** The pages of a workspace are in `lib/workspace-navigation.ts`, because their links have names. */
const LINKS = "  { href: appRoutes.workspaces.href(), label: 'Workspaces', match: 'exact' },\n";

const AGENT_FILES = [
  [
    'contracts/versions/v1/analytics.contract.ts',
    'the contract of the service, in the project folder',
  ],
  ['routes/workspaces/_middleware.ts', 'the guard of all pages, which finds the signed-in person'],
  ['routes/workspaces/[workspace]/_middleware.ts', 'the check that the person is a member'],
  ['lib/analytics.ts', 'typed calls from a page to the service'],
  ['lib/workspaces.ts', 'the forms that change workspaces and sites'],
  ['lib/report-texts.ts', 'the words and numbers of a report'],
  [
    'routes/workspaces/[workspace]/index.tsx',
    'a list with an unavailable state and an empty state',
  ],
  ['routes/workspaces/[workspace]/sites/[site]/index.tsx', 'a report for a chosen period'],
  ['routes/workspaces/[workspace]/sites/[site]/settings.tsx', 'a form that keeps its values'],
  ['lib/collect.ts', 'the public address for events of websites'],
  ['components/ui/mod.ts', 'the app-owned Button, Input, Card, Badge and other UI exports'],
  ['/design/composition', 'the live L0-L4 ownership and layout guide'],
] as const;

const EXTEND = '## Extend the analytics\n\n' +
  'Change the contract first, then the use case in `services/analytics/src/application/`, its ' +
  'storage in `services/analytics/src/adapters/`, and the page last. Every read names the ' +
  'workspace and the site, so keep both in new queries. Reports read the totals of a day. Only ' +
  'the last day of the period before is counted from its events, up to the same time of the day. ' +
  'An event can arrive twice, so a new step must not have a second effect.';
