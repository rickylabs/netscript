/**
 * The camera of the figure viewer: a pure value, so a test can move it without a browser.
 *
 * `k` is the size of one unit of the drawing in pixels. `x` and `y` are the place of the drawing's
 * corner on the stage, in pixels.
 */
export interface Camera {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
}
export interface Spot {
  readonly x: number;
  readonly y: number;
}
/** The space around the drawing, so the bars of the viewer do not cover it. */
export interface Room {
  readonly top: number;
  readonly side: number;
  readonly bottom: number;
}

/** The smallest text of a drawing has 13 px. On a phone, which is held closer, 12 px are enough. */
export const readable = (narrow: boolean): number => narrow ? 12 / 13 : 1;
const LARGEST = 4;

/** The whole drawing in the middle of the stage. It never gets larger than drawn. */
export function whole(drawing: Size, stage: Size, room: Room): Camera {
  const h = stage.h - room.top - room.bottom;
  const k = Math.min(1, (stage.w - room.side * 2) / drawing.w, h / drawing.h);
  return { k, x: (stage.w - drawing.w * k) / 2, y: room.top + (h - drawing.h * k) / 2 };
}

/** The first view: the whole drawing, or its start when the whole would be too small to read. */
export function opening(
  drawing: Size,
  stage: Size,
  room: Room,
  start: Spot,
  least: number,
): Camera {
  const all = whole(drawing, stage, room);
  if (all.k >= least) return all;
  const k = 1;
  const free = stage.w - drawing.w * k;
  // A drawing that is wider than the stage starts at its first shape and leaves no empty side.
  const x = free >= 0
    ? free / 2
    : Math.max(free - room.side, Math.min(room.side, stage.w / 2 - start.x * k));
  return { k, x, y: room.top };
}

/** Zoom, and keep the place under the pointer where it is. */
export function zoomAt(camera: Camera, factor: number, at: Spot, least: number): Camera {
  const k = Math.min(LARGEST, Math.max(least, camera.k * factor));
  const f = k / camera.k;
  return { k, x: at.x - (at.x - camera.x) * f, y: at.y - (at.y - camera.y) * f };
}

/** Keep a part of the drawing on the stage: it can leave it by half, not completely. */
export function keep(camera: Camera, drawing: Size, stage: Size): Camera {
  const axis = (at: number, length: number, room: number): number => {
    const slack = Math.min(length, room) / 2;
    return Math.min(room - slack, Math.max(slack - length, at));
  };
  return {
    k: camera.k,
    x: axis(camera.x, drawing.w * camera.k, stage.w),
    y: axis(camera.y, drawing.h * camera.k, stage.h),
  };
}

/** Bring a part into the free area of the stage with the shortest way. */
export function show(
  camera: Camera,
  part: Spot & Size,
  stage: Size,
  room: Room,
): Camera {
  const axis = (at: number, from: number, size: number, low: number, high: number): number => {
    const a = at + from * camera.k;
    const b = a + size * camera.k;
    if (b - a > high - low) return at + (low + high) / 2 - (a + b) / 2;
    return a < low ? at + low - a : b > high ? at + high - b : at;
  };
  return {
    k: camera.k,
    x: axis(camera.x, part.x, part.w, room.side, stage.w - room.side),
    y: axis(camera.y, part.y, part.h, room.top, stage.h - room.bottom),
  };
}
