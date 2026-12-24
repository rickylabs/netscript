/** The camera of the figure viewer: where a figure opens, and what zooming and panning may do. */
import { assertAlmostEquals, assertEquals } from '@std/assert';
import { keep, opening, readable, show, whole, zoomAt } from '../client/figures/motion.ts';

const desktop = { w: 1440, h: 900 };
const phone = { w: 390, h: 844 };
const room = { top: 72, side: 24, bottom: 72 };

Deno.test('a figure that fits opens whole, in the middle, and never larger than drawn', () => {
  const camera = opening({ w: 720, h: 400 }, desktop, room, { x: 0, y: 0 }, readable(false));
  assertEquals(camera.k, 1);
  assertEquals(camera.x, (1440 - 720) / 2);
  assertEquals(camera.y, 72 + (900 - 144 - 400) / 2);
});

Deno.test('a figure that would be too small to read opens at its start in full size', () => {
  const drawing = { w: 1200, h: 500 };
  const camera = opening(drawing, phone, room, { x: 120, y: 40 }, readable(true));
  assertEquals(camera.k, 1);
  assertEquals(camera.y, room.top);
  // The first shape is on the stage, and the left edge leaves no empty side.
  const first = camera.x + 120;
  assertEquals(first > 0 && first < phone.w, true);
  assertEquals(camera.x <= room.side, true);
  assertEquals(whole(drawing, phone, room).k < readable(true), true);
});

Deno.test('zooming keeps the place under the pointer and stops at its limits', () => {
  const start = { k: 1, x: 100, y: 50 };
  const at = { x: 460, y: 320 };
  const near = zoomAt(start, 1.5, at, 0.25);
  assertAlmostEquals((at.x - near.x) / near.k, (at.x - start.x) / start.k);
  assertAlmostEquals((at.y - near.y) / near.k, (at.y - start.y) / start.k);
  assertEquals(zoomAt(start, 100, at, 0.25).k, 4);
  assertEquals(zoomAt(start, 0.001, at, 0.25).k, 0.25);
});

Deno.test('panning can take a figure half off the stage, not out of sight', () => {
  const drawing = { w: 800, h: 400 };
  for (const far of [-10_000, 10_000]) {
    const camera = keep({ k: 1, x: far, y: far }, drawing, desktop);
    const seenX = Math.min(desktop.w, camera.x + drawing.w) - Math.max(0, camera.x);
    const seenY = Math.min(desktop.h, camera.y + drawing.h) - Math.max(0, camera.y);
    assertEquals([seenX, seenY], [drawing.w / 2, drawing.h / 2]);
  }
  const inside = { k: 1, x: 200, y: 100 };
  assertEquals(keep(inside, drawing, desktop), inside);
});

Deno.test('a chosen part moves into the free area by the shortest way', () => {
  const camera = { k: 1, x: 0, y: 72 };
  const part = { x: 2000, y: 100, w: 160, h: 60 };
  const moved = show(camera, part, desktop, room);
  assertEquals(moved.x + part.x + part.w, desktop.w - room.side);
  assertEquals(moved.y, camera.y);
  assertEquals(show(moved, part, desktop, room), moved);
});
