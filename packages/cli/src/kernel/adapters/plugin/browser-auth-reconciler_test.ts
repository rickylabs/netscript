import { writeInstalledAuthFixture } from '../../../../tests/installed-auth-fixture.ts';
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { DenoGeneratedSourceFormatter } from '../runtime/process/deno-generated-source-formatter.ts';
import { DenoProcess } from '../runtime/process/deno-process.ts';
import { MemoryFileSystemAdapter } from '../scaffold/memory-fs.ts';
import { DenoFileSystem } from '../runtime/file-system/deno-file-system.ts';
import { StringTemplateAdapter } from '../scaffold/template-adapter.ts';
import { Scaffolder } from '../scaffold/scaffolder.ts';
import sourceWorkspace from '../../../../../../deno.json' with { type: 'json' };
import { installPlugin } from '../../../public/features/plugins/install/install-plugin.ts';
import { addService } from '../../../public/features/services/add/add-service.ts';
import { PluginWorkspaceMutator } from './workspace-mutator.ts';
import { PluginRegistryScaffolder } from './registry-scaffolder.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../application/registries/template-registry.ts';
import { PortAllocator } from '../service/port-allocator.ts';
import { ServiceWorkspaceResolver } from '../service/workspace-resolver.ts';
import { ServiceScaffolder } from '../service/scaffolder.ts';
import { createContractScaffolder } from '../contracts/contract-scaffolder.ts';
import { DefaultContractTemplateRegistry } from '../contracts/templates/contract-template-registry.ts';
import { ContractVersionRegistry } from '../contracts/version-registry.ts';
import { ContractWorkspaceResolver } from '../contracts/workspace-resolver.ts';
import { browserAuthReconciliationPaths, reconcileBrowserAuth } from './browser-auth-reconciler.ts';
import { regenerateAspireHelpers } from '../service/workspace-mutator.ts';
import { SERVICE_PUBLIC_REASON, serviceAuthTemplate } from '../service/auth-policy.ts';

const settings = {
  NetScript: {
    Name: 'shop',
    Version: '1.0.0',
    Databases: {},
    Cache: {},
    BackgroundProcessors: {},
    Tools: {},
    Apps: { web: { Type: 'app', Workdir: 'apps/web' } },
    Services: {
      users: {
        Runtime: 'deno',
        Workdir: 'services/users',
        Entrypoint: 'src/main.ts',
      },
    },
    Plugins: {
      auth: {
        Runtime: 'deno',
        Entrypoint: 'services/main.ts',
        Workdir: 'plugins/auth',
      },
    },
  },
};
const main =
  "import { defineService } from '@netscript/service';\nawait defineService(router, {\n  auth: { public: true, reason: 'Scaffold demo is public; #1382 L2 will wire the guarded auth policy' },\n  name: 'users' });\n";

Deno.test('auth scaffold is request-scoped, idempotent, and preserves authored policy and routes', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(settings));
  await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
  await fs.writeFile(join(root, 'services/users/src/main.ts'), main);
  await writeInstalledAuthFixture(fs, root);
  const { written: created } = await reconcileBrowserAuth(root, fs);
  assertEquals(created.length, 4);
  assertStringIncludes(
    await fs.readFile(join(root, 'apps/web/routes/auth/[action].ts')),
    "'../../../../auth/bff.ts'",
  );
  assertStringIncludes(
    await fs.readFile(join(root, 'auth/bff.ts')),
    "responseCache: { mode: 'direct-only' }",
  );
  assertStringIncludes(
    await fs.readFile(join(root, 'services/users/src/main.ts')),
    'authenticator: browserAuthenticator',
  );
  const config = JSON.parse(await fs.readFile(join(root, 'appsettings.json')));
  assertEquals(config.NetScript.Apps.web.PluginReferences, ['auth']);
  assertEquals(config.NetScript.Services.users.PluginReferences, ['auth']);
  assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
  await fs.writeFile(
    join(root, 'apps/web/routes/auth/[action].ts'),
    '// custom route',
  );
  await fs.writeFile(
    join(root, 'services/users/src/main.ts'),
    main.replace(/auth: .*?,\n/, 'auth: customPolicy,\n'),
  );
  await reconcileBrowserAuth(root, fs);
  assertEquals(
    await fs.readFile(join(root, 'apps/web/routes/auth/[action].ts')),
    '// custom route',
  );
  assertStringIncludes(
    await fs.readFile(join(root, 'services/users/src/main.ts')),
    'auth: customPolicy',
  );
});

