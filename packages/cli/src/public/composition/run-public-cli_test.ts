import { assert, assertEquals } from '@std/assert';
import { createPublicCli } from './create-public-cli.ts';
import { collectReservedPluginSubcommands, normalizePluginItemArgs } from './run-public-cli.ts';

Deno.test('normalizes plugin custom add syntax without changing built-in verbs', () => {
  const cli = createPublicCli({
    cwd: () => '.',
    resolvePath: (path) => path ?? '.',
  });
  const reserved = collectReservedPluginSubcommands(cli);
  for (const builtIn of ['resource', 'install', 'update', 'remove', 'doctor', 'ai', 'auth']) {
    assert(reserved.has(builtIn), `expected reserved plugin subcommand "${builtIn}"`);
  }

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
