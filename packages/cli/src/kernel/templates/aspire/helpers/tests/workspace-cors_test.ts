/** Generated helper contract and service-policy integration; runtime is coordinator-owned. */
import { assertEquals } from '@std/assert';
import { createService } from '@netscript/service';
import { createPluginService } from '@netscript/plugin/service';
import { allocatedValue, corsValue, registerWorkspace } from './workspace-cors-support.ts';
import {
  DESKTOP_APP,
  EMPTY_CONFIG,
  TASK_APP,
  TAURI_APP,
  UNPINNED_APP,
  UNPINNED_PLUGIN,
  UNPINNED_SERVICE,
} from './generators-test-support.ts';

const config = {
  ...EMPTY_CONFIG,
  Apps: {
    frontend: {
      ...UNPINNED_APP,
      ServiceReferences: ['users'],
      PluginReferences: ['auth'],
    },
    admin: UNPINNED_APP,
    disabled: { ...UNPINNED_APP, Enabled: false },
    task: TASK_APP,
    desktop: DESKTOP_APP,
    tauri: TAURI_APP,
  },
  Services: { users: UNPINNED_SERVICE, reports: UNPINNED_SERVICE },
  Plugins: { auth: UNPINNED_PLUGIN, workers: UNPINNED_PLUGIN },
};

Deno.test('rendered register-apps type-checks resources without Environment', async () => {
  assertEquals('Environment' in UNPINNED_SERVICE, false);
  assertEquals('Environment' in UNPINNED_PLUGIN, false);
  const registered = await registerWorkspace({
    ...EMPTY_CONFIG,
    Apps: {},
    Services: { users: UNPINNED_SERVICE },
    Plugins: { auth: UNPINNED_PLUGIN },
  });
  assertEquals(corsValue(registered.services.get('users')!), '');
  assertEquals(corsValue(registered.plugins.get('auth')!), '');
});

Deno.test('generated helper injects deferred app origins into every service and plugin', async () => {
  const registered = await registerWorkspace(config);
  // Deliberately allocated after registration; no fixed generator ports.
  const allocated = new Map([
    ['frontend', 'http://localhost:52137'],
    ['admin', 'https://admin.example'],
  ]);
  assertEquals(registered.apps.has('disabled'), false);
  for (
    const target of [
      ...registered.services.values(),
      ...registered.plugins.values(),
    ]
  ) {
    assertEquals(
      allocatedValue(corsValue(target), allocated),
      'http://localhost:52137,https://admin.example',
      target.name,
    );
    assertEquals(
      target.environment.filter((call) => call.key === 'NETSCRIPT_CORS_ORIGINS')
        .length,
      2,
    );
  }
  // Existing direct-browser discovery stays wired to endpoint references.
  assertEquals(
    allocatedValue(
      registered.apps.get('frontend')?.environment.find((call) =>
        call.key === 'services__users__http__0'
      )?.value,
      new Map([['users', 'http://localhost:52391']]),
    ),
    'http://localhost:52391',
  );
});

Deno.test('generated helper with no enabled web apps injects a deny-cross-origin allowlist', async () => {
  const registered = await registerWorkspace({
    ...config,
    Apps: { disabled: { ...UNPINNED_APP, Enabled: false }, task: TASK_APP },
  });
  for (
    const target of [
      ...registered.services.values(),
      ...registered.plugins.values(),
    ]
  ) {
    assertEquals(corsValue(target), '');
  }
});

Deno.test('services and plugins accept the generated app origins and refuse foreign origins', async () => {
  const registered = await registerWorkspace(config);
  const generated = allocatedValue(
    corsValue(registered.services.get('users')!),
    new Map([
      ['frontend', 'http://localhost:52137'],
      ['admin', 'https://admin.example'],
    ]),
  );
  // Process-global environment mutations stay serial within this module.
  const previous = Deno.env.get('NETSCRIPT_CORS_ORIGINS');
  Deno.env.set('NETSCRIPT_CORS_ORIGINS', generated);
  try {
    const service = createService({}, { name: 'generated-cors' }).withCors()
      .withHealth().build();
    const plugin = createPluginService({}, {
      name: 'generated-plugin-cors',
      serveRpc: false,
      auth: { public: true, reason: 'CORS integration fixture' },
    }).build();
    for (const app of [service, plugin]) {
      for (
        const [origin, expected] of [
          ['http://localhost:52137', 'http://localhost:52137'],
          ['https://admin.example', 'https://admin.example'],
          ['https://foreign.example', null],
        ]
      ) {
        for (const method of ['GET', 'OPTIONS']) {
          const response = await app.request('/health', {
            method,
            headers: {
              origin: origin!,
              'access-control-request-method': 'GET',
            },
          });
          assertEquals(
            response.headers.get('access-control-allow-origin'),
            expected,
          );
          await response.body?.cancel();
        }
      }
    }
  } finally {
    if (previous === undefined) Deno.env.delete('NETSCRIPT_CORS_ORIGINS');
    else Deno.env.set('NETSCRIPT_CORS_ORIGINS', previous);
  }
});

Deno.test('generated workspace app origins extend declared extra origins for services and plugins', async () => {
  const registered = await registerWorkspace({
    ...config,
    Services: {
      users: {
        ...UNPINNED_SERVICE,
        Environment: { NETSCRIPT_CORS_ORIGINS: 'https://extra.example' },
      },
    },
    Plugins: {
      auth: {
        ...UNPINNED_PLUGIN,
        Env: { NETSCRIPT_CORS_ORIGINS: 'https://admin-extra.example' },
      },
    },
  });
  const allocated = new Map([['frontend', 'http://localhost:52137'], [
    'admin',
    'https://admin.example',
  ]]);
  assertEquals(
    allocatedValue(corsValue(registered.services.get('users')!), allocated),
    'http://localhost:52137,https://admin.example,https://extra.example',
  );
  assertEquals(
    allocatedValue(corsValue(registered.plugins.get('auth')!), allocated),
    'http://localhost:52137,https://admin.example,https://admin-extra.example',
  );
});

