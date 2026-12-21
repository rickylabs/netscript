/** Check the same external ESM consumer against local unpublished sources on three runtimes. */
import { strict as assert } from 'node:assert';
import { cp } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pkg = join(root, 'packages', 'database-drizzle');
const deno = Deno.execPath();
const read = async (path: string) => JSON.parse(await Deno.readTextFile(path));
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function command(cwd: string, executable: string, args: string[]) {
  const result = await new Deno.Command(executable, {
    args,
    cwd,
    env: { NODE_OPTIONS: '', NODE_PATH: '' },
  }).output();
  assert(result.success, decode(result.stderr));
  return decode(result.stdout).trim();
}

async function node(version: string) {
  const key = 'NETSCRIPT_NODE_' + version.split('.')[0];
  const path = Deno.env.get(key);
  assert(
    path && isAbsolute(path),
    'Set ' + key + ' to the absolute Node ' + version + ' executable.',
  );
  const binary = await Deno.realPath(path);
  assert.equal(await command(root, binary, ['--version']), 'v' + version);
  return binary;
}

interface Resolutions {
  readonly npmPackages: Record<string, { readonly dependencies?: readonly string[] }>;
}

// Project only the reachable npm records. Keep original IDs, optional peers and integrity data.
async function project(cwd: string, imports: Record<string, string>) {
  const lock = await read(join(root, 'deno.lock'));
  const { npmPackages }: Resolutions = JSON.parse(
    await command(root, deno, [
      'info',
      '--json',
      '--frozen',
      join(pkg, 'src/control-plane/mod.ts'),
    ]),
  );
  const specifiers: Record<string, string> = {};
  const npm: Record<string, unknown> = {};
  function visit(id: string) {
    if (Object.hasOwn(npm, id)) return;
    assert(lock.npm[id]?.integrity && npmPackages[id], 'Missing locked npm dependency ' + id);
    npm[id] = lock.npm[id];
    for (const dep of npmPackages[id].dependencies ?? []) visit(dep);
  }
  for (const [name, spec] of Object.entries(imports)) {
    specifiers[spec] = lock.specifiers[spec];
    visit(name + '@' + specifiers[spec]);
  }
  const workspace = { dependencies: Object.keys(specifiers).sort() };
  const pinned = JSON.stringify({ version: lock.version, specifiers, npm, workspace });
  const path = join(cwd, 'deno.lock');
  await Deno.writeTextFile(path, pinned);
  await command(cwd, deno, ['install', '--cached-only', '--frozen']);
  assert.equal(await Deno.readTextFile(path), pinned);
  return Object.keys(npm).length;
}

async function setup(cwd: string) {
  const manifest = await read(join(pkg, 'deno.json'));
  const { catalog } = await read(join(root, 'deno.json'));
  const imports: Record<string, string> = {};
  for (const [name, value] of Object.entries(manifest.imports)) {
    if (value === 'catalog:') imports[name] = 'npm:' + name + '@' + catalog[name];
  }
  assert.equal(Object.keys(imports).length, 5);
  const local: Record<string, string> = {
    '@netscript/database/contracts': './database/src/contracts/mod.ts',
  };
  for (const [subpath, entry] of Object.entries<string>(manifest.exports)) {
    local[manifest.name + subpath.slice(1)] = './drizzle/' + entry.slice(2);
  }
  assert.equal(Object.keys(local).length, 7);
  await Deno.writeTextFile(
    join(cwd, 'deno.json'),
    JSON.stringify({ nodeModulesDir: 'auto', imports: { ...imports, ...local } }),
  );
  const packages = await project(cwd, imports);
  const drizzle = join(cwd, 'drizzle');
  const database = join(cwd, 'database');
  await cp(join(pkg, 'src'), join(drizzle, 'src'), {
    recursive: true,
    filter: (path) => path !== join(pkg, 'src', 'testing'),
  });
  await Deno.copyFile(join(pkg, 'mod.ts'), join(drizzle, 'mod.ts'));
  await cp(join(root, 'packages/database/src/contracts'), join(database, 'src/contracts'), {
    recursive: true,
  });
  await Deno.writeTextFile(
    join(drizzle, 'package.json'),
    JSON.stringify({ name: manifest.name, type: 'module', exports: manifest.exports }),
  );
  await Deno.writeTextFile(
    join(database, 'package.json'),
    JSON.stringify({
      name: '@netscript/database',
      type: 'module',
      exports: { './contracts': './src/contracts/mod.ts' },
    }),
  );
  const scope = join(cwd, 'node_modules', '@netscript');
  await Deno.mkdir(scope, { recursive: true });
  await Deno.symlink(drizzle, join(scope, 'database-drizzle'), { type: 'dir' });
  await Deno.symlink(database, join(scope, 'database'), { type: 'dir' });
  await Deno.writeTextFile(join(cwd, 'package.json'), '{"type":"module"}');
  return packages;
}

assert.equal(Deno.version.deno, '2.9.8');
const binaries = [deno, await node('22.24.0'), await node('24.20.0')];
await command(root, deno, [
  'check',
  '--unstable-kv',
  '--cached-only',
  '--frozen',
  join(pkg, 'tests/consumer.ts'),
]);
const cwd = await Deno.makeTempDir();
try {
  const packages = await setup(cwd);
  const results: unknown[] = [];
  for (const binary of binaries) {
    const args = binary === deno
      ? ['run', '--unstable-kv', '--cached-only', '--frozen', '--allow-all']
      : ['--experimental-strip-types'];
    const dir = await Deno.makeTempDir({ dir: cwd, prefix: 'w2-consumer-' });
    const consumer = join(dir, 'consumer.ts');
    await Deno.copyFile(join(pkg, 'tests/consumer.ts'), consumer);
    const snapshot = JSON.parse(await command(cwd, binary, [...args, consumer]));
    assert.equal(snapshot.entries, 6);
    if (results.length) assert.deepEqual(snapshot, results[0]);
    results.push(snapshot);
  }
  assert.equal(results.length, 3);
  console.log(
    JSON.stringify({
      deno: Deno.version.deno,
      node: ['22.24.0', '24.20.0'],
      packages,
      matched: results.length,
      snapshot: results[0],
    }),
  );
} finally {
  await Deno.remove(cwd, { recursive: true });
}
