import { assert, assertAlmostEquals, assertEquals, assertMatch } from '@std/assert';
import { closestPoint, crossLabels, crossScale } from '../../src/model/cross.ts';
import { negativeText, unreadableText } from '../../src/model/figure-problems.ts';
import { readFigureRows, sharesOf, sumOf } from '../../src/model/figure-rows.ts';
import { cellsOf, circlesOf, tilesOf } from '../../src/model/parts.ts';
import { lastOrder, placePath, placesOf } from '../../src/model/places.ts';
import { safeHref } from '../../src/runtime/href.ts';

Deno.test('values that are no numbers are gaps, and two equal names stay two rows', () => {
  const rows = [
    { name: 'Support', count: 4 },
    { name: 'Support', count: '12.50' },
    { name: 'Sales', count: NaN },
    { name: 'Design', count: Infinity },
    { name: null, count: undefined },
  ];
  const { names, keys, values } = readFigureRows(rows, 'name', 'count');
  assertEquals(names, ['Support', 'Support', 'Sales', 'Design', '']);
  assertEquals(new Set(keys).size, 5);
  assertEquals(values, [4, 12.5, null, null, null]);
});

Deno.test('shares only have positive parts', () => {
  assertEquals(sharesOf([3, 1, null, -4]), [0.75, 0.25, 0, 0]);
  assertEquals(sharesOf([0, 0]), [0, 0]);
  assertEquals(sharesOf([-1]), [0]);
  assertEquals(sharesOf([]), []);
});

Deno.test('a developer reads how many values a chart cannot draw', () => {
  assertEquals(negativeText('value', [1, 0, null]), undefined);
  assertMatch(negativeText('value', [1, -2, -3]) ?? '', /^Values below zero in value: 2\./);
  assertEquals(unreadableText('value', [1, null], [1, null]), undefined);
  assertMatch(
    unreadableText('value', [NaN, 'abc', 2], [null, null, 2]) ?? '',
    /^Values that are not numbers in value: 2\./,
  );
});

Deno.test('the cells of a waffle add up, and a small part keeps one', () => {
  for (const values of [[1], [1, 1, 1], [997, 1, 1, 1], [50, 30, 20], [5, 4, 3, 2, 1, 0]]) {
    const cells = cellsOf(sharesOf(values), 200);
    assertEquals(sumOf(cells), 200);
    values.forEach((value, i) => assert(value ? cells[i] > 0 : cells[i] === 0));
  }
  assertEquals(cellsOf([0, 0], 200), [0, 0]);
  // More positive categories than cells still sum to the exact cell count.
  const crowded = cellsOf(sharesOf(Array.from({ length: 201 }, () => 1)), 200);
  assertEquals(sumOf(crowded), 200);
  assert(crowded.every((n) => n >= 0));
  const skewed = cellsOf(sharesOf(Array.from({ length: 250 }, (_, i) => i + 1)), 200);
  assertEquals(sumOf(skewed), 200);
  assert(skewed.every((n) => n >= 0));
});

Deno.test('the tiles of a map have the area of their share and do not overlap', () => {
  const shares = sharesOf([148, 96, 61, 27, 9, 0]);
  const tiles = tilesOf(shares, 1.9);
  assertEquals(tiles[5], undefined);
  const placed = tiles.filter((tile) => tile !== undefined);
  placed.forEach((a, i) => {
    assertAlmostEquals(a.w * a.h, shares[i], 1e-9);
    assert(a.x >= -1e-9 && a.y >= -1e-9 && a.x + a.w <= 1 + 1e-9 && a.y + a.h <= 1 + 1e-9);
    for (const b of placed.slice(i + 1)) {
      const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const down = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert(across < 1e-9 || down < 1e-9);
    }
  });
});

Deno.test('circles have the area of their share, stay in their box and do not overlap', () => {
  const shares = sharesOf([40, 25, 15, 10, 6, 3, 1, 0]);
  const { circles, width, height } = circlesOf(shares);
  assertEquals(circles[7], undefined);
  const placed = circles.filter((circle) => circle !== undefined);
  placed.forEach((a, i) => {
    assertAlmostEquals(a.r ** 2, shares[i], 1e-9);
    assert(a.x - a.r >= -1e-9 && a.x + a.r <= width + 1e-9);
    assert(a.y - a.r >= -1e-9 && a.y + a.r <= height + 1e-9);
    for (const b of placed.slice(i + 1)) assert(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r);
  });
  assertEquals(circlesOf([0]).width, 0);
});

Deno.test('places count from the first, and a shorter history starts later', () => {
  const places = placesOf([[1, 5], [3, 3], [9]]);
  assertEquals(places, [[1, 1], [0, 2], [null, 0]]);
  assertEquals(lastOrder(places), [2, 0, 1]);
  assertEquals(placesOf([[2], [2]]), [[0], [1]]);
  assertEquals(placesOf([]), []);
  assertEquals(placePath([0, null, 1], 2), 'M0 250M1000 750');
  assertEquals(placePath([0], 1), 'M500 500');
});