const ALLOCATED = new Map([
  ['first', 'http://localhost:52137'],
  ['second', 'https://second.example'],
  ['third', 'http://localhost:52139'],
]);

for (
  const { title, enabled, declared, expected } of [
    { title: 'no app', enabled: [], declared: undefined, expected: '' },
    { title: 'no app and an empty declaration', enabled: [], declared: ' , ', expected: '' },
    {
      title: 'no app and one declared origin',
      enabled: [],
      declared: 'https://extra.example',
      expected: 'https://extra.example',
    },
    {
      title: 'one app',
      enabled: ['first'],
      declared: undefined,
      expected: 'http://localhost:52137',
    },
    {
      title: 'one app and one declared origin',
      enabled: ['first'],
      declared: 'https://extra.example',
      expected: 'http://localhost:52137,https://extra.example',
    },
    {
      title: 'two apps with a disabled app between them',
      enabled: ['first', 'third'],
      declared: undefined,
      expected: 'http://localhost:52137,http://localhost:52139',
    },
    {
      title: 'three apps and repeated, empty and padded declared origins',
      enabled: ['first', 'second', 'third'],
      declared: ' https://extra.example,, https://two.example ,https://extra.example,',
      expected:
        'http://localhost:52137,https://second.example,http://localhost:52139,https://extra.example,https://two.example',
    },
    {
      title: 'three apps and an empty declaration',
      enabled: ['first', 'second', 'third'],
      declared: ' , ',
      expected: 'http://localhost:52137,https://second.example,http://localhost:52139',
    },
  ]
) {
  Deno.test(`workspace origins are one flat list: ${title}`, async () => {
    const registered = await registerWorkspace({
      ...EMPTY_CONFIG,
      Apps: Object.fromEntries(
        [...ALLOCATED.keys()].map((
          name,
        ) => [name, { ...UNPINNED_APP, Enabled: enabled.includes(name) }]),
      ),
      Services: {
        users: {
          ...UNPINNED_SERVICE,
          ...(declared === undefined ? {} : { Environment: { NETSCRIPT_CORS_ORIGINS: declared } }),
        },
      },
    });
    assertEquals(
      allocatedValue(corsValue(registered.services.get('users')!), ALLOCATED),
      expected,
    );
  });
}

Deno.test('app discovery reads current plugin links and injects only linked endpoint references', async () => {
  const generated = { ...EMPTY_CONFIG, Apps: { shop: UNPINNED_APP, admin: UNPINNED_APP } };
  const current = {
    ...generated,
    Services: { users: UNPINNED_SERVICE },
    Plugins: { 'jobs-api': UNPINNED_PLUGIN, streams: UNPINNED_PLUGIN, unlinked: UNPINNED_PLUGIN },
    Apps: {
      shop: {
        ...UNPINNED_APP,
        ServiceReferences: ['users'],
        PluginReferences: ['jobs-api', 'streams', 'disabled'],
      },
      admin: UNPINNED_APP,
    },
  };
  const result = await registerWorkspace(current, generated);
  const shop = result.apps.get('shop')!;
  for (const name of ['users', 'jobs-api', 'streams']) {
    const value = shop.environment.find((entry) => entry.key === `services__${name}__http__0`)
      ?.value;
    assertEquals(value, { resourceName: name });
    // The recording compatibility seam emits both Vite aliases using the resource name.
    assertEquals(shop.environment.filter((entry) => entry.key === name).length, 2);
  }
  assertEquals(shop.environment.some((entry) => entry.key.includes('unlinked')), false);
  assertEquals(shop.environment.some((entry) => entry.key.includes('disabled')), false);
  assertEquals(
    result.apps.get('admin')!.environment.some((entry) => entry.key.startsWith('services__')),
    false,
  );
});

Deno.test('background readiness is wired to server discovery independently of plugin references', async () => {
  const registered = await registerWorkspace({
    ...EMPTY_CONFIG,
    Apps: { web: UNPINNED_APP },
    BackgroundProcessors: {
      renamedWorker: {
        Telemetry: false,
        WatchMode: false,
        RequiresDb: false,
        Enabled: true,
        Runtime: 'deno',
        RequiresKv: true,
        Entrypoint: 'main.ts',
      },
      disabled: {
        Telemetry: false,
        WatchMode: false,
        RequiresDb: false,
        Enabled: false,
        Runtime: 'deno',
        RequiresKv: true,
        Entrypoint: 'main.ts',
      },
      task: {
        Telemetry: false,
        WatchMode: false,
        RequiresDb: false,
        Enabled: true,
        Runtime: 'deno',
        RequiresKv: false,
        Entrypoint: 'main.ts',
      },
    },
  });
  const environment = registered.apps.get('web')!.environment;
  const child = environment.filter((entry) => entry.key.includes('renamedWorker'));
  assertEquals(child.length, 1);
  assertEquals(child[0].key, 'services__renamedWorker__http__0');
  assertEquals(
    allocatedValue(child[0].value, new Map([['renamedWorker', 'http://localhost:43217']])),
    'http://localhost:43217',
  );
  assertEquals(
    environment.some((entry) =>
      entry.key.includes('disabled') || entry.key.includes('services__task')
    ),
    false,
  );
});
