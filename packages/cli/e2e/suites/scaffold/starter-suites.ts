import {
  GATE,
  GATE_PHASE,
  type GateId,
  SCAFFOLD,
  SCAFFOLD_TITLE,
  type SuiteId,
} from '../../src/domain/cli-surface.ts';
import type { StarterId } from '../../../src/kernel/domain/scaffold/starters.ts';
import type { SuiteDefinition } from '../../src/domain/suite-definition.ts';
import type { RunOptions } from '../../src/domain/run-context.ts';
import { defaultRunOptions } from '../../src/application/builders/workspace/suite-builder-options.ts';
import { createGeneratedAppCheckGates } from '../../src/application/gates/scaffold/database-gates.ts';
import { cli, commandGate } from '../../src/application/gates/scaffold/gate-factory.ts';
import { createCleanupGates } from '../../src/application/gates/scaffold/runtime-gates.ts';
import { generatedAppName } from '../../src/application/gates/scaffold/runtime/generated-app-name.ts';

interface StarterSuite {
  readonly id: SuiteId;
  readonly title: string;
  readonly description: string;
  readonly starter: StarterId;
  /** The walk through the running app, below the gates of the scaffold. */
  readonly probe: string;
  readonly walkthrough: string;
  readonly gates: Readonly<
    Record<'init' | 'setup' | 'check' | 'build' | 'start' | 'walkthrough', GateId>
  >;
  /** Test the seed before the running app or the walk can change it. */
  readonly database?: GateId;
}

/** Follow the documented steps of a starter without any extra wiring. */
function createStarterSuite(suite: StarterSuite, overrides: Partial<RunOptions>): SuiteDefinition {
  const { id, title, description, gates } = suite;
  return {
    id,
    title,
    description,
    defaultOptions: {
      ...defaultRunOptions(overrides),
      database: 'sqlite',
      cache: false,
      ...overrides,
    },
    gates: [
      commandGate(
        gates.init,
        `Create the app from the ${suite.starter} starter`,
        GATE_PHASE.SCAFFOLD,
        (context) =>
          cli(
            context,
            'init',
            context.project.projectName,
            '--from',
            suite.starter,
            '--path',
            context.project.smokeRoot,
            '--db',
            context.request.options.database,
            '--ci',
            '--yes',
            '--no-git',
          ),
      ),
      commandGate(
        gates.setup,
        'Run the documented complete setup task',
        GATE_PHASE.SCAFFOLD,
        () => ['deno', 'task', 'setup'],
        (context) => context.project.projectRoot,
      ),
      commandGate(
        gates.check,
        'Check the generated workspace',
        GATE_PHASE.SCAFFOLD,
        () => ['deno', 'task', 'check'],
        (context) => context.project.projectRoot,
      ),
      commandGate(
        gates.build,
        'Build the generated Fresh app',
        GATE_PHASE.SCAFFOLD,
        (context) => ['deno', 'task', '--cwd', `apps/${generatedAppName(context)}`, 'build'],
        (context) => context.project.projectRoot,
      ),
      ...createGeneratedAppCheckGates(),
      ...(suite.database ? databaseGates(suite.database, suite.starter, overrides) : []),
      commandGate(
        gates.start,
        'Start the documented Aspire runtime',
        GATE_PHASE.RUNTIME,
        // The assistant selects a hosted model whenever it inherits a provider key.
        // Unset these only in the Deno task shell that starts its AppHost.
        () =>
          suite.starter === 'assistant'
            ? [
              'deno',
              'task',
              '--eval',
              'unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_OAUTH_TOKEN OPENAI_API_KEY OPENROUTER_API_KEY && deno task aspire:start',
            ]
            : ['deno', 'task', 'aspire:start'],
        (context) => context.project.projectRoot,
      ),
      commandGate(gates.walkthrough, suite.walkthrough, GATE_PHASE.BEHAVIOR, (context) => [
        'deno',
        'run',
        '-A',
        `${context.project.repoRoot}/packages/cli/e2e/src/application/gates/scaffold/${suite.probe}`,
        context.project.appHost,
        generatedAppName(context),
        context.project.projectName,
      ]),
      ...createCleanupGates(),
    ],
  };
}

