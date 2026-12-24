import { assert, assertEquals, assertThrows } from '@std/assert';
import { buildExplorer, readUses } from '../content/explorer-graph.ts';
import { halfOf, layOut, strand } from '../content/explorer-shapes.ts';
import type { DocsSiteManifest } from '../../../tools/docs-site/manifest/contract.ts';

/** Every number of a path. A drawing with one that is not finite does not show. */
function assertDrawable(path: string) {
  assert(/^M[\d. L-]+Z$/.test(path), path.slice(0, 80));
}

Deno.test('the packages are read from the imports of their source', () => {
  const uses = readUses();
  assertEquals(uses.size, 54);
  assert(uses.get('plugin-workers')!.includes('plugin-workers-core'));
  assertEquals(uses.get('plugin-workers')!.includes('plugin-triggers-core'), false);
  assertEquals(uses.get('plugin-workers')!.includes('plugin-sagas'), false);
  assertEquals(uses.get('plugin-ai')!.includes('fresh'), false);
  assertEquals(uses.get('plugin-streams')!.includes('fresh'), false);
  assertEquals(uses.get('contracts')!.includes('contracts'), false);
});

Deno.test('a package without a group stops the build', () => {
  const uses = new Map([...readUses(), ['brand-new', []]]);
  const empty = { baseUrl: 'https://example.com/', pages: [] } as unknown as DocsSiteManifest;
  assertThrows(() => buildExplorer(empty, uses), Error, 'brand-new');
});

Deno.test('a figure has a place for each package and room for each name', () => {
  for (const counts of [[0, 0], [1, 0], [0, 1], [3, 9], [33, 2]] as const) {
    const { body, height, middle, radius, sides } = layOut({ center: 470, arm: 212, counts });
    assertDrawable(body);
    for (const [index, side] of sides.entries()) {
      assertEquals(side.length, counts[index]);
      for (const { x, path } of side) {
        assertDrawable(path);
        assertEquals(x, 470 + (index ? 212 : -212));
      }
      for (const [i, { y }] of side.entries()) {
        if (i) assert(y - side[i - 1].y >= 24);
        assert(y > 0 && y < height);
      }
    }
    assert(middle - radius > 0);
    assert(radius > halfOf(Math.max(...counts)));
  }
});

Deno.test('the upright strand goes through every stop', () => {
  assertDrawable(strand(16, 16, []));
  const path = strand(16, 16, [100, 144]);
  assertDrawable(path);
  const heights = Array.from(path.matchAll(/[ML][\d.-]+ ([\d.-]+)/g), ([, y]) => Number(y));
  assertEquals([Math.min(...heights), Math.max(...heights)], [0, 150]);
});
