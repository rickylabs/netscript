import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { join } from 'node:path';
import { inventory } from './compare.ts';
import { NEXT, PREVIEW, provenance } from './files.ts';
import { crawl, logical, normalizeAgent } from './links.ts';
import { requireDiagnostic } from './negative.ts';
import { parseLiveArgs, verifyIdentity } from './verify-live.ts';

Deno.test('permitted additions cannot pay for missing files, including generated pages', () => {
  assertEquals(
    inventory(['a.png', 'design-system/components/button/index.html', 'guide/index.md'], [
      'explore/index.html',
      'other/index.md',
      'benchmarks/index.html',
    ]),
    [
      'Missing /a.png',
      'Missing /design-system/components/button/',
      'Missing /guide/index.md',
      'Unexpected addition /other/index.md',
    ],
  );
});

Deno.test('redirect chains preserve fragments and fail on cycles, missing targets or parent escapes', () => {
  const errors: string[] = [];
  const page = { ids: [], switches: [], links: [] };
  crawl(
    {
      '/': {
        ...page,
        links: [
          'one/#gone',
          'loop/',
          'one/#id',
          'nope/',
          'https://rickylabs.github.io/netscript/next/',
        ],
      },
      '/one/': { ...page, redirect: '../two/' },
      '/two/': { ...page, ids: ['id'] },
      '/loop/': { ...page, redirect: '#again' },
    },
    [],
    PREVIEW,
    errors,
  );
  assertEquals(errors.map((e) => e.split(' / ')[1]?.split(' ')[0]), [
    'broken',
    'redirect',
    'broken',
    'mount',
  ]);
  assertThrows(() => logical('https://other.example' + PREVIEW, PREVIEW, '/'));
});

Deno.test('normalize agent URLs only at the verified mount and retain code and destinations', () => {
  const start = 'https://rickylabs.github.io';
  const sample = '    ' + NEXT + '  \n[link](' + start + PREVIEW + 'guide/#code)';
  assertEquals(
    normalizeAgent(sample, PREVIEW, 'twin'),
    '    ' + NEXT + '  \n[link](' + start + '/guide/#code)',
  );
  assertThrows(
    () => normalizeAgent(start + NEXT + 'guide/', PREVIEW, 'twin'),
    Error,
    'mount escape',
  );
});

Deno.test('an unrelated failure and an undetected mutation both invalidate a control', () => {
  assertThrows(() => requireDiagnostic(undefined, 'Missing /component/'));
  assertThrows(() => requireDiagnostic('unrelated', 'Missing /component/'));
});

Deno.test('provenance is sorted and detects changed bytes or stale commits', async () => {
  const dir = await Deno.makeTempDir();
  try {
    const generate = () => provenance(dir, 'a'.repeat(40), 'next', PREVIEW);
    await Deno.writeTextFile(join(dir, 'index.html'), 'a');
    await Deno.writeTextFile(join(dir, 'a.css'), 'b');
    const expected = await generate();
    assertEquals(Object.keys(expected.files), ['a.css', 'index.html']);
    assertEquals(expected.routes, ['/']);
    verifyIdentity(expected, await generate());
    assertThrows(
      () => verifyIdentity(expected, { ...expected, commit: 'b'.repeat(40) }),
      Error,
      'Stale preview',
    );
    await Deno.writeTextFile(join(dir, 'a.css'), 'c');
    const changed = await generate();
    assertThrows(() => verifyIdentity(expected, changed), Error, 'inventory differs');
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
  await assertRejects(() => provenance(dir, 'a'.repeat(40), 'next', PREVIEW), Deno.errors.NotFound);
});

Deno.test('live verification argument parser defaults strict and validates retry flags', () => {
  assertEquals(parseLiveArgs([]), {
    url: 'https://rickylabs.github.io/netscript/next/preview/',
    report: '.llm/tmp/docs-parity/parity-report.json',
    attempts: 1,
    delayMs: 15_000,
  });
  assertEquals(
    parseLiveArgs([
      '--',
      '--attempts',
      '10',
      '--delay-ms',
      '0',
      'http://127.0.0.1/netscript/next/preview/',
    ]),
    {
      url: 'http://127.0.0.1/netscript/next/preview/',
      report: '.llm/tmp/docs-parity/parity-report.json',
      attempts: 10,
      delayMs: 0,
    },
  );
  assertThrows(() => parseLiveArgs(['--attempts', '0']));
  assertThrows(() => parseLiveArgs(['--delay-ms', '-1']));
});