Deno.test('auth install and subsequent service add emit the BFF topology before Aspire regeneration', async () => {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templates = new StringTemplateAdapter(fs);
  try {
    const repo = new URL('../../../../../../', import.meta.url);
    await fs.writeFile(
      join(root, 'deno.json'),
      JSON.stringify({
        catalog: sourceWorkspace.catalog,
        imports: {
          '@netscript/config': new URL('packages/config/mod.ts', repo).href,
        },
      }),
    );
    await fs.writeFile(
      join(root, 'netscript.config.ts'),
      "import { defineConfig } from '@netscript/config';\nexport default defineConfig({ name: 'shop', databases: { config: [] }, plugins: [] });",
    );
    await fs.writeFile(
      join(root, 'appsettings.json'),
      JSON.stringify({ NetScript: { ...settings.NetScript, Plugins: {} } }),
    );
    await fs.createDir(join(root, 'aspire'));
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await fs.writeFile(join(root, 'services/users/src/main.ts'), main);
    const processRunner = new DenoProcess();
    const formatter = new DenoGeneratedSourceFormatter(processRunner);
    const scaffolder = new Scaffolder(templates, fs);
    const installed = await installPlugin({
      kind: 'auth',
      pluginName: 'auth',
      serviceReferences: [],
      pluginReferences: [],
      noDb: true,
      includeSamples: false,
      localPath: fromFileUrl(new URL('plugins/auth', repo)),
      projectRoot: root,
      overwrite: false,
    }, {
      fs,
      scaffolder,
      templateAdapter: templates,
      formatter,
      processRunner,
      generateRegistries: () => Promise.resolve([]),
      workspaceMutator: new PluginWorkspaceMutator(fs),
      registryScaffolder: new PluginRegistryScaffolder(scaffolder),
    });
    assert(installed.helperFiles.includes(join(root, 'auth/bff.ts')));
    assertEquals(installed.browserAuthReport, { plugin: 'browser-auth', checks: [] });
    await fs.writeFile(join(root, 'auth/bff.ts'), '// preserve custom helper\n');
    assertStringIncludes(
      await fs.readFile(join(root, 'services/users/src/main.ts')),
      'authenticator: browserAuthenticator',
    );
    await fs.writeFile(
      join(root, 'contracts/deno.json'),
      JSON.stringify({ name: '@shop/contracts' }),
    );
    const added = await addService({
      serviceName: 'billing',
      serviceReferences: [],
      projectRoot: root,
      overwrite: false,
    }, {
      fs,
      scaffolder,
      templateAdapter: templates,
      formatter,
      portAllocator: new PortAllocator(fs),
      serviceResolver: new ServiceWorkspaceResolver(fs),
      serviceScaffolder: new ServiceScaffolder(scaffolder, fs, templates, formatter),
      contractScaffolder: createContractScaffolder({
        scaffolder,
        templateAdapter: templates,
        templateRegistry: new DefaultContractTemplateRegistry(),
        versionRegistry: new ContractVersionRegistry(fs, formatter),
        workspaceResolver: new ContractWorkspaceResolver(fs),
        formatter,
      }),
    });
    const billingPath = join(root, 'services/billing/src/main.ts');
    assert(added.helperFiles.includes(billingPath));
    assertEquals(added.browserAuthReport.checks.map((check) => check.name), ['auth/bff.ts']);
    assertStringIncludes(added.browserAuthReport.checks[0].message ?? '', 'divergent');
    assertEquals(await fs.readFile(join(root, 'auth/bff.ts')), '// preserve custom helper\n');
    assertStringIncludes(await fs.readFile(billingPath), 'authenticator: browserAuthenticator');
    const config = JSON.parse(await fs.readFile(join(root, 'appsettings.json')));
    assertEquals(config.NetScript.Services.billing.PluginReferences, ['auth']);
    assertEquals(config.NetScript.Apps.web.PluginReferences, ['auth']);
    assert(await fs.exists(join(root, 'apps/web/routes/auth/[action].ts')));
    const appsHelper = await fs.readFile(join(root, 'aspire/.helpers/register-apps.mts'));
    assertStringIncludes(appsHelper, "config.Apps['web']?.PluginReferences ?? []");
    assertStringIncludes(appsHelper, "getResourceEndpoint(_plugins.get(ref), 'http')");
    assertStringIncludes(appsHelper, 'services__${ref}__http__0');
    assertStringIncludes(
      await fs.readFile(join(root, 'aspire/.helpers/register-services.mts')),
      'extractPluginReferences(entry)',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('helper regeneration leaves scaffold policies and authored inputs unchanged', async () => {
  const root = await Deno.makeTempDir();
  const fs = new DenoFileSystem();
  const templates = new StringTemplateAdapter(fs);
  try {
    const repo = new URL('../../../../../../', import.meta.url);
    await fs.writeFile(
      join(root, 'deno.json'),
      JSON.stringify({
        catalog: sourceWorkspace.catalog,
        imports: {
          '@netscript/config': new URL('packages/config/mod.ts', repo).href,
        },
      }),
    );
    await fs.writeFile(
      join(root, 'netscript.config.ts'),
      "import { defineConfig } from '@netscript/config';\nexport default defineConfig({ name: 'shop', databases: { config: [] }, plugins: [] });",
    );
    await fs.writeFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          ...settings.NetScript,
          Apps: { web: { ...settings.NetScript.Apps.web, PluginReferences: ['auth'] } },
          Services: { users: { ...settings.NetScript.Services.users, PluginReferences: ['auth'] } },
        },
      }),
    );
    await fs.createDir(join(root, 'aspire'));
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await fs.writeFile(join(root, 'services/users/src/main.ts'), main);
    await writeInstalledAuthFixture(fs, root);
    // No runtime plugin module is needed by this isolated helper-generator fixture.
    await fs.writeFile(
      join(root, 'netscript.config.ts'),
      "import { defineConfig } from '@netscript/config';\nexport default defineConfig({ name: 'shop', databases: { config: [] }, plugins: [] });",
    );
    const authored = [
      'appsettings.json',
      'netscript.config.ts',
      'services/users/src/main.ts',
      'apps/web/utils.ts',
    ];
    const before = await Promise.all(authored.map((path) => fs.readFile(join(root, path))));
    const written = await regenerateAspireHelpers(
      root,
      fs,
      new Scaffolder(templates, fs),
      templates,
      { formatter: new DenoGeneratedSourceFormatter(new DenoProcess()) },
    );
    assertEquals(written.includes(join(root, 'auth/bff.ts')), false);
    assertEquals(await Promise.all(authored.map((path) => fs.readFile(join(root, path)))), before);
    assertEquals(await fs.exists(join(root, 'apps/web/routes/auth/[action].ts')), false);
    assertEquals(await fs.exists(join(root, 'auth/service.ts')), false);
    const appsHelper = await fs.readFile(join(root, 'aspire/.helpers/register-apps.mts'));
    assertStringIncludes(appsHelper, "config.Apps['web']?.PluginReferences ?? []");
    assertStringIncludes(appsHelper, "getResourceEndpoint(_plugins.get(ref), 'http')");
    assertStringIncludes(appsHelper, 'services__${ref}__http__0');
    assertStringIncludes(
      await fs.readFile(join(root, 'aspire/.helpers/register-services.mts')),
      'extractPluginReferences(entry)',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('browser auth rewrites a custom entrypoint and rejects drift in the scaffold opt-out', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  const config = structuredClone(settings);
  config.NetScript.Services.users.Entrypoint = 'server.ts';
  await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(config));
  const path = join(root, 'services/users/server.ts');
  await fs.writeFile(path, main);
  await writeInstalledAuthFixture(fs, root);
  assert((await reconcileBrowserAuth(root, fs)).written.includes(path));
  assertStringIncludes(await fs.readFile(path), 'authenticator: browserAuthenticator');
  await fs.writeFile(path, main.replace('#1382 L2', '#1382 changed'));
  await assertRejects(
    () => reconcileBrowserAuth(root, fs),
    TypeError,
    'scaffold public policy with an unchanged reason',
  );
});

for (
  const [index, policy] of [
    serviceAuthTemplate().authPolicy,
    `auth :\t{ public : true , reason :\r\n '${SERVICE_PUBLIC_REASON}' } ,`,
    `auth:\n{\npublic:true,reason: "${SERVICE_PUBLIC_REASON}"\n},`,
    `auth: {
    public: true,
    reason: '${SERVICE_PUBLIC_REASON}',
  },`,
    `auth: {
    public: true,
    reason:
      '${SERVICE_PUBLIC_REASON}',
  },`,
  ].entries()
) {
  Deno.test(`browser auth reconciles scaffold whitespace variant ${index}`, async () => {
    const fs = new MemoryFileSystemAdapter();
    const root = '/workspace';
    const path = join(root, 'services/users/src/main.ts');
    await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(settings));
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await fs.writeFile(path, `await defineService(router, {\n  ${policy}\n  name: 'users' });\n`);
    await writeInstalledAuthFixture(fs, root);
    assert((await reconcileBrowserAuth(root, fs)).written.includes(path));
    assertStringIncludes(await fs.readFile(path), 'authenticator: browserAuthenticator');
    assertStringIncludes(await fs.readFile(path), 'createContractAuthorizer(router)');
    assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
    const custom =
      `await defineService(router, { auth: { public: true, reason: 'Owner-authored policy' } });`;
    await fs.writeFile(path, custom);
    await reconcileBrowserAuth(root, fs);
    assertEquals(await fs.readFile(path), custom);
  });
}

Deno.test('browser auth preserves the scaffold public opt-out when auth is disabled', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  const path = join(root, 'services/users/src/main.ts');
  const config = {
    ...settings,
    NetScript: {
      ...settings.NetScript,
      Plugins: { auth: { ...settings.NetScript.Plugins.auth, Enabled: false } },
    },
  };
  const publicMain = `await defineService(router, { ${serviceAuthTemplate().authPolicy} });`;
  await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(config));
  await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
  await fs.writeFile(path, publicMain);
  await writeInstalledAuthFixture(fs, root);
  const installed = JSON.parse(await fs.readFile(join(root, 'appsettings.json')));
  installed.NetScript.Plugins.auth.Enabled = false;
  await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(installed));
  assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
  assertEquals(await fs.readFile(path), publicMain);
  assertEquals(await fs.exists(join(root, 'auth/service.ts')), false);
});

