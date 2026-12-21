import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { createPluginService, resolvePluginApiAuth } from '@netscript/plugin/service';

const resources = ['workers-api', 'sagas-api', 'triggers-api', 'streams'];
for (const name of resources) {
  Deno.test(`${name} uses the project session, guards anonymous requests and logs explicit public access`, async () => {
    const projectRoot = await Deno.makeTempDir();
    const warnings: string[] = [];
    const file = join(projectRoot, 'installation.secret');
    const env = { DENO_ENV: 'production', NETSCRIPT_INSTALLATION_SECRET_FILE: file };
    const host = { env, projectRoot, warn: (message: string) => warnings.push(message) };
    const settings = (plugins: object) =>
      Deno.writeTextFile(
        join(projectRoot, 'appsettings.json'),
        JSON.stringify({ NetScript: { Plugins: plugins } }),
      );
    const status = async (authorization?: string) => {
      const auth = await resolvePluginApiAuth(name, host);
      const app = createPluginService({}, {
        name,
        auth,
        serveRpc: false,
        rawRoutes: [{ method: 'get', path: '/api/manage', handler: (c) => c.text('ok') }],
      }).build();
      return (await app.request('/api/manage', { headers: authorization ? { authorization } : {} }))
        .status;
    };
    try {
      await settings({ [name]: {} });
      assertEquals(await status(), 200);
      assertStringIncludes(warnings[0], name);
      await settings({ auth: {}, [name]: { ApiPublicReason: '   ' } });
      await assertRejects(() => status());
      await settings({ auth: {}, [name]: { ApiPublicReason: 'Private development network' } });
      assertEquals(await status(), 200);
      assertStringIncludes(warnings[1], 'Private development network');
      await settings({ auth: {}, [name]: {} });
      await assertRejects(() => status(), Deno.errors.NotFound);
      await Deno.writeTextFile(file, crypto.randomUUID(), { mode: 0o600 });
      await assertRejects(() =>
        resolvePluginApiAuth(name, {
          ...host,
          projectRoot: join(projectRoot, 'missing'),
          appsettings: { NetScript: { Plugins: { auth: {} } } },
        })
      );
      await Deno.mkdir(join(projectRoot, 'auth'));
      await Deno.writeTextFile(
        join(projectRoot, 'auth', 'service.ts'),
        `
export const browserAuthenticator = {
  authenticate({ header }) {
    return Promise.resolve(header('authorization') === 'Bearer member'
      ? {ok:true,principal:{subject:'member',roles:[],scopes:[],scheme:'bearer',claims:{}}}
      : {ok:false,reason:'missing-credential'});
  },
};`,
      );
      assertEquals(await status(), 401);
      assertEquals(await status('Bearer member'), 200);
      assertEquals(warnings.length, 2);
    } finally {
      await Deno.remove(projectRoot, { recursive: true });
    }
  });
}

Deno.test('an unmanaged development API stays quiet and contradictory auth discovery fails closed', async () => {
  const warnings: string[] = [];
  const host = {
    env: {},
    warn: (message: string) => warnings.push(message),
    appsettings: { NetScript: { Plugins: {} } },
  };
  await resolvePluginApiAuth('streams', host);
  assertEquals(warnings, []);
  for (
    const env of [{ NETSCRIPT_PLUGIN_API_AUTH: 'streams' }, {
      services__auth__http__0: 'http://localhost:8100',
    }] as Record<string, string>[]
  ) {
    await assertRejects(() => resolvePluginApiAuth('streams', { ...host, env }), Error, 'disagree');
  }
});
