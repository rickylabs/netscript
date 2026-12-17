// Run from the workspace root. Only the isolated probe uses this config and generated client.
const scratch = '.llm/tmp/service-binding';
Deno.mkdirSync(scratch, { recursive: true });
const fixture = 'packages/database/tests/fixtures/command-store';
const read = Deno.readTextFileSync;
const write = (name: string, value: string) => Deno.writeTextFileSync(scratch + '/' + name, value);
write('schema.prisma', read(fixture + '/schema.prisma'));
write(
  'command-store.ts',
  read(fixture + '/command-store.ts.template')
    .replace("'../../../commands.ts'", "'@netscript/database/commands'"),
);

// Keep the rest of the accepted design exhibit, including its negative probes, verbatim.
const design = read('.llm/runs/2026-12-16-service-production-defaults/consumer.ts');
const start = design.indexOf('// E\n');
const end = design.indexOf('// D\n', start);
const executor = design.indexOf('declare function createCommandExecutor', end);
const next = design.indexOf('// F. Store', executor);
if (!(0 < start && start < end && end < executor && executor < next)) {
  throw new Error('Consumer exhibit changed, check declaration boundaries');
}
write(
  'consumer.ts',
  [
    design.slice(0, start).replace(
      '      validationStatus?: 400 | 422;\n      responseHeaders?: boolean;\n',
      '',
    ),
    "import { type CacheKey, type FencedKv, createReadCache } from '@netscript/kv/singleflight';\n",
    "import { bindCommand, createCommandExecutor } from '@netscript/service/commands';\n",
    'type Ingress = ServiceHandlerContext & { readonly idempotencyKey?: string; resHeaders?: Headers };\n',
    design.slice(end, executor),
    design.slice(next),
  ].join(''),
);

// Pin the generated client's imports to the repo lock and resolve framework exports to this tree.
const root = JSON.parse(read('deno.json'));
const lock = JSON.parse(read('deno.lock'));
const imports: Record<string, string> = { ...root.imports };
for (const [name, version] of Object.entries(root.catalog)) {
  const specifier = 'npm:' + name + '@' + version;
  if (specifier in lock.specifiers) imports[name] = specifier;
}
for (
  const name of [
    'service',
    'database',
    'kv',
    'contracts',
    'telemetry',
    'config',
    'logger',
    'sdk',
    'validation',
  ]
) {
  const path = 'packages/' + name + '/deno.json';
  try {
    const member = JSON.parse(read(path));
    for (const [id, spec] of Object.entries(member.imports ?? {})) {
      if (typeof spec === 'string' && /^(jsr|npm):/.test(spec) && !id.startsWith('@netscript/')) {
        imports[id] = spec;
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}
for (const entry of Deno.readDirSync('packages')) {
  if (!entry.isDirectory) continue;
  const url = new URL('../../../packages/' + entry.name + '/deno.json', import.meta.url);
  try {
    const member = JSON.parse(read(url));
    const exports = typeof member.exports === 'string' ? { '.': member.exports } : member.exports;
    for (const [key, path] of Object.entries(exports ?? {})) {
      if (typeof path === 'string') imports[member.name + key.slice(1)] = new URL(path, url).href;
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}
write(
  'deno.json',
  JSON.stringify({
    catalog: root.catalog,
    imports,
    compilerOptions: { ...root.compilerOptions, isolatedDeclarations: false },
  }),
);
