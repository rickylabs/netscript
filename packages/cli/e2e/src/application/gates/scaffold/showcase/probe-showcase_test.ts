import { assertEquals } from '@std/assert';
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
      GATE[`${starter}_START`],
      GATE[`${starter}_WALKTHROUGH`],
      GATE[`${starter}_DATABASE`],
      GATE.CLEANUP_ASPIRE_STOP,
    ]);
    // The last gate of the walk reads the file of the database, which only SQLite has.
    assertEquals(
      createSuite({ database: 'postgres' }).gates.map((gate) => gate.id),
      gates.filter((gate) => gate !== GATE[`${starter}_DATABASE`]),
    );
  }
});
