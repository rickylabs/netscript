/** The setup of each starter, with a CLI that only writes down what it was asked to do. */
import { dirname, fromFileUrl, join } from '@std/path';
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { renderTemplate } from '../../src/kernel/adapters/scaffold/template-adapter.ts';
import { analyticsFiles } from '../../src/kernel/adapters/starters/analytics/analytics-files.ts';
import { assistantFiles } from '../../src/kernel/adapters/starters/assistant/assistant-files.ts';
import { shopFiles } from '../../src/kernel/adapters/starters/shop/shop-files.ts';

const assets = fromFileUrl(new URL('../../src/kernel/assets/', import.meta.url));

/** It leaves the same marks as the real CLI: the manifest of a plugin, and the first migration. */
const CLI = `
const [group, action, name] = Deno.args;
const command = Deno.args.join(' ');
await Deno.writeTextFile('commands.txt', command + '\\n', { append: true });
const write = async (path, text) => {
  await Deno.mkdir(path.replace(/[^/]+$/, ''), { recursive: true });
  await Deno.writeTextFile(path, text);
};
if (group === 'plugin') await write(name + '/scaffold.plugin.json', '{}');
if (command.startsWith('db init')) {
  await write('database/sqlite/migrations/migration_lock.toml', '');
}
if (Deno.env.get('STOP_AT') === command) Deno.exit(1);
`;

const STARTERS = {
  shop: {
    files: shopFiles('web', 'sqlite'),
    plugins: ['streams', 'workers', 'sagas', 'triggers', 'ai'],
    copied: 'workers/jobs/checkout.ts',
  },
  assistant: {
    files: assistantFiles('web', 'sqlite'),
    plugins: ['streams', 'workers', 'triggers'],
    copied: 'workers/jobs/answer.ts',
  },
  analytics: {
    files: analyticsFiles('web', 'sqlite'),
    plugins: ['streams', 'workers', 'triggers'],
    copied: 'workers/jobs/store-event.ts',
  },
};

for (const [starter, { files, plugins, copied }] of Object.entries(STARTERS)) {
  Deno.test(`the setup of ${starter} goes on after a stop, and can run again`, async () => {
    const root = await Deno.makeTempDir({ prefix: `${starter}-setup-` });
    try {
      const write = async (path: string, text: string) => {
        await Deno.mkdir(dirname(join(root, path)), { recursive: true });
        await Deno.writeTextFile(join(root, path), text);
      };
      for (const [path, template] of files) {
        if (!path.startsWith('starter/')) continue;
        const source = await Deno.readTextFile(join(assets, template));
        const names = {
          projectName: 'mine',
          appName: 'web',
          dbEngine: 'sqlite',
          serviceName: starter,
        };
        await write(path, renderTemplate(source, names));
      }
      await write('cli.ts', CLI);
      await write('deno.json', JSON.stringify({ tasks: { netscript: 'deno run -A cli.ts' } }));
      await write(
        'appsettings.json',
        JSON.stringify({
          NetScript: {
            Services: { [starter]: { PluginReferences: ['kept'] } },
            Plugins: { streams: { Entrypoint: './streams/mod.ts' } },
            BackgroundProcessors: { workers: {} },
          },
        }),
      );
      for (const folder of ['ai/assistant', 'ai']) {
        await write(
          `${folder}/stream-secret.ts`,
          'export const provisionAssistantStreams = () => Promise.resolve();',
        );
      }
      /** Run the setup. Returns the commands it has called. */
      const setup = async (stopAt = '') => {
        await write('commands.txt', '');
        const { success, stderr } = await new Deno.Command(Deno.execPath(), {
          args: ['run', '-A', '--no-lock', 'starter/setup.ts'],
          cwd: root,
          env: { STOP_AT: stopAt, NO_COLOR: '1' },
          stdout: 'null',
          stderr: 'piped',
        }).output();
        assertEquals(success, stopAt === '', new TextDecoder().decode(stderr));
        return (await Deno.readTextFile(join(root, 'commands.txt'))).trim().split('\n');
      };

      const first = await setup('db generate');
      const installed = first.filter((command) => command.startsWith('plugin install'));
      assertEquals(installed.map((command) => command.split(' ')[2]), plugins);
      assertEquals(first.slice(-2), ['db init --name init', 'db generate']);
      const settings = await Deno.readTextFile(join(root, 'appsettings.json'));
      assertStringIncludes(settings, '"kept"');
      assert((await Deno.stat(join(root, copied))).isFile);
      await write(copied, '// My own job.');

      const second = await setup();
      assertEquals(second.filter((command) => command.startsWith('plugin install')), []);
      assertEquals(second.slice(-3), ['db deploy', 'db generate', 'db seed']);
      assertEquals(await Deno.readTextFile(join(root, copied)), '// My own job.');
      assertEquals(await Deno.readTextFile(join(root, 'appsettings.json')), settings);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  });
}
