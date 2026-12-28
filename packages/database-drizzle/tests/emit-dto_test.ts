import { assert, assertEquals, assertFalse, assertThrows } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitDto } from '../src/control-plane/emit-dto.ts';
import { wireCodec, type WireFields } from '../src/dto/mod.ts';

const tricky = 'quote " \\ ` ${1 + 2} \n </script> \u2028';
const fields = {
  name: { kind: 'string', min: 2, max: 12 },
  id: { kind: 'uuid' },
  amount: { kind: 'decimal', precision: 9, scale: 2 },
  date: { kind: 'date' },
  created: { kind: 'timestamp' },
  active: { kind: 'boolean' },
  count: { kind: 'integer' },
  metadata: {
    kind: 'object',
    fields: {
      source: { kind: 'enum', values: ['web', tricky] },
      tags: {
        kind: 'array',
        items: { kind: 'string', min: 1, max: 8, nullable: true },
        optional: true,
      },
    },
  },
} as const satisfies WireFields;

Deno.test('deterministic data quoting and safe TypeScript identifiers', () => {
  const code = emitDto('OrderSchema', fields);
  assertEquals(code, emitDto('OrderSchema', Object.fromEntries(Object.entries(fields).reverse())));
  assertFalse(code.includes('</script>'));
  assertEquals(code.match(/^import .*$/gm), ["import { z } from 'zod';"]);
  for (
    const name of ['default', 'z', '_', 'class', 'schema;fail()', 'a.b', '1', 'Schema', 'schema\n']
  ) {
    assertThrows(() => emitDto(name, fields), TypeError);
  }
  for (
    const key of ['constructor', 'prototype', '__proto__', 'user.id', 'toString', 'a;b', 'a"b']
  ) {
    assertThrows(() => emitDto('schema', { [key]: { kind: 'integer' } }), TypeError);
  }
});

Deno.test('isolated emitted consumer agrees with server validation on the full DTO corpus', async () => {
  const input = {
    name: 'sample',
    id: '6d009cb5-33ef-4fd9-9c3d-94dc14dff3ff',
    amount: '-1234567.80',
    date: '2024-02-29',
    created: '2026-12-21T10:00:00.000Z',
    active: false,
    count: 4,
    metadata: { source: tricky, tags: ['a', null] },
  };
  const valid = [input, { ...input, metadata: { source: 'web' } }];
  const invalid = [
    { name: 'x' },
    { name: 'x'.repeat(13) },
    { id: 'bad' },
    { amount: 2 },
    { amount: '12345678.00' },
    { amount: '3.005' },
    { date: '2023-02-29' },
    { created: '2026-12-21' },
    { active: 1 },
    { count: 2.5 },
    { metadata: { source: 'x' } },
    { metadata: {} },
    { metadata: { source: 'web', tags: [3] } },
    { metadata: { source: 'web', other: true } },
    { other: true },
  ].map((patch) => ({ ...input, ...patch }));
  const corpus = [...valid, ...invalid];
  const server = wireCodec(fields);
  const expected = corpus.map((row) => {
    const parsed = server.safeParse(row);
    return parsed.success ? server.encode(parsed.data) : null;
  });
  assertEquals(expected, [...valid, ...invalid.map(() => null)]);
  const cwd = await Deno.makeTempDir();
  try {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    await Deno.writeTextFile(join(cwd, 'dto.ts'), emitDto('OrderSchema', fields));
    await Deno.writeTextFile(
      join(cwd, 'consumer.ts'),
      [
        "import { OrderSchema, type OrderSchemaValue } from './dto.ts';",
        'const values: unknown[] = ' + JSON.stringify(corpus) + ';',
        'const rows = values.map((input): OrderSchemaValue | null => {',
        '  const parsed = OrderSchema.safeParse(input);',
        '  return parsed.success ? parsed.data : null;',
        '});',
        'Deno.stdout.writeSync(new TextEncoder().encode(JSON.stringify(rows)));',
      ].join('\n'),
    );
    const run = await new Deno.Command(Deno.execPath(), {
      cwd,
      args: [
        'run',
        '--config',
        join(root, 'deno.json'),
        '--lock',
        join(root, 'deno.lock'),
        '--frozen',
        '--cached-only',
        '--check',
        '--unstable-kv',
        'consumer.ts',
      ],
    }).output();
    assert(run.success, new TextDecoder().decode(run.stderr));
    assertEquals(JSON.parse(new TextDecoder().decode(run.stdout)), expected);
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});
