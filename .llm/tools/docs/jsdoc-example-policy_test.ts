import { assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import type { JsdocExampleOwner } from './jsdoc-example-contract.ts';
import { formatTypeErrorsMarkdown } from './check-jsdoc-examples.ts';
import {
  analyzeJsdocExamples,
  chunkDocPaths,
  classifyJsdocExampleTag,
  JSDOC_EXAMPLE_RATCHET,
} from './jsdoc-example-policy.ts';

const moduleOwner: JsdocExampleOwner = {
  memberName: '@netscript/cron',
  memberRoot: 'packages/cron',
  sourcePath: 'packages/cron/ports/types.ts',
  kind: 'module',
};

Deno.test('a bare JSDoc example fence is malformed rather than silently unchecked', () => {
  const result = classifyJsdocExampleTag('```\ncron expression\n```', moduleOwner, 1);
  assertEquals(result.blocks.length, 0);
  assertEquals(result.findings[0]?.disposition, 'malformed');
  assertStringIncludes(result.findings[0]?.reason ?? '', 'no language');
});

Deno.test('explicitly labelled non-TypeScript fences remain attributable', () => {
  const result = classifyJsdocExampleTag('```text\ncron expression\n```', moduleOwner, 1);
  assertEquals(result.blocks.length, 0);
  assertEquals(result.findings[0]?.disposition, 'nonTypeScript');
  assertEquals(result.findings[0]?.reason, 'text');
});

Deno.test('reasoned TypeScript exemption is source local', () => {
  const result = classifyJsdocExampleTag(
    '```ts no-check:illustrates generated application wiring\nconst app = generatedApp;\n```',
    moduleOwner,
    2,
  );
  assertEquals(result.blocks.length, 1);
  assertEquals(result.blocks[0]?.exemptionReason, 'illustrates generated application wiring');
  assertEquals(result.findings[0]?.disposition, 'exempt');
});

Deno.test('type errors have no deferred ceiling: every failure is enforced', () => {
  assertEquals(Object.hasOwn(JSDOC_EXAMPLE_RATCHET, 'maximumDeferredTypeError'), false);
});

Deno.test('unbound names have no deferred ceiling: the class is enforced, not ratcheted', () => {
  assertEquals(Object.hasOwn(JSDOC_EXAMPLE_RATCHET, 'maximumDeferredUnboundName'), false);
  assertEquals(formatTypeErrorsMarkdown([]).includes('Unbound-name'), false);
});

Deno.test('type-error artifact preserves owner, ordinals, and classifier TS codes', () => {
  const rendered = formatTypeErrorsMarkdown([{
    failureClass: 'typeError',
    owner: moduleOwner,
    exampleOrdinal: 2,
    fenceOrdinal: 3,
    tsCodes: [2322, 2345],
  }]);
  assertStringIncludes(rendered, '## Published-API type-error class — 1 examples');
  assertStringIncludes(
    rendered,
    '- packages/cron/ports/types.ts · module @netscript/cron · example 2 · fence 3 · TS2322, TS2345',
  );
});

Deno.test('chunkDocPaths enforces both file-count and character-length bounds', () => {
  assertEquals(chunkDocPaths(['a.ts', 'b.ts', 'c.ts'], 2, 100), [['a.ts', 'b.ts'], ['c.ts']]);
  assertEquals(chunkDocPaths(['aaaa.ts', 'bbbb.ts', 'cccc.ts'], 10, 12), [
    ['aaaa.ts'],
    ['bbbb.ts'],
    ['cccc.ts'],
  ]);
});

Deno.test('analyzeJsdocExamples preserves re-exported symbol examples alongside batched module docs', async () => {
  const root = await Deno.makeTempDir({ prefix: 'jsdoc-policy-hybrid-' });
  try {
    await Deno.mkdir(join(root, 'packages/demo/src'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ workspace: ['./packages/demo'] }),
    );
    await Deno.writeTextFile(
      join(root, 'packages/demo/deno.json'),
      JSON.stringify({ name: '@netscript/demo', version: '0.0.1', exports: './mod.ts' }),
    );
    await Deno.writeTextFile(
      join(root, 'packages/demo/mod.ts'),
      "export { greet } from './src/greet.ts';\n",
    );
    await Deno.writeTextFile(
      join(root, 'packages/demo/src/greet.ts'),
      [
        '/**',
        ' * Module-level example.',
        ' * @module',
        ' * @example',
        ' * ```ts',
        ' * export const modEx = 1;',
        ' * ```',
        ' */',
        '/**',
        ' * Greets a caller.',
        ' * @example',
        ' * ```ts',
        ' * export const symEx = 2;',
        ' * ```',
        ' */',
        'export function greet(): string { return "hi"; }',
      ].join('\n'),
    );
    await Deno.writeTextFile(
      join(root, 'packages/demo/src/plain.ts'),
      'export const plain = 42;\n',
    );
    const result = await analyzeJsdocExamples(root);
    assertEquals(result.census.files, 3);
    assertEquals(result.census.examples, 2);
    assertEquals(result.census.checked, 2);
    assertEquals(
      result.blocks.map((block) => `${block.owner.kind}:${block.owner.symbol ?? ''}`).sort(),
      ['module:', 'symbol:greet'],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
