import { assert, assertAlmostEquals, assertEquals } from '@std/assert';
import '../brand/sequence.js';

type Layer = {
  name: string;
  tracks: Record<string, [number, number][]>;
};
type Scene = { layers: Layer[]; stops: number[]; duration: number };
const { orderScene } = globalThis as typeof globalThis & {
  orderScene(kind: 'jobs' | 'streams', setting: number): Scene;
};

function checkTimeline({ layers, duration, stops }: Scene) {
  for (const [i, t] of stops.entries()) {
    assert(t > (stops[i - 1] ?? 0) && t < duration);
  }
  for (const { name, tracks } of layers) {
    for (const [key, frames] of Object.entries(tracks)) {
      let previous = -1;
      for (const [time, value] of frames) {
        assert(time >= 0 && time > previous && time <= duration, name);
        assert(Number.isFinite(value), name);
        if (key === 'a') assert(value >= 0 && value <= 1, name);
        previous = time;
      }
    }
  }
}

Deno.test('Only the receipt travels again, after waits of one and two seconds', () => {
  for (const failures of [0, 1, 2]) {
    const scene = orderScene('jobs', failures);
    checkTimeline(scene);
    assertEquals(scene.layers.filter((l) => l.name === 'Order confirmed').length, 1);
    const attempts = scene.layers.filter((l) => l.name.startsWith('Send '));
    assertEquals(attempts.length, failures + 1);
    for (let i = 1; i < attempts.length; i++) {
      const [, [arrived]] = attempts[i - 1].tracks.x;
      const [[sent]] = attempts[i].tracks.x;
      assertAlmostEquals(sent - arrived, 2 ** (i - 1));
    }
  }
});

Deno.test('Replay starts after the last saved update, even if 43 already arrived', () => {
  for (const saved of [42, 43]) {
    const scene = orderScene('streams', saved);
    checkTimeline(scene);
    const replay = scene.layers.filter((l) => l.name.startsWith('Replay '));
    assertEquals(replay.map((l) => l.name), [
      ...(saved === 42 ? ['Replay 43'] : []),
      'Replay 44',
      'Replay 45',
    ]);
    let last = 0;
    for (const layer of replay) {
      const [[sent], [arrived]] = layer.tracks.x;
      assert(sent >= last && sent < arrived);
      last = arrived;
    }
  }
});