export const createShowcaseSuite = (overrides: Partial<RunOptions> = {}): SuiteDefinition =>
  createStarterSuite({
    id: SCAFFOLD.SHOWCASE,
    title: SCAFFOLD_TITLE.SHOWCASE,
    description:
      'Documented opt-in init, setup, live commerce, fulfilment, saga and stream activity.',
    starter: 'shop',
    probe: 'showcase/probe-showcase.ts',
    walkthrough: 'Render seeded commerce and execute both order entry points',
    gates: {
      init: GATE.SHOWCASE_INIT,
      setup: GATE.SHOWCASE_SETUP,
      check: GATE.SHOWCASE_CHECK,
      build: GATE.SHOWCASE_BUILD,
      start: GATE.SHOWCASE_START,
      walkthrough: GATE.SHOWCASE_WALKTHROUGH,
    },
    database: GATE.SHOWCASE_DATABASE,
  }, overrides);

/** This gate copies the file of the database, so it runs only with SQLite. */
const databaseGates = (
  gate: GateId,
  starter: StarterId,
  overrides: Partial<RunOptions>,
): SuiteDefinition['gates'] =>
  (overrides.database ?? 'sqlite') !== 'sqlite' ? [] : [
    commandGate(
      gate,
      'Change the same data at the same time on a copy of the database',
      GATE_PHASE.DATABASE,
      (context) => [
        'deno',
        'run',
        '-A',
        `${context.project.repoRoot}/packages/cli/e2e/src/application/gates/scaffold/showcase/probe-database.ts`,
        context.project.projectRoot,
        starter,
      ],
    ),
  ];

export const createAssistantSuite = (overrides: Partial<RunOptions> = {}): SuiteDefinition =>
  createStarterSuite({
    id: SCAFFOLD.ASSISTANT,
    title: SCAFFOLD_TITLE.ASSISTANT,
    description: 'Documented init and setup, live answers, approvals, notes, tasks and access.',
    starter: 'assistant',
    probe: 'showcase/probe-assistant.ts',
    walkthrough: 'Ask the test model, approve its change and run a planned task',
    gates: {
      init: GATE.ASSISTANT_INIT,
      setup: GATE.ASSISTANT_SETUP,
      check: GATE.ASSISTANT_CHECK,
      build: GATE.ASSISTANT_BUILD,
      start: GATE.ASSISTANT_START,
      walkthrough: GATE.ASSISTANT_WALKTHROUGH,
    },
    database: GATE.ASSISTANT_DATABASE,
  }, overrides);

export const createAnalyticsSuite = (overrides: Partial<RunOptions> = {}): SuiteDefinition =>
  createStarterSuite({
    id: SCAFFOLD.ANALYTICS,
    title: SCAFFOLD_TITLE.ANALYTICS,
    description: 'Documented init and setup, reports, access, and an event from website to report.',
    starter: 'analytics',
    probe: 'showcase/probe-analytics.ts',
    walkthrough: 'Render the sample reports and count an event of a new website',
    gates: {
      init: GATE.ANALYTICS_INIT,
      setup: GATE.ANALYTICS_SETUP,
      check: GATE.ANALYTICS_CHECK,
      build: GATE.ANALYTICS_BUILD,
      start: GATE.ANALYTICS_START,
      walkthrough: GATE.ANALYTICS_WALKTHROUGH,
    },
    database: GATE.ANALYTICS_DATABASE,
  }, overrides);

export const createFinanceSuite = (overrides: Partial<RunOptions> = {}): SuiteDefinition =>
  createStarterSuite({
    id: SCAFFOLD.FINANCE,
    title: SCAFFOLD_TITLE.FINANCE,
    description:
      'Documented init and setup, multi-provider sign-in, invoices, expense approvals, custom roles, CSV imports, audit log, and webhooks.',
    starter: 'finance',
    probe: 'showcase/probe-finance.ts',
    walkthrough:
      'Walk through multi-provider sign-in, invoices, approvals, roles, CSV import/retry, audit log, and webhooks',
    gates: {
      init: GATE.FINANCE_INIT,
      setup: GATE.FINANCE_SETUP,
      check: GATE.FINANCE_CHECK,
      build: GATE.FINANCE_BUILD,
      start: GATE.FINANCE_START,
      walkthrough: GATE.FINANCE_WALKTHROUGH,
    },
    database: GATE.FINANCE_DATABASE,
  }, overrides);