Deno.test('browser auth emits a server SDK session route and snapshots it while preserving authored routes', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(settings));
  await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
  await fs.writeFile(join(root, 'services/users/src/main.ts'), main);
  await fs.writeFile(
    join(root, 'contracts/versions/v1/users.contract.ts'),
    'export const UsersContractV1 = { session: baseContract };',
  );
  await writeInstalledAuthFixture(fs, root);
  const path = join(root, 'apps/web/routes/examples/users/session.ts');
  assert((await browserAuthReconciliationPaths(root, fs)).includes(path));
  assert((await reconcileBrowserAuth(root, fs)).written.includes(path));
  const content = await fs.readFile(path);
  assertStringIncludes(content, 'createBrowserSessionClient');
  assertStringIncludes(content, 'browserSessionContext(ctx.req)');
  assertStringIncludes(content, 'client.session(undefined, { context })');
  assertStringIncludes(content, "'../../../../../auth/bff.ts'");
  assertEquals(content.includes('fetch('), false);
  assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
  await fs.writeFile(path, '// authored route');
  await reconcileBrowserAuth(root, fs);
  assertEquals(await fs.readFile(path), '// authored route');
});

for (const present of [false, true]) {
  Deno.test(`authored browser topology preserves ${present ? 'present' : 'absent'} app files`, async () => {
    const fs = new MemoryFileSystemAdapter();
    const root = '/workspace';
    const config = {
      NetScript: {
        ...settings.NetScript,
        Apps: { web: { ...settings.NetScript.Apps.web, Auth: { BrowserTopology: 'authored' } } },
      },
    };
    await fs.writeFile(join(root, 'appsettings.json'), JSON.stringify(config));
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await fs.writeFile(
      join(root, 'services/users/src/main.ts'),
      'await defineService(router, { auth: customPolicy });',
    );
    await fs.writeFile(
      join(root, 'contracts/versions/v1/users.contract.ts'),
      'export const UsersContractV1 = { session: baseContract };',
    );
    await writeInstalledAuthFixture(fs, root);
    const paths = [
      'auth/bff.ts',
      'auth/service.ts',
      'apps/web/routes/auth/[action].ts',
      'apps/web/routes/examples/users/session.ts',
    ];
    if (present) {
      for (const path of paths) await fs.writeFile(join(root, path), `// authored ${path}\n`);
    }
    for (let rerun = 0; rerun < 2; rerun++) {
      assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
      for (const path of paths) {
        assertEquals(await fs.exists(join(root, path)), present);
        if (present) assertEquals(await fs.readFile(join(root, path)), `// authored ${path}\n`);
      }
    }
    const saved = JSON.parse(await fs.readFile(join(root, 'appsettings.json')));
    assertEquals(saved.NetScript.Apps.web.PluginReferences, undefined);
    assertEquals(
      (await browserAuthReconciliationPaths(root, fs)).includes(join(root, 'apps/web/routes/auth')),
      false,
    );
  });
}

