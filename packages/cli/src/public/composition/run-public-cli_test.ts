import { assertEquals } from '@std/assert';
import { normalizePluginItemArgs } from './run-public-cli.ts';

Deno.test('normalizes plugin custom add syntax without changing built-in verbs', () => {
  assertEquals(
    normalizePluginItemArgs([
      'plugin',
      'billing',
      'add',
      'invoice',
      '--name',
      'first',
    ]),
    ['plugin', 'item-add', 'billing', 'invoice', '--name', 'first'],
  );
  assertEquals(normalizePluginItemArgs(['plugin', 'update', 'billing']), [
    'plugin',
    'update',
    'billing',
  ]);
  assertEquals(
    normalizePluginItemArgs([
      'plugin',
      'resource',
      'add',
      'billing',
      'starter-route',
      '--app',
      'web',
    ]),
    ['plugin', 'resource', 'add', 'billing', 'starter-route', '--app', 'web'],
  );
});
