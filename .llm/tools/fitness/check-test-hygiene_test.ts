import { assertEquals, assertStringIncludes } from '@std/assert';
import { checkTestHygiene, extractComments, stripCodeComments } from './check-test-hygiene.ts';

async function writeFixture(root: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const full = `${root}/${rel}`;
    const slash = full.lastIndexOf('/');
    if (slash > 0) await Deno.mkdir(full.slice(0, slash), { recursive: true });
    await Deno.writeTextFile(full, content);
  }
}

Deno.test('F-22: live repository passes blocking test hygiene checks', async () => {
  const report = await checkTestHygiene({ root: Deno.cwd() });
  assertEquals(
    report.ok,
    true,
    `F-22 failed on live repo:\n${
      JSON.stringify(report.findings.filter((f) => f.severity === 'error'), null, 2)
    }`,
  );
  assertEquals(report.counts.runTestsDiscovered, 0);
  assertEquals(report.counts.runCodeRefs, 0);
  assertEquals(report.counts.expiredSunsets, 0);
  assertEquals(report.counts.malformedSunsets, 0);
});

Deno.test('F-22 negative control: Babel AST handles regex quotes, JSX apostrophes, bare/join .llm/runs refs, and malformed/expired @sunset tags', async () => {
  const root = await Deno.makeTempDir();
  try {
    await writeFixture(root, {
      'deno.json': JSON.stringify({ version: '0.0.12' }),
      // Regex containing unescaped quote followed by a legal provenance comment: must NOT false-positive.
      'packages/demo/src/regex-comment.ts':
        'export const quoteRe = /["]/g;\n// Provenance: .llm/runs/old-slice/notes.md\n',
      // JSX text containing apostrophe followed by a legal provenance comment: must NOT false-positive.
      'packages/demo/src/jsx-comment.tsx':
        "export function Card() { return <p>don't break</p>; }\n// Provenance: .llm/runs/old-slice/notes.md\n",
      // Direct import of .llm/runs/
      'packages/demo/src/bad-import.ts':
        "import { helper } from '../../../.llm/runs/rfc-0019-w0/fixture.ts';\nexport const x = helper;\n",
      // Bare '.llm/runs' without trailing slash
      'packages/demo/src/bad-bare.ts': "export const dir = '.llm/runs';\n",
      // Multi-arg join('.llm', 'runs')
      'packages/demo/src/bad-join.ts':
        "import { join } from '@std/path';\nexport const p = join(Deno.cwd(), '.llm', 'runs', 'x');\n",
      // Expired @sunset AFTER a regex with a quote and JSX apostrophe: MUST still be detected.
      'packages/demo/tests/expired_regex_test.tsx':
        'const re = /["]/;\nconst el = <p>don\'t hide</p>;\nvoid re; void el;\n// @sunset 0.0.12 — remove after 0.0.12\n// @sunset #999\nDeno.test("old", () => {});\n',
      // Malformed @sunset tags must fail closed.
      'packages/demo/tests/malformed_sunset_test.ts':
        '// @sunset 0.1\n// @sunset: 0.0.9\nDeno.test("malformed", () => {});\n',
      'packages/demo/tests/future_test.ts':
        '// @sunset 0.0.13 — remove after 0.0.13\nDeno.test("future", () => {});\n',
      '.github/scripts/ci-test-shards.json': JSON.stringify({
        schemaVersion: 1,
        source: 'fixture',
        shardCount: 1,
        files: [{ path: 'packages/demo/tests/future_test.ts', durationMs: 10, tests: 1, shard: 1 }],
      }),
    });

    const prMode = await checkTestHygiene({ root, strictDrift: false, maxDriftPct: 15 });
    assertEquals(prMode.ok, false);
    assertEquals(prMode.counts.runCodeRefs, 3);
    assertEquals(prMode.counts.expiredSunsets, 1);
    assertEquals(prMode.counts.malformedSunsets, 2);
    assertEquals(
      prMode.findings.some((f) => f.path === 'packages/demo/src/regex-comment.ts'),
      false,
    );
    assertEquals(
      prMode.findings.some((f) => f.path === 'packages/demo/src/jsx-comment.tsx'),
      false,
    );
    for (const bad of ['bad-import.ts', 'bad-bare.ts', 'bad-join.ts']) {
      assertEquals(
        prMode.findings.some((f) =>
          f.rule === 'F-22:no-run-code-refs' && f.path === `packages/demo/src/${bad}`
        ),
        true,
        `expected AP-34 error for ${bad}`,
      );
    }
    assertEquals(
      prMode.findings.some((f) =>
        f.rule === 'F-22:expired-sunset' && f.path === 'packages/demo/tests/expired_regex_test.tsx'
      ),
      true,
    );
    assertEquals(
      prMode.findings.filter((f) =>
        f.rule === 'F-22:malformed-sunset' &&
        f.path === 'packages/demo/tests/malformed_sunset_test.ts'
      ).length,
      2,
    );
    assertEquals(prMode.findings.find((f) => f.rule === 'F-22:shard-drift')?.severity, 'warning');
    assertEquals(prMode.sunsetTags.some((t) => t.kind === 'issue' && t.target === '#999'), true);

    const strictMode = await checkTestHygiene({ root, strictDrift: true, maxDriftPct: 15 });
    assertEquals(strictMode.findings.find((f) => f.rule === 'F-22:shard-drift')?.severity, 'error');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('F-22 regression: real regex/JSX repo files parse accurately without lexer desync', async () => {
  const highlightSrc = await Deno.readTextFile('apps/docs/content/code/highlight.ts');
  const stripped = stripCodeComments(
    highlightSrc + '\n// Provenance: .llm/runs/historical/notes.md\n',
    'apps/docs/content/code/highlight.ts',
  );
  assertEquals(stripped.includes('.llm/runs/historical'), false);

  const articleTestSrc = await Deno.readTextFile('apps/docs/tests/article_code_test.ts');
  const comments = extractComments(
    articleTestSrc + '\n// @sunset 0.0.1\n',
    'apps/docs/tests/article_code_test.ts',
  );
  assertStringIncludes(comments, '@sunset 0.0.1');
});

Deno.test('F-22: warns on >maxTestLoc and preserves string literals when stripping comments', async () => {
  const stripped = stripCodeComments(
    `// .llm/runs/in-comment\nconst p = '.llm/runs/in-string'; /* .llm/runs/in-block */`,
  );
  assertStringIncludes(stripped, '.llm/runs/in-string');
  assertEquals(stripped.includes('in-comment'), false);
  assertEquals(stripped.includes('in-block'), false);

  const comments = extractComments(
    `const s = "// @sunset 0.0.1";\n// @sunset 0.0.99\n/* @sunset #42 */\n`,
  );
  assertEquals(comments.includes('0.0.1'), false);
  assertStringIncludes(comments, '@sunset 0.0.99');
  assertStringIncludes(comments, '@sunset #42');

  const root = await Deno.makeTempDir();
  try {
    await writeFixture(root, {
      'deno.json': JSON.stringify({ version: '0.0.12' }),
      'packages/demo/tests/big_test.ts': Array.from({ length: 12 }, (_, i) => `// line ${i}`).join(
        '\n',
      ) + '\nDeno.test("big", () => {});\n',
    });
    const report = await checkTestHygiene({ root, maxTestLoc: 10 });
    assertEquals(report.ok, true);
    assertEquals(report.counts.oversizedTests, 1);
    assertEquals(
      report.findings.some((f) =>
        f.rule === 'F-22:test-size' && f.severity === 'warning' &&
        f.path === 'packages/demo/tests/big_test.ts'
      ),
      true,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
