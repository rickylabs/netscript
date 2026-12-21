import { strict as assert } from 'node:assert';
import { audit, order, project, published } from './graph.ts';
import { cover, inventory, publicPaths } from './inventory.ts';

Deno.test('expected release surface grows independently of manifest, including JSON and new subpaths', () => {
  const members = inventory();
  const existing = publicPaths(members);
  assert(existing.includes('@netscript/mcp/cli'));
  assert(existing.includes('@netscript/sdk/desktop'));
  assert(existing.includes('@netscript/fresh-runtime'));
  const fresh = {
    name: '@netscript/fixture-runtime',
    path: 'fixture',
    exports: { '.': './mod.ts', './types': './types.ts', './errors': './errors.ts' },
  };
  const expanded = [...members, fresh, {
    name: '@netscript/database-drizzle',
    path: 'fixture',
    exports: { '.': './mod.ts', './dto': './dto.ts' },
  }];
  const paths = publicPaths(expanded);
  cover(expanded, paths);
  for (
    const omitted of [
      fresh.name,
      '@netscript/mcp',
      '@netscript/sdk/desktop',
      fresh.name + '/types',
      '@netscript/database-drizzle/dto',
    ]
  ) {
    assert.throws(() => cover(expanded, paths.filter((x) => x !== omitted)));
  }
  assert.throws(() => cover(expanded, existing));
  assert.throws(() => cover(expanded, [...paths, paths[0]]));
});
Deno.test('both exact emitted requirements and actual module URLs are mandatory', () => {
  const pin = '0.1.0-alpha.1';
  const members = ['@netscript/cli', '@netscript/mcp'].map((name) => ({
    name,
    path: '',
    exports: { '.': './mod.ts' },
  }));
  const fixture = (requirement: string, actual: string) => ({
    modules: [
      {
        specifier: 'file:///candidate.ts',
        dependencies: members.map((m) => ({
          specifier: 'jsr:' + m.name + '@' + pin,
          code: {
            specifier: 'https://jsr.io/' + m.name + '/' + (m.name.endsWith('cli') ? pin : actual) +
              '/mod.ts',
          },
        })),
      },
      {
        specifier: 'https://jsr.io/@netscript/cli/' + pin + '/mod.ts',
        dependencies: [{
          specifier: 'jsr:@netscript/mcp@' + requirement,
          code: { specifier: 'https://jsr.io/@netscript/mcp/' + actual + '/mod.ts' },
        }],
      },
      { specifier: 'https://jsr.io/@netscript/mcp/' + actual + '/mod.ts' },
    ],
  });
  assert(audit(fixture(pin, pin), pin).accepted);
  assert.deepEqual(published(fixture(pin, pin), pin, members), [
    '@netscript/mcp',
    '@netscript/cli',
  ]);
  for (const broken of [fixture('^' + pin, pin), fixture(pin, '0.1.0-alpha.2')]) {
    assert(!audit(broken, pin).accepted);
    assert.throws(() => published(broken, pin, members));
  }
  assert.throws(() => order({ cli: ['mcp'], mcp: ['cli'] }));
});

Deno.test('workspace discovery observes a new member even when a candidate list stays stale', () => {
  const root = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(root + '/deno.json', JSON.stringify({ workspace: ['packages/*'] }));
    const add = (name: string, subpath: string, publish = true) => {
      const folder = root + '/packages/' + name;
      Deno.mkdirSync(folder, { recursive: true });
      const exports = { '.': './mod.ts', ['./' + subpath]: './types.ts' };
      for (const file of Object.values(exports)) {
        Deno.writeTextFileSync(folder + '/' + file, 'export {};');
      }
      Deno.writeTextFileSync(
        folder + '/deno.json',
        JSON.stringify({ name: '@netscript/' + name, exports, publish }),
      );
    };
    add('cli', 'testing');
    add('mcp', 'cli');
    add('bench', 'private', false);
    const old = publicPaths(inventory(root));
    assert(!old.includes('@netscript/bench'));
    add('fresh-runtime', 'types');
    const updated = inventory(root);
    assert.equal(updated.length, 3);
    assert.throws(() => cover(updated, old));
    assert.throws(() => cover(updated, publicPaths(updated).filter((s) => s !== '@netscript/cli')));
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});
Deno.test('candidate discovery fails explicitly on conditional and wildcard exports', () => {
  const root = Deno.makeTempDirSync();
  try {
    Deno.mkdirSync(root + '/packages/demo', { recursive: true });
    Deno.writeTextFileSync(root + '/deno.json', JSON.stringify({ workspace: ['packages/*'] }));
    for (const exports of [{ '.': { default: './mod.ts' } }, { './*': './mod.ts' }]) {
      Deno.writeTextFileSync(
        root + '/packages/demo/deno.json',
        JSON.stringify({ name: '@netscript/demo', exports }),
      );
      assert.throws(() => inventory(root), /explicit expansion/);
    }
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

Deno.test('projecting the Drizzle candidates does not mutate the current graph', () => {
  const edges: Record<string, string[]> = Object.fromEntries(inventory().map((m) => [m.name, []]));
  const before = structuredClone(edges);
  const candidate = project(edges);
  assert.deepEqual(edges, before);
  assert.deepEqual(project(edges), candidate);
  assert.equal(candidate.candidateOrder.length, Object.keys(edges).length + 6);
});
