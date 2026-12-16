import { expandGlobSync } from 'jsr:@std/fs@1/expand-glob';
import { strict as assert } from 'node:assert';
import { dirname, resolve } from 'node:path';

export type Member = { path: string; name: string; exports: Record<string, string> };
// Discover from workspace selectors, independently of any requested publish or CLI graph.
export function inventory(root: string = Deno.cwd()): Member[] {
  const { workspace } = JSON.parse(Deno.readTextFileSync(resolve(root, 'deno.json')));
  const members = new Map<string, Member>();
  for (const pattern of workspace) {
    for (const { path } of expandGlobSync(pattern + '/deno.json', { root })) {
      const cfg = JSON.parse(Deno.readTextFileSync(path));
      if (cfg.publish === false || !cfg.name) continue;
      assert(/^@netscript\/[\w-]+$/.test(cfg.name), cfg.name);
      const exports = typeof cfg.exports === 'string' ? { '.': cfg.exports } : cfg.exports;
      assert(exports && Object.keys(exports).length > 0, cfg.name);
      for (const key in exports) {
        assert(key === '.' || key.startsWith('./'));
        assert(
          !key.includes('*') && typeof exports[key] === 'string' && !exports[key].includes('*'),
          'conditional or wildcard exports need explicit expansion: ' + cfg.name + ' ' + key,
        );
        assert(Deno.statSync(resolve(dirname(path), exports[key])).isFile);
      }
      const member = { path: dirname(path), name: cfg.name, exports };
      const prev = members.get(member.name);
      assert(!prev || prev.path === member.path, 'duplicate member ' + member.name);
      members.set(member.name, member);
    }
  }
  assert(members.size > 0);
  return [...members.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export function publicPaths(members: Member[]): string[] {
  return members.flatMap((m) => Object.keys(m.exports).map((key) => m.name + key.slice(1))).sort();
}
export function cover(members: Member[], actual: string[]): void {
  assert.deepEqual(
    [...actual].sort(),
    publicPaths(members),
    'candidate exports differ from workspace',
  );
}
