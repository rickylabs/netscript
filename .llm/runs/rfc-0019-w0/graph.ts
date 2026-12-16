import { strict as assert } from 'node:assert';
import { base, checked, sha } from './evidence.ts';
import { pathToFileURL } from 'node:url';

import { cover, inventory, type Member, publicPaths } from './inventory.ts';
type Graph = {
  modules: {
    specifier: string;
    error?: string;
    dependencies?: {
      specifier: string;
      code?: { specifier: string };
      type?: { specifier: string };
    }[];
  }[];
};
const packageName = /^(?:jsr:\/?)?(@netscript\/[\w-]+)(?:@([^/]+))?(\/.*)?$/;
export const candidates: string[] = ['0.1.0-alpha.1', '0.1.0-rc.1'];
const adapters = ['postgres', 'mysql', 'mssql', 'turso', 'sqlite'].map((d) =>
  '@netscript/database-drizzle-' + d
);

export function audit(
  graph: Graph,
  pin: string,
): {
  versions: Record<string, number>;
  mixedModules: number;
  wrong: string[];
  nonExactOrWrong: string[];
  accepted: boolean;
} {
  const versions: Record<string, number> = {};
  const requirements = new Set<string>(), wrong = new Set<string>();
  let modules = 0;
  assert(graph.modules.length);
  for (const mod of graph.modules) {
    assert(!mod.error, mod.error);
    const resolved = /^https:\/\/jsr.io\/(@netscript\/[\w-]+)\/([^/]+)\//.exec(mod.specifier);
    if (resolved) {
      const [, name, v] = resolved;
      versions[v] = (versions[v] ?? 0) + 1;
      if (v !== pin) {
        modules++;
        wrong.add(name);
      }
    }
    for (const dep of mod.dependencies ?? []) {
      const m = packageName.exec(dep.specifier);
      if (m && (!dep.specifier.startsWith('jsr:') || m[2] !== pin)) requirements.add(dep.specifier);
    }
  }
  assert(
    versions[pin] &&
      graph.modules.some((m) =>
        m.specifier.startsWith('https://jsr.io/@netscript/cli/' + pin + '/')
      ),
  );
  return {
    versions,
    mixedModules: modules,
    wrong: [...wrong].sort(),
    nonExactOrWrong: [...requirements].sort(),
    accepted: !modules && !requirements.size,
  };
}
export function order(edges: Record<string, string[]>): string[] {
  // Break ties deterministically. MCP and CLI run last if the graph allows.
  const weight = (name: string) =>
    name === '@netscript/cli' ? 2 : name === '@netscript/mcp' ? 1 : 0;
  const nodes = Object.keys(edges).sort().sort((a, b) => weight(a) - weight(b)),
    ordered: string[] = [];
  while (ordered.length < nodes.length) {
    const next = nodes.find((n) =>
      !ordered.includes(n) && edges[n].every((d) => ordered.includes(d))
    );
    assert(next, 'unresolved dependency or cycle in publication order');
    ordered.push(next);
  }
  return ordered;
}
function source() {
  const index = new Map<string, string>();
  const entrypoints: string[] = [];
  const members = inventory();
  const paths = publicPaths(members);
  for (const member of members) {
    index.set(pathToFileURL(member.path + '/').href, member.name);
    for (const value of Object.values(member.exports)) {
      entrypoints.push(pathToFileURL(member.path + '/' + value).href);
    }
  }
  const root = Deno.makeTempFileSync({ suffix: '.ts' });
  try {
    Deno.writeTextFileSync(
      root,
      entrypoints.sort().map((x) =>
        'import ' + JSON.stringify(x) + (x.endsWith('.json') ? ' with {type:"json"};' : ';')
      ).join('\n'),
    );
    const graph: Graph = JSON.parse(
      checked('deno', ['info', '--frozen', '--json', '--config', 'deno.json', root]),
    );
    const owner = (url: string) =>
      index.get(url.slice(0, url.lastIndexOf('/')) + '/') ??
        [...index].find(([k]) => url.startsWith(k))?.[1];
    const imports: Record<string, string[]> = Object.fromEntries(
      [...index.values()].sort().map((n) => [n, []]),
    );
    for (const mod of graph.modules) {
      assert(!mod.error, mod.error);
      const from = owner(mod.specifier);
      if (!from) continue;
      for (const dep of mod.dependencies ?? []) {
        for (const target of [dep.code, dep.type]) {
          if (!target) continue;
          const to = owner(target.specifier);
          const m = packageName.exec(dep.specifier);
          if (m) assert.equal(to, m[1], dep.specifier);
          if (to && to !== from) imports[from].push(m ? to + (m[3] ?? '') : to);
        }
      }
    }
    for (const name in imports) imports[name] = [...new Set(imports[name])].sort();
    const cli = imports['@netscript/cli'];
    for (const edge of ['@netscript/mcp', '@netscript/mcp/cli', '@netscript/sdk/auto-update']) {
      assert(cli.includes(edge), edge);
    }
    const edges = Object.fromEntries(
      Object.entries(imports).map(([name, list]) => [
        name,
        list.map((s) => s.split('/').slice(0, 2).join('/')),
      ]),
    );
    const currentOrder = order(edges);
    // The following edges describe the RFC overlay only. These packages don't exist at the base.
    (edges['@netscript/database-drizzle'] ??= []).push('@netscript/database');
    for (const name of adapters) (edges[name] ??= []).push('@netscript/database-drizzle');
    for (const plugin of ['auth', 'sagas', 'streams', 'workers', 'triggers']) {
      edges['@netscript/plugin-' + plugin].push(...adapters);
    }
    const candidateOrder = order(edges);
    assert(candidateOrder.indexOf('@netscript/mcp') < candidateOrder.indexOf('@netscript/cli'));
    const pins = Object.fromEntries(
      candidates.map((pin) => [pin, candidateOrder.map((pkg) => 'jsr:' + pkg + '@' + pin)]),
    );
    return {
      paths,
      imports,
      currentOrder,
      candidateOrder,
      candidates,
      pins,
      projected: adapters.filter((x) => !currentOrder.includes(x)),
    };
  } finally {
    Deno.removeSync(root);
  }
}
export function published(graph: Graph, pin: string, members: Member[]): string[] {
  const root = graph.modules.find((m) => m.specifier.endsWith('/candidate.ts'));
  assert(root?.dependencies);
  const paths = root.dependencies.map((d) => {
    const m = packageName.exec(d.specifier);
    assert(m && m[2] === pin && d.specifier.startsWith('jsr:'), d.specifier);
    return m[1] + (m[3] ?? '');
  });
  cover(members, paths);
  const edges: Record<string, string[]> = {};
  for (const m of graph.modules) {
    const match = /^https:\/\/jsr.io\/(@netscript\/[\w-]+)\/([^/]+)\//.exec(m.specifier);
    if (!match) continue;
    const [, name, v] = match;
    assert.equal(v, pin);
    const row = edges[name] ??= [];
    for (const d of m.dependencies ?? []) {
      const req = packageName.exec(d.specifier);
      if (!req) continue;
      assert.equal(req[2], pin, d.specifier);
      assert(paths.includes(req[1] + (req[3] ?? '')), d.specifier);
      if (req[1] !== name) row.push(req[1]);
    }
  }
  assert.deepEqual(Object.keys(edges).sort(), members.map((x) => x.name).sort());
  const result = order(edges);
  assert(
    result.includes('@netscript/mcp') &&
      result.indexOf('@netscript/mcp') < result.indexOf('@netscript/cli'),
  );
  return result;
}
function consumer(pin: string, members?: Member[]) {
  const cwd = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(cwd + '/deno.json', '{}\n');
    const cli = members ? 'candidate.ts' : 'jsr:@netscript/cli@' + pin;
    if (members) {
      Deno.writeTextFileSync(
        cwd + '/candidate.ts',
        members.flatMap((m) =>
          Object.entries(m.exports).map(([key, file]) =>
            'import ' + JSON.stringify('jsr:' + m.name + '@' + pin + key.slice(1)) +
            (file.endsWith('.json') ? ' with {type:"json"};' : ';')
          )
        ).join('\n'),
      );
    }
    const graphs = [];
    for (const mode of ['--no-lock', '--frozen']) {
      if (mode === '--frozen') {
        checked('deno', ['install', '--lockfile-only', '--entrypoint', cli], cwd);
      }
      const args = ['info', '--json', mode, '--config', 'deno.json', cli];
      const raw = checked('deno', args, cwd);
      const graph: Graph = JSON.parse(raw);
      graphs.push({
        args,
        exit: 0,
        digest: sha(raw),
        ...audit(graph, pin),
        order: members ? published(graph, pin, members) : undefined,
      });
    }
    return graphs;
  } finally {
    Deno.removeSync(cwd, { recursive: true });
  }
}
if (import.meta.main) {
  const pin = Deno.args[0];
  if (pin) {
    assert(candidates.includes(pin));
    const results = consumer(pin, inventory());
    console.log(JSON.stringify(results));
    assert(results.every((x) => x.accepted));
    assert.deepEqual(results[0].order, results[1].order);
  } else {
    checked('git', [
      'diff',
      '--exit-code',
      base,
      '--',
      'packages',
      'plugins',
      'deno.json',
      'deno.lock',
    ]);
    const current = source();
    const negative = consumer('0.0.12-canary.3');
    assert(negative.every((g) => !g.accepted && g.mixedModules > 0 && g.nonExactOrWrong.length));
    console.log(JSON.stringify({ base, ...current, negative }));
  }
}
