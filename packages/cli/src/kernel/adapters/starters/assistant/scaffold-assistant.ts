import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../../domain/scaffold/scaffold-options.ts';
import { ASSISTANT_STARTER } from '../../../domain/scaffold/starters.ts';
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
import { assistantFiles } from './assistant-files.ts';

/** Components of the registry that the assistant app uses next to the ones of every app. */
const UI_COMPONENTS = [
  ['button-group', 'ButtonGroup'],
  ['item', 'Item'],
  ['facts'],
  ['markdown'],
  ['message'],
  ['prompt-input'],
  ['tool-approval-card'],
  ['tool-call-card'],
] as const;

/** Parts of packages that the service, the worker and the streams host import. */
const PACKAGES = [
  ['ai', '/agent'],
  ['ai', '/anthropic'],
  ['ai', '/contracts'],
  ['ai', '/openai-compatible'],
  ['ai', '/openrouter'],
  ['ai', '/ports'],
  ['ai', '/tools'],
  ['config', ''],
  ['fresh', '/ai'],
  ['plugin-workers-core', '/contracts/v1'],
  ['sdk', '/client'],
] as const;

/** Turn the ordinary scaffold into the assistant starter. */
export async function scaffoldAssistant(
  context: StarterWriterPorts,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const project = openStarterProject(context, options);
  const { app, patch } = project;
  const service = ASSISTANT_STARTER.service.name;

  await project.remove(examplePages(options.appName, ASSISTANT_STARTER.service));
  await project.addComponents(UI_COMPONENTS);
  await project.render([
    ...signInFiles(options.appName, service),
    ...reportFiles(options.appName),
    ...workspaceFiles(options.appName),
    ...assistantFiles(options.appName, options.dbEngine),
  ], {
    ...starterVariables(options, ASSISTANT_STARTER),
    // SQLite already ignores the case of plain letters. PostgreSQL has to be asked.
    searchMode: options.dbEngine === 'postgres' ? ", mode: 'insensitive' as const" : '',
    streamPath: 'TURN_STREAM_PATH',
    streamPathModule: './stream.ts',
  });
  await patch(
    `database/${options.dbEngine}/schema/schema.prisma`,
    (source) =>
      replaceToEnd(source, 'model Thread {', readTemplateAssetSync(TEMPLATE_KEYS.assistantSchema)),
  );
  await patch('deno.json', (source) =>
    starterConfiguration(source, options, {
      ...signInImports(),
      ...Object.fromEntries(
        PACKAGES.map(([name, subpath]) => [
          `@netscript/${name}${subpath}`,
          netscriptJsrSpecifier(name, subpath),
        ]),
      ),
      // Match the existing @netscript/fresh and @netscript/ai dependency pins.
      '@tanstack/ai': 'npm:@tanstack/ai@0.68.0',
      '@durable-streams/client': 'npm:@durable-streams/client@0.2.7',
      '@durable-streams/tanstack-ai-transport': 'npm:@durable-streams/tanstack-ai-transport@0.0.10',
    }));
  await patch(
    `${app}/utils.ts`,
    (source) => pageState(source, { service, types: ['Account'], fields: STATE }),
  );
  await patch(`${app}/routes/_app.tsx`, reportLayers);
  await patch(`${app}/vite.config.ts`, localServer);
  await patch(`${app}/navigation.ts`, (source) => workspaceNavigation(source, LINKS));
  await patch(`${app}/client.ts`, (source) => styled(source, 'assistant'));
  await patch(`${app}/AGENTS.md`, (source) => agentGuide(source, AGENT_FILES, EXTEND));
  await patch('README.md', projectGuide);
  return await project.finish();
}

/** The middleware of the pages finds it. */
const STATE = '  /** The person who is signed in. Every page under `(signed-in)` has one. */\n' +
  '  account?: Account;\n';

/** The latest chats are in `lib/assistant-navigation.tsx`, because their links have names. */
const LINKS = [
  ['newChat', 'New chat', 'exact'],
  ['chats', 'All chats', 'exact'],
  ['approvals', 'Approvals', 'exact'],
  ['notes', 'Notes', 'prefix'],
  ['tasks', 'Tasks', 'prefix'],
  ['usage', 'Usage', 'exact'],
].map(([route, label, match]) =>
  `  { href: appRoutes.${route}.href(), label: '${label}', match: '${match}' },\n`
).join('');

const AGENT_FILES = [
  [
    'contracts/versions/v1/assistant.contract.ts',
    'the contract of the service, in the project folder',
  ],
  ['ai/tools.ts', 'the tools of the assistant, in the project folder'],
  ['ai/answer.ts', 'the loop that answers a message in the worker, in the project folder'],
  ['routes/(signed-in)/_middleware.ts', 'the guard of all pages, which finds the signed-in person'],
  ['lib/assistant.ts', 'typed calls from a page to the service'],
  ['lib/chats.ts', 'the forms of a chat'],
  ['lib/answer-stream.tsx', 'the HTML of an answer while the worker writes it'],
  ['islands/LiveAnswer.tsx', 'the part of the page that shows this HTML'],
  ['routes/(signed-in)/chat/[thread]/index.tsx', 'an open chat'],
  ['routes/(signed-in)/chat/[thread]/changes.tsx', 'the answer to a form, without a new page'],
  ['routes/(signed-in)/notes/index.tsx', 'a list with a search and an empty state'],
  ['routes/(signed-in)/tasks/[task].tsx', 'a form that keeps its values'],
  ['components/ui/mod.ts', 'the app-owned Button, Input, Card, Badge and other UI exports'],
  ['/design/composition', 'the live L0-L4 ownership and layout guide'],
] as const;

const EXTEND = '## Extend the assistant\n\n' +
  'Change the contract first, then the use case in `services/assistant/src/application/`, its ' +
  'storage in `services/assistant/src/adapters/`, and the page last. Every read names the person, ' +
  'so keep the person in new queries. A tool gets the identifier of the turn from the worker and ' +
  'never from the model. A tool that changes something only saves a proposal, and ' +
  '`actions.decide` makes the change after the person approves it. A job can run twice, so a new ' +
  'step must not have a second effect.';