Deno.test('mixed browser topology scaffolds only the opted-in app and preserves shared helpers', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  await fs.writeFile(
    join(root, 'appsettings.json'),
    JSON.stringify({
      NetScript: {
        ...settings.NetScript,
        Apps: {
          web: { ...settings.NetScript.Apps.web, Auth: { BrowserTopology: 'authored' } },
          admin: { Type: 'app', Workdir: 'apps/admin', Auth: { BrowserTopology: 'scaffold' } },
        },
      },
    }),
  );
  for (const app of ['web', 'admin']) await fs.writeFile(join(root, `apps/${app}/utils.ts`), '');
  await writeInstalledAuthFixture(fs, root);
  await reconcileBrowserAuth(root, fs);
  assertEquals(await fs.exists(join(root, 'apps/web/routes/auth/[action].ts')), false);
  assertEquals(await fs.exists(join(root, 'apps/admin/routes/auth/[action].ts')), true);
  assertEquals(await fs.exists(join(root, 'auth/bff.ts')), true);
  assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
});

Deno.test('authored app topology still wires an independently scaffold-owned service policy', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  await fs.writeFile(
    join(root, 'appsettings.json'),
    JSON.stringify({
      NetScript: {
        ...settings.NetScript,
        Apps: { web: { ...settings.NetScript.Apps.web, Auth: { BrowserTopology: 'authored' } } },
      },
    }),
  );
  await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
  await fs.writeFile(join(root, 'services/users/src/main.ts'), main);
  await writeInstalledAuthFixture(fs, root);
  await reconcileBrowserAuth(root, fs);
  assertEquals(await fs.exists(join(root, 'auth/bff.ts')), false);
  assertEquals(await fs.exists(join(root, 'auth/service.ts')), true);
  assertStringIncludes(
    await fs.readFile(join(root, 'services/users/src/main.ts')),
    'authenticator: browserAuthenticator',
  );
});