Deno.test('a scale of points starts at zero, or near the values when they are far from it', () => {
  assertEquals(crossScale([4, 480], false).ticks, [0, 200, 400, 600]);
  assertEquals(crossScale([1002, 1009], false).ticks[0], 1002);
  assertEquals(crossScale([5], false).ticks[0], 0);
  assertEquals(crossScale([-8, -2], false).ticks.at(-1), 0);
  const negative = crossScale([-5, 5], false);
  assertAlmostEquals(negative.at(0), 0.5);
  const log = crossScale([3, 300], true);
  assertEquals(log.ticks, [3, 10, 30, 100, 300]);
  assertAlmostEquals(log.at(log.valueAt(0.3)), 0.3);
  for (
    const values of [
      [1, 1],
      [1e-9, 1e12],
      [0.02, 0.03],
      [1e-308, 1e308],
      [1, Number.MAX_VALUE],
      [Number.MIN_VALUE, Number.MAX_VALUE],
    ]
  ) {
    const { ticks, at, valueAt } = crossScale(values, true);
    assert(ticks.length <= 6);
    assert(ticks.every(Number.isFinite));
    for (const value of values) {
      assert(Number.isFinite(at(value)) && at(value) >= 0 && at(value) <= 1);
    }
    assert(Number.isFinite(valueAt(0)) && valueAt(0) > 0);
    assert(Number.isFinite(valueAt(0.5)) && valueAt(0.5) > 0);
    assert(Number.isFinite(valueAt(1)) && valueAt(1) > 0);
  }
  const extreme = crossScale([-1e308, 1e308], false);
  assert(extreme.ticks.every(Number.isFinite));
  assertAlmostEquals(extreme.at(0), 0.5);
  assert(Number.isFinite(extreme.at(-1e308)) && Number.isFinite(extreme.at(1e308)));
  assertAlmostEquals(extreme.valueAt(0.5), 0);
});

Deno.test('no name of a point touches another name, a line or a point at any width', () => {
  const noise = (seed: number) => Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const points = Array.from({ length: 60 }, (_, i) => ({
    u: noise(i + 1),
    v: noise(i + 100),
    name: `Point ${i}`,
    focus: i < 3,
  }));
  const line = { label: 'Even', at: (part: number) => part };
  const extent = { width: [400, 720], height: [180, 480] } as const;
  const { names, lines } = crossLabels(points, 5.5, [line], extent);
  assert(names.filter(Boolean).length > 10);
  const half = 'Point 00'.length * 7.6 / 2;
  for (const width of [400, 470, 555, 640, 720]) {
    for (const height of [180, 290, 480]) {
      const boxes = points.flatMap(({ u, v }, i) => {
        const side = names[i];
        if (!side) return [];
        const x = u * width + { end: 1, start: -1, top: 0, bottom: 0 }[side] * (9.5 + half);
        const y = v * height + { end: 0, start: 0, top: 1, bottom: -1 }[side] * 15.5;
        return [{ x, y, w: names[i] ? `Point ${i}`.length * 3.8 : 0, h: 8 }];
      });
      const dots = points.map(({ u, v }) => ({ x: u * width, y: v * height, w: 5.5, h: 5.5 }));
      boxes.forEach((a, i) => {
        for (const b of [...boxes.slice(i + 1), ...dots]) {
          const apart = Math.abs(a.x - b.x) >= a.w + b.w - 4 || Math.abs(a.y - b.y) >= a.h + b.h;
          assert(apart, `${width} by ${height}`);
        }
      });
    }
  }
  assert(lines[0] === undefined || lines[0] > 0.2);
});

Deno.test('the closest point within reach is read', () => {
  const points = [{ u: 0, v: 0 }, { u: 0.5, v: 0.5 }];
  const size = { width: 200, height: 100 };
  assertEquals(closestPoint(points, { u: 0.45, v: 0.5 }, size, 48), 1);
  assertEquals(closestPoint(points, { u: 1, v: 1 }, size, 48), -1);
  assertEquals(closestPoint([], { u: 0, v: 0 }, size, 48), -1);
});

Deno.test('an address that runs a script is no link', () => {
  for (
    const good of ['/teams/a:b', '#top', '?a=b', 'teams', 'https://acme.test', 'mailto:a@acme.test']
  ) {
    assertEquals(safeHref(good), good);
  }
  for (
    const bad of [
      'javascript:alert(1)',
      ' JavaScript:alert(1)',
      'java\nscript:alert(1)',
      'data:text/html,a',
    ]
  ) {
    assertEquals(safeHref(bad), undefined);
  }
  assertEquals(safeHref(undefined), undefined);
});
