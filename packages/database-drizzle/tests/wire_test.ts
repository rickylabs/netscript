import { assertEquals, assertFalse, assertThrows } from '@std/assert';
import { wireCodec, type WireField, type WireFields } from '../src/dto/mod.ts';

Deno.test('encode UTC dates, timestamps and decimal strings without losing precision', () => {
  const codec = wireCodec({
    day: { kind: 'date' },
    time: { kind: 'timestamp' },
    balance: { kind: 'decimal', precision: 24, scale: 4 },
    metadata: {
      kind: 'object',
      fields: {
        date: { kind: 'date' },
        tags: { kind: 'array', items: { kind: 'integer' }, optional: true },
      },
    },
  });
  const input = {
    day: '2024-02-29',
    time: '2026-12-20T21:14:33.210Z',
    balance: '-90071992547409931234.1000',
    metadata: { date: '2024-02-29' },
  };
  const row = codec.parse(input);
  assertEquals(row, { ...input, day: new Date(input.day), time: new Date(input.time) });
  assertEquals(codec.encode(row), input);
  for (
    const invalid of [
      { day: '2023-02-29' },
      { day: '2024-02-29T00:00:00.000Z' },
      { time: '2026-12-20' },
      { time: '2026-12-20T21:14:33.210999Z' },
      { time: '2026-12-20T21:14:33.210+02:00' },
      { metadata: { date: new Date() } },
      { metadata: { date: input.day, tags: [false] } },
      { metadata: null },
    ]
  ) {
    assertFalse(codec.safeParse({ ...input, ...invalid }).success);
  }
  assertThrows(() => codec.encode({ ...row, day: row.time }));
  assertThrows(() => codec.encode({ ...row, time: new Date(NaN) }));
});

Deno.test('precision is bounded on both sides of the decimal point', () => {
  const fixed = wireCodec({ n: { kind: 'decimal', precision: 5, scale: 2 } });
  for (const n of ['0', '-0.01', '999.99', '100', '-9.0']) assertEquals(fixed.parse({ n }), { n });
  for (const n of [0, NaN, ' 1', '9\n', '1.234', '1000', '1e2', '00', '+1', '-.5', '5.', null]) {
    assertFalse(fixed.safeParse({ n }).success);
  }
  const fraction = wireCodec({ n: { kind: 'decimal', precision: 2, scale: 2 } });
  assertEquals(fraction.parse({ n: '0.99' }), { n: '0.99' });
  assertFalse(fraction.safeParse({ n: '1.0' }).success);
  assertFalse(
    wireCodec({ n: { kind: 'decimal', precision: 2, scale: 0 } }).safeParse({ n: '1.0' }).success,
  );
});

Deno.test('explicit JSONB structure, valid metadata and bounded recursion are mandatory', () => {
  for (
    const field of [
      { kind: 'jsonb' },
      { kind: 'object' },
      { kind: 'object', fields: {} },
      { kind: 'array' },
      { kind: 'enum', values: [] },
      { kind: 'enum', values: ['a', 'a'] },
      { kind: 'enum', values: [4] },
      { kind: 'string', min: 3, max: 1 },
      { kind: 'string', min: 0, max: 1.5 },
      { kind: 'string', min: 0, max: -1 },
      { kind: 'decimal', precision: 1, scale: 2 },
      { kind: 'integer', nullable: 'true' },
      { kind: 'array', items: { kind: 'boolean', optional: true } },
      { kind: 'date', code: 'ignored' },
    ]
  ) {
    assertThrows(() => wireCodec({ v: field as WireField }));
  }
  const cycle: Record<string, WireField> = {};
  cycle.self = { kind: 'object', fields: cycle };
  assertThrows(() => wireCodec(cycle), TypeError, 'structural');
  const invalid: WireFields = Object.defineProperty({}, 'name', {
    get() {
      throw new Error('read getter');
    },
  });
  assertThrows(() => wireCodec(invalid), TypeError, 'property');
});