Deno.test('default browser helpers remain scaffold-owned for non-browser app types', async () => {
  const fs = new MemoryFileSystemAdapter();
  const root = '/workspace';
  await fs.writeFile(
    join(root, 'appsettings.json'),
    JSON.stringify({
      NetScript: {
        ...settings.NetScript,
        Apps: { build: { Type: 'task', Workdir: 'apps/build' } },
        Services: {},
      },
    }),
  );
  await writeInstalledAuthFixture(fs, root);
  assertEquals((await reconcileBrowserAuth(root, fs)).written, [
    join(root, 'auth/bff.ts'),
    join(root, 'auth/service.ts'),
  ]);
  assertEquals(await fs.exists(join(root, 'apps/build/routes/auth/[action].ts')), false);
  assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
});

Deno.test('authored browser topology with non-browser apps creates no shared helpers', async () => {
  for (const type of ['task', 'tauri', 'desktop']) {
    const fs = new MemoryFileSystemAdapter();
    const root = '/workspace';
    await fs.writeFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          ...settings.NetScript,
          Apps: {
            web: { Type: 'app', Auth: { BrowserTopology: 'authored' } },
            shell: { Type: type },
          },
          Services: {},
        },
      }),
    );
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await writeInstalledAuthFixture(fs, root);
    for (let rerun = 0; rerun < 2; rerun++) {
      assertEquals((await reconcileBrowserAuth(root, fs)).written, [], type);
      for (const path of ['auth/bff.ts', 'auth/service.ts', 'apps/web/routes/auth/[action].ts']) {
        assertEquals(await fs.exists(join(root, path)), false, `${type}: ${path}`);
      }
    }
    assertEquals(
      (await browserAuthReconciliationPaths(root, fs)).includes(
        join(root, 'apps/web/routes/auth'),
      ),
      false,
    );
  }
});

