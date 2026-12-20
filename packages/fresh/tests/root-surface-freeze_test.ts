import { assertEquals } from '@std/assert';

interface RootSymbol {
  name: string;
  declarations: { kind: string }[];
}

Deno.test('RFC 0017 keeps exactly the five Fresh root exports, including type-only exports', async () => {
  const entry = new URL('../mod.ts', import.meta.url);
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--json', '--frozen', entry.href],
  }).output();
  const decoder = new TextDecoder();
  assertEquals(code, 0, decoder.decode(stderr));
  const doc = JSON.parse(decoder.decode(stdout));
  assertEquals(doc.version, 2);
  const symbols: RootSymbol[] = doc.nodes[entry.href].symbols;
  assertEquals(
    symbols.flatMap(({ name, declarations }) => declarations.map(({ kind }) => `${kind} ${name}`))
      .sort(),
    [
      'function hasAllCacheEntries',
      'function minCachedAt',
      'function projectCachedItemFromList',
      'interface CacheEntryLike',
      'interface CachedListEntryLike',
    ],
  );
});
