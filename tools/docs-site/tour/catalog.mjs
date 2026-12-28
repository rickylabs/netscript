// The docs index describes this checkout. A workspace member may be internal.
export function inventory(read) {
  const groups = {
    'API and data':
      'contracts sdk service database database-drizzle database-drizzle-postgres database-drizzle-mysql database-drizzle-mssql database-drizzle-sqlite database-drizzle-turso kv',
    'AI and tools': 'ai plugin-ai plugin-ai-core mcp',
    'Web and UI': 'fresh fresh-runtime fresh-ui fresh-ui-themes charts plugin-frontend-core',
    'Identity':
      'plugin-auth plugin-auth-core auth-better-auth auth-kv-oauth auth-workos directory-ldap plugin-directory-core',
    'Delivery': 'plugin-notifications plugin-notifications-core email sms push-webpush push-fcm',
    'Workflows':
      'queue cron watchers plugin-workers plugin-workers-core plugin-sagas plugin-sagas-core plugin-streams plugin-streams-core plugin-triggers plugin-triggers-core',
    'Runtime and tooling': 'config runtime-config aspire cli plugin logger telemetry devtools-core',
  };
  const manual = new Set(
    Array.from(Deno.readDirSync('docs/site/reference')).filter((e) => e.isDirectory).map((e) =>
      e.name
    ),
  );
  const directories = ['packages/cli/e2e'];
  for (const dir of ['packages', 'plugins']) {
    for (const entry of Deno.readDirSync(dir)) {
      if (
        entry.isDirectory &&
        Array.from(Deno.readDirSync(dir + '/' + entry.name)).some((e) => e.name === 'deno.json')
      ) directories.push(dir + '/' + entry.name);
    }
  }
  const members = directories.sort().map((dir) => {
    const manifest = JSON.parse(read(dir + '/deno.json'));
    const name = manifest.name.replace('@netscript/', '');
    const paths = typeof manifest.exports === 'object'
      ? Object.keys(manifest.exports).filter((x) => x !== '.').map((x) => x.slice(2)).sort()
      : [];
    const group = Object.keys(groups).find((g) => groups[g].split(' ').includes(name));
    if (!group && !['cli-e2e', 'bench'].includes(name)) {
      throw Error('Classify ' + name + ' in the framework index');
    }
    const slug = name.replace(/^plugin-(workers|sagas|triggers|streams)$/, '$1');
    if (group && !manual.delete(slug)) throw Error('Missing package reference ' + name);
    return { name, group, paths, slug };
  });
  if (manual.size) throw Error('Unlinked package references ' + [...manual]);
  const registry = JSON.parse(read('packages/fresh-ui/registry.json')).items;
  const items = registry.filter((i) => ['registry:block', 'registry:component'].includes(i.type))
    .map((i) => ({
      name: i.name,
      kind: i.type.split(':')[1],
      deps: i.registryDependencies ?? [],
      files: i.files.map((f) =>
        f.target.replace(/^@ui\//, 'components/ui/').replace(/^@islands\//, 'islands/ui/').replace(
          /^@assets\//,
          'assets/',
        )
      ),
    })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const themes = Object.keys(JSON.parse(read('packages/fresh-ui/tokens/v2/presets.tokens.json')))
    .filter((k) => !k.startsWith('$'));
  return { members, items, themes };
}

// Excerpts share the runtime's source wherever the surrounding setup can be left out.
export function excerpts(source) {
  const snippets = {
    'key.ts': `const { queryUtils } = defineServices({
  orders: { contract: ordersContract },
})

const input = { id: 'SO-10480', region: 'CH' }
const key = queryUtils.orders.get.queryKey({
  input,
})`,
    'agent.ts': `const tools = createToolRegistry([lookup])
const loop = createAgentLoop({
  modelProvider,
  tools,
  history: slidingWindowHistory({
    maxMessages: 12,
  }),
})

const events = loop.run({
  model, messages, tools: tools.list(),
}, { maxSteps })

for await (const event of events) {
  if (event.type === 'text') {
    streamToClient(event.delta)
  }
}`,
    'express.ts': `const parser = openA2uiStream({
  afterRejectedBlock: 'continue',
})

for (const chunk of incoming) {
  parser.feed(chunk)
}
const tail = parser.close()
const tracking =
  parser.store.getSurface('tracking')`,
    'history.ts': `const history = projectHistoryForModel(
  messages,
  {
    modelVisiblePathsBySurface: {
      tracking: ['/status', '/bin'],
    },
  },
)`,
    'visibility.ts': `const print = {
  name: 'print-label',
  _meta: {
    ui: {
      visibility: ['app'],
      resourceUri: 'ui://orders/label',
    },
  },
}

const visible = filterModelVisibleTools([print])
assertToolCallableByCaller(print, 'app')`,
    'reserve.ts': `const store = createMemoryCommandStore()
const executor = createCommandExecutor({ store })

const result = await executor.execute(reserve, {
  input: { units: 1 },
  idempotencyKey: 'reserve-order-10480',
  actor: {
    kind: 'principal',
    subject: 'C-17',
  },
  correlationId: 'order-10480',
})`,
    'spec.ts': `await defineService(router, {
  name: 'orders',
  auth: authentication,
  port: 3001,
  openapi: {
    title: 'Orders API',
    description: 'Customer orders',
  },
})`,
  };
  for (
    const [, name, block] of source.matchAll(
      /^ *\/\/ display (\S+)\n([\s\S]*?)^ *\/\/ end display/gm,
    )
  ) {
    const indent = block.match(/^ */)[0].length;
    snippets[name] = block.trimEnd().split('\n').map((line) => line.slice(indent)).join('\n');
  }
  return snippets;
}
