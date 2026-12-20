import { assertEquals } from '@std/assert';
import {
  type ChartEvent,
  type ChartState,
  createChartLink,
  nextChartState,
} from '../../src/domain/state.ts';

const IDLE: ChartState = { name: 'idle' };
const inspecting = (at: string): ChartState => ({ name: 'inspecting', at });
const pinned = (pin: string): ChartState => ({ name: 'pinned', pin });
const comparing = (pin: string, at: string): ChartState => ({ name: 'comparing', pin, at });
const point = (at: string): ChartEvent => ({ type: 'point', at });
const press = (at: string): ChartEvent => ({ type: 'press', at });
const LEAVE: ChartEvent = { type: 'leave' };
const ESCAPE: ChartEvent = { type: 'escape' };

const TABLE: readonly (readonly [ChartState, ChartEvent, ChartState])[] = [
  [IDLE, point('a'), inspecting('a')],
  [IDLE, press('a'), pinned('a')],
  [IDLE, LEAVE, IDLE],
  [IDLE, ESCAPE, IDLE],
  [inspecting('a'), point('b'), inspecting('b')],
  [inspecting('a'), press('a'), pinned('a')],
  [inspecting('a'), press('b'), pinned('b')],
  [inspecting('a'), LEAVE, IDLE],
  [inspecting('a'), ESCAPE, IDLE],
  [pinned('a'), point('b'), comparing('a', 'b')],
  [pinned('a'), point('a'), pinned('a')],
  [pinned('a'), press('b'), pinned('b')],
  [pinned('a'), press('a'), inspecting('a')],
  [pinned('a'), LEAVE, pinned('a')],
  [pinned('a'), ESCAPE, IDLE],
  [comparing('a', 'b'), point('c'), comparing('a', 'c')],
  [comparing('a', 'b'), point('a'), pinned('a')],
  [comparing('a', 'b'), press('b'), pinned('b')],
  [comparing('a', 'b'), press('a'), inspecting('a')],
  [comparing('a', 'b'), LEAVE, pinned('a')],
  [comparing('a', 'b'), ESCAPE, IDLE],
];

Deno.test('every action leads to the state of the table', async (t) => {
  for (const [state, event, next] of TABLE) {
    const at = 'at' in event ? ` ${event.at}` : '';
    await t.step(`${JSON.stringify(state)} and ${event.type}${at}`, () => {
      const before = JSON.stringify(state);
      assertEquals(nextChartState(state, event), next);
      assertEquals(JSON.stringify(state), before);
    });
  }
});

Deno.test('a link tells its listeners only about a change', () => {
  const link = createChartLink();
  const names: string[] = [];
  const stop = link.listen(() => names.push(link.state.name));
  link.send(LEAVE);
  link.send(point('a'));
  link.send(point('a'));
  link.send(press('a'));
  stop();
  link.send(ESCAPE);
  assertEquals(names, ['inspecting', 'pinned']);
  assertEquals(link.state, IDLE);
});
