import { assert, assertEquals, assertRejects } from '@std/assert';
import { pluginApiHeaders } from '@netscript/service/internal-credential';

Deno.test('plugin discovery scopes and caches credentials without replacing caller authorization', async () => {
  const file = await Deno.makeTempFile();
  const origin = 'https://stream.test';
  const env = {
    NETSCRIPT_PLUGIN_API_AUTH: 'streams',
    NETSCRIPT_INSTALLATION_SECRET_FILE: file,
    services__streams__https__0: origin,
    services__streams__http__0: 'http://stream.test',
  };
  const previous = Object.keys(env).map((key) => [key, Deno.env.get(key)] as const);
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    const explicit = { Authorization: 'Bearer session' };
    assertEquals(await pluginApiHeaders('streams', origin, explicit), explicit);
    assertEquals(await pluginApiHeaders('streams', 'https://other.test', {}), {});
    await assertRejects(
      () => pluginApiHeaders('streams', 'http://stream.test', {}),
      Error,
      'HTTPS',
    );
    await assertRejects(() => pluginApiHeaders('streams', origin, {}));
    await Deno.writeTextFile(file, crypto.randomUUID());
    const first = await pluginApiHeaders('streams', origin + '/events', {});
    assert(first.authorization?.startsWith('Bearer '));
    await Deno.writeTextFile(file, '');
    assertEquals(await pluginApiHeaders('streams', origin, {}), first);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
    await Deno.remove(file);
  }
});

Deno.test({
  name: 'without discovery permissions a standalone client sends no installation credential',
  permissions: { env: false },
  async fn() {
    assertEquals(await pluginApiHeaders('streams', 'https://stream.test', {}), {});
  },
});
