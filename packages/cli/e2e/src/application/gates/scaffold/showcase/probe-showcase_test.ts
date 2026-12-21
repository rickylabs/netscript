import { assert, assertEquals } from '@std/assert';
import { createSmokeProject } from '../../../builders/workspace/smoke-project-factory.ts';
import { renderedOrderActivity } from './probe-showcase.ts';
import {
  createAnalyticsSuite,
  createAssistantSuite,
  createShowcaseSuite,
} from '../../../../../suites/scaffold/starter-suites.ts';
import { GATE } from '../../../../domain/cli-surface.ts';

Deno.test('showcase requires its order in the ready stream panel, excluding scripts and unrelated rows', () => {
  const panel =
    '<section data-capability="streams" data-capability-state="ready"><li>Anonymous updated SO-10482</li></section>';
  assertEquals(renderedOrderActivity(panel, 'SO-10482'), true);
  assertEquals(renderedOrderActivity(panel, 'SO-10481'), false);
  assertEquals(renderedOrderActivity('<script>' + panel + '</script>', 'SO-10482'), false);
  assertEquals(renderedOrderActivity(panel.replace('ready', 'unavailable'), 'SO-10482'), false);
  assertEquals(
    renderedOrderActivity('<table><tr>SO-10481 updated</tr></table>' + panel, 'SO-10481'),
    false,
  );
  assertEquals(
    renderedOrderActivity(
      '<section data-capability="streams" data-capability-state="ready"><li>Maya created SO-10482</li><li>Anonymous updated SO-10481</li></section>',
      'SO-10482',
    ),
    false,
  );
});

Deno.test('the suites of the starters follow init/setup/start without background wiring fixtures', () => {
  assertEquals(createShowcaseSuite().gates.map((gate) => gate.id), [
    GATE.SHOWCASE_INIT,
    GATE.SHOWCASE_SETUP,
    GATE.SHOWCASE_CHECK,
    GATE.SHOWCASE_BUILD,
    GATE.GENERATED_APP_CHECK,
    GATE.SHOWCASE_START,
    GATE.SHOWCASE_WALKTHROUGH,
    GATE.CLEANUP_ASPIRE_STOP,
  ]);
  const others = [
    [createAssistantSuite, 'ASSISTANT'],
    [createAnalyticsSuite, 'ANALYTICS'],
  ] as const;
  for (const [createSuite, starter] of others) {
    const gates = createSuite().gates.map((gate) => gate.id);
    assertEquals(gates, [
      GATE[`${starter}_INIT`],
      GATE[`${starter}_SETUP`],
      GATE[`${starter}_CHECK`],
      GATE[`${starter}_BUILD`],
      GATE.GENERATED_APP_CHECK,
      GATE[`${starter}_DATABASE`],
      GATE[`${starter}_START`],
      GATE[`${starter}_WALKTHROUGH`],
      GATE.CLEANUP_ASPIRE_STOP,
    ]);
    // Only SQLite can copy the seeded database before the app starts.
    assertEquals(
      createSuite({ database: 'postgres' }).gates.map((gate) => gate.id),
      gates.filter((gate) => gate !== GATE[`${starter}_DATABASE`]),
    );
  }
});

Deno.test('assistant start isolates the local model from provider settings on the host', async () => {
  const suite = createAssistantSuite();
  const gate = suite.gates.find((gate) => gate.id === GATE.ASSISTANT_START);
  assert(gate?.kind === 'command');
  const options = suite.defaultOptions;
  const [command, ...args] = gate.command({
    request: { suiteId: suite.id, options },
    project: createSmokeProject(options),
  });
  assertEquals(command, 'deno');
  const cwd = await Deno.makeTempDir();
  try {
    const providers = {
      ANTHROPIC_API_KEY: 'fixture',
      ANTHROPIC_AUTH_TOKEN: 'fixture',
      ANTHROPIC_OAUTH_TOKEN: 'fixture',
      OPENAI_API_KEY: 'fixture',
      OPENROUTER_API_KEY: 'fixture',
    };
    await Deno.writeTextFile(
      cwd + '/deno.json',
      JSON.stringify({ lock: false, tasks: { 'aspire:start': 'deno run --allow-env check.ts' } }),
    );
    await Deno.writeTextFile(
      cwd + '/check.ts',
      `for (const key of ${JSON.stringify(Object.keys(providers))}) {
        if (Deno.env.has(key)) throw new Error(key + ' reached the test app');
      }
      if (Deno.env.get('ASSISTANT_BROWSER') !== '1') throw new Error('Browser setting lost');`,
    );
    const result = await new Deno.Command(Deno.execPath(), {
      args,
      cwd,
      env: { ...providers, ASSISTANT_BROWSER: '1' },
    }).output();
    assert(result.success, new TextDecoder().decode(result.stderr));
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});
