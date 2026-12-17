import { assertEquals } from '@std/assert';
import { join } from 'node:path';
import { runtimeManifest } from '../src/build/fs-routes.ts';

Deno.test('runtime inventory includes only enabled state, plugin references and linked names', async () => {
  const root = await Deno.makeTempDir();
  try {
    const plugin = join(root, 'plugins', 'renamed');
    await Deno.mkdir(plugin, { recursive: true });
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          Apps: {
            web: { PluginReferences: ['events'], Environment: { INTERNAL: 'do-not-embed' } },
          },
          Services: { orders: { PluginReferences: ['events'], Workdir: 'do-not-embed' } },
          Plugins: { events: { Enabled: false, Port: 1234 } },
        },
        ConnectionStrings: { main: 'do-not-embed' },
      }),
    );
    await Deno.writeTextFile(
      join(plugin, 'scaffold.plugin.json'),
      JSON.stringify({
        linking: {
          canonicalName: 'streams',
          resourceConfigKey: 'events',
          consumers: { apps: ['web'], metadata: 'do-not-embed' },
        },
      }),
    );
    assertEquals(await runtimeManifest(root), {
      apps: [{ name: 'web', references: ['events'] }],
      resources: [
        { group: 'Services', name: 'orders', enabled: true, references: ['events'] },
        { group: 'Plugins', name: 'events', enabled: false },
      ],
      plugins: [{ name: 'streams', key: 'events', consumers: ['web'] }],
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
