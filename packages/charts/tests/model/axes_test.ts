import { assert, assertEquals } from '@std/assert';
import { changeText, DASH, numberTexts } from '../../src/model/axes/texts.ts';
import { levelOf, nameTicks, withRoom } from '../../src/model/axes/ticks.ts';
import { logTicks, valueTicks } from '../../src/model/axes/value-ticks.ts';
import { BAR, days, LINE, mark, model } from './fixtures.ts';

Deno.test('value ticks are round and close around the values', () => {
  assertEquals(valueTicks(0, 37), [0, 10, 20, 30, 40]);
  assertEquals(valueTicks(0, 0.3), [0, 0.1, 0.2, 0.3]);
  assertEquals(valueTicks(-12, 8), [-15, -10, -5, 0, 5, 10]);
  assertEquals(valueTicks(5, 5), [5, 5.5, 6]);
  for (const [low, high] of [[3, 997], [-0.004, 0.0071], [1e6, 1.4e6]]) {
    const ticks = valueTicks(low, high);
    assert(ticks[0] <= low && ticks.at(-1)! >= high && ticks.length <= 6);
  }
});

Deno.test('a logarithmic axis closes on powers of ten', () => {
  assertEquals(logTicks(3, 4200), [1, 10, 100, 1000, 10000]);
  assertEquals(logTicks(10, 10), [10, 100]);
});

Deno.test('the labels of an axis differ from each other', () => {
  const { labels, short } = numberTexts('en', {});
  assertEquals(labels([0, 0.02, 0.04]), ['0', '0.02', '0.04']);
  assertEquals(labels([0, 10000, 20000]), ['0', '10K', '20K']);
  assertEquals(short(12345), '12.3K');
});

Deno.test('a number has the language and the format of the chart', () => {
  assertEquals(numberTexts('de-CH', {}).full(12345.5), '12’345.5');
  const euro = numberTexts('en', { style: 'currency', currency: 'EUR' });
  assertEquals(euro.full('12.5'), '€12.50');
  assertEquals(numberTexts('en', { maximumFractionDigits: 1 }).full('1.256'), '1.3');
});

Deno.test('a number in a text keeps its digits, and a tiny one is not zero', () => {
  const { full } = numberTexts('en', {});
  assertEquals(full(' 1049.90 '), '1,049.90');
  assertEquals(full('1e-7'), '0.0000001');
  assertEquals(full(1e-7), '0.0000001');
  assertEquals(full('1.5e3'), '1,500');
  assertEquals(full(0), '0');
});

Deno.test('a missing value is a dash and never zero', () => {
  const { full } = numberTexts('en', {});
  for (const value of [null, undefined, NaN, Infinity, '', ' ', 'many']) {
    assertEquals(full(value), DASH);
  }
});

Deno.test('a change has a sign, and none when there is nothing to compare', () => {
  assertEquals(changeText(40, 50, 'en'), '+25%');
  assertEquals(changeText(40, 39, 'en'), '−2.5%');
  assertEquals(changeText(40, 40, 'en'), '0%');
  for (const [before, now] of [[0, 5], [null, 5], [5, null]]) {
    assertEquals(changeText(before, now, 'en'), undefined);
  }
});

Deno.test('labels give way one half at a time', () => {
  const placed = withRoom(
    Array.from(
      { length: 12 },
      (_, i) => ({ key: `${i}`, at: i, text: 'May 12', level: levelOf(i) }),
    ),
  );
  assertEquals(placed[0].room, undefined);
  assert(placed[4].room! < placed[2].room! && placed[2].room! < placed[1].room!);
});

Deno.test('long names are shortened, and at most 12 of them have a label', () => {
  const names = Array.from({ length: 30 }, (_, i) => `Department of Acme ${i}`);
  const ticks = nameTicks(names, (index) => index);
  assert(ticks.length <= 12);
  assertEquals(ticks[0].text, 'Department of…');
});

Deno.test('an axis contains its rule and the earlier values of a bar', () => {
  const rows = days('2026-05-12', [1, 2]).map((row) => ({ ...row, before: 70 }));
  assertEquals(model(rows, [LINE, mark('rule', { y: 55 })]).yTicks.at(-1)?.text, '60');
  const bar = mark('bar', { ...BAR.props, before: { y: 'before', label: 'Month before' } });
  assertEquals(model(rows, [bar]).yTicks.at(-1)?.text, '80');
});

Deno.test('an axis starts at zero unless the chart says otherwise', () => {
  const rows = days('2026-05-12', [90, 95]);
  assertEquals(model(rows).yTicks[0].text, '0');
  assertEquals(model(rows, [LINE], { zero: false }).yTicks[0].text, '90');
});

Deno.test('marks keep their coordinates when the view changes', () => {
  const rows = days('2026-05-12', [1, 2, 3, 4]);
  const all = model(rows);
  const part = model(rows, [LINE], { view: [rows[2].day, rows[3].day] });
  assertEquals(part.at, all.at);
  assertEquals(part.shown, [2, 3]);
});