Deno.test('browser ownership ignores unrelated invalid app fields', async () => {
  for (const topology of [undefined, {}, { BrowserTopology: 'authored' }]) {
    const fs = new MemoryFileSystemAdapter();
    const root = '/workspace';
    await fs.writeFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          ...settings.NetScript,
          Apps: { web: { Type: 'app', Port: 'abc', Auth: topology } },
          Services: {},
        },
      }),
    );
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await writeInstalledAuthFixture(fs, root);
    const scaffold = topology?.BrowserTopology !== 'authored';
    assertEquals(
      (await browserAuthReconciliationPaths(root, fs)).includes(
        join(root, 'apps/web/routes/auth'),
      ),
      scaffold,
    );
    await reconcileBrowserAuth(root, fs);
    assertEquals(await fs.exists(join(root, 'auth/bff.ts')), scaffold);
    assertEquals(await fs.exists(join(root, 'auth/service.ts')), scaffold);
    assertEquals(await fs.exists(join(root, 'apps/web/routes/auth/[action].ts')), scaffold);
    assertEquals((await reconcileBrowserAuth(root, fs)).written, []);
  }
});

Deno.test('authored apps only need a verifier for an enabled guarded API', async () => {
  for (
    const [name, entry, expected] of [
      ['ai', {}, false],
      ['workers-api', { Enabled: false }, false],
      ['streams', { ApiPublicReason: 'Private gateway' }, false],
      ['triggers-api', {}, true],
    ] as const
  ) {
    const fs = new MemoryFileSystemAdapter();
    const root = '/workspace';
    await fs.writeFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          ...settings.NetScript,
          Services: {},
          Apps: { web: { ...settings.NetScript.Apps.web, Auth: { BrowserTopology: 'authored' } } },
        },
      }),
    );
    await fs.writeFile(join(root, 'apps/web/utils.ts'), '');
    await writeInstalledAuthFixture(fs, root);
    const path = join(root, 'appsettings.json');
    const config = JSON.parse(await fs.readFile(path));
    config.NetScript.Plugins[name] = entry;
    await fs.writeFile(path, JSON.stringify(config));
    await reconcileBrowserAuth(root, fs);
    assertEquals(await fs.exists(join(root, 'auth/service.ts')), expected, name);
  }
});
