import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from 'jsr:@std/path@^1';
import { checkR1Code } from './r1-code.ts';
import { checkR2Links } from './r2-links.ts';
import { checkR3Wording } from './r3-wording.ts';
import { checkR4Size, countProseWords } from './r4-size.ts';
import { checkR6Versions } from './r6-versions.ts';
import { gradePage } from './mod.ts';

const REPO_ROOT = resolve(fromFileUrl(new URL('../../../..', import.meta.url)));

const TOKENS = {
  version: '0.1.0-alpha.4',
  'version.stable': '0.0.11',
  'version.deno': '2.9.8',
  'version.aspire': '13.2.0',
};

const VALID_GUIDE = `---
type: guide
title: Run a job
status: shipped
task: Run work in a background worker
when: Work takes longer than an HTTP request
since: 0.0.11
touches:
  - { path: workers/jobs/send.ts, ownership: yours }
commands:
  - netscript generate plugins
---

# Run a job

Use \`jsr:@netscript/cli@{{version}}\` with Deno {{version.deno}}.

## Write the handler

\`\`\`ts
const count: number = 1;
console.log(count);
\`\`\`

## Check the result

See [Write the handler](#write-the-handler) and [Theme builder](/create/).
`;

async function withTempSite(
  files: Record<string, string>,
  fn: (root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-grade-test-' });
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = join(root, rel);
      await Deno.mkdir(dirname(abs), { recursive: true });
      await Deno.writeTextFile(abs, content);
    }
    await fn(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test('R1 Code passes on valid TypeScript and fails on a TypeScript type error', async () => {
  const pass = await checkR1Code({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
    repoRoot: REPO_ROOT,
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));

  const badSource = VALID_GUIDE.replace(
    'const count: number = 1;',
    'const count: number = "oops";',
  );
  const fail = await checkR1Code({
    file: 'docs/content/guides/jobs/run.md',
    source: badSource,
    repoRoot: REPO_ROOT,
  });
  assertEquals(fail.status, 'FAIL', JSON.stringify(fail));
  assert(fail.findings.length >= 1);
  assert(fail.findings[0].line >= 20);
});

Deno.test('R2 Links passes on resolved keys and anchors and fails on missing pages or anchors', async () => {
  await withTempSite({
    'docs/content/_data/planned-pages.json': JSON.stringify({ create: '/create/' }),
    'docs/content/guides/jobs/run.md': VALID_GUIDE,
  }, async (root) => {
    const pass = await checkR2Links({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
    });
    assertEquals(pass.status, 'PASS', JSON.stringify(pass));

    const broken = VALID_GUIDE + '\nSee [Missing](/guides/missing/) and [Bad](#no-heading).\n';
    const fail = await checkR2Links({
      file: 'docs/content/guides/jobs/run.md',
      source: broken,
      contentDir: 'docs/content',
      repoRoot: root,
    });
    assertEquals(fail.status, 'FAIL');
    assertEquals(fail.findings.length, 2);
    assert(fail.findings[0].message.includes('/guides/missing/'));
    assert(fail.findings[1].message.includes('#no-heading'));
  });
});

Deno.test('R3 Wording passes on clean prose and fails on copy violations, issues, and RFC numbers', () => {
  const pass = checkR3Wording({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));

  const withIssueAndRfc = VALID_GUIDE +
    '\nTracked in #3067 and defined by RFC 0026. Simply run the robust worker.\n';
  const fail = checkR3Wording({
    file: 'docs/content/guides/jobs/run.md',
    source: withIssueAndRfc,
  });
  assertEquals(fail.status, 'FAIL');
  const text = fail.findings.map((f) => f.message).join('\n');
  assert(text.includes('issue-or-rfc'));
  assert(text.includes('#3067'));
  assert(text.includes('RFC 0026'));
  assert(text.includes('minimiser'));
  assert(text.includes('praise'));
});

Deno.test('R4 Size validates front matter, warns between 100% and 125%, and fails over 125%', () => {
  const pass = checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
    tokens: TOKENS,
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));

  const badFm = checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE.replace('type: guide', 'type: unknown'),
    tokens: TOKENS,
  });
  assertEquals(badFm.status, 'FAIL');
  assert(badFm.findings[0].message.includes('"unknown"'));

  // Guide limit is 600 words; 650 words is between 100% and 125% -> WARN.
  const warnBody = VALID_GUIDE + '\n' + 'word '.repeat(630) + '\n';
  assert(countProseWords(warnBody) > 600 && countProseWords(warnBody) <= 750);
  const warn = checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: warnBody,
    tokens: TOKENS,
  });
  assertEquals(warn.status, 'WARN', JSON.stringify(warn));

  // 800 words exceeds 125% ceiling (750) -> FAIL.
  const failBody = VALID_GUIDE + '\n' + 'word '.repeat(780) + '\n';
  const fail = checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: failBody,
    tokens: TOKENS,
  });
  assertEquals(fail.status, 'FAIL', JSON.stringify(fail));
});

Deno.test('R6 Versions accepts resolved tokens, since, and receipt elements, and rejects stray versions', async () => {
  await withTempSite({
    'dist/guides/jobs/run/index.html':
      `<!doctype html><html><head><meta name="netscript-version" content="0.1.0-alpha.4"></head><body>
      <p>Install jsr:@netscript/cli@0.1.0-alpha.4 on Deno 2.9.8.</p>
      <span data-version-source="receipt">Measured on 0.0.9</span>
    </body></html>`,
  }, async (root) => {
    const pass = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'dist'),
    });
    assertEquals(pass.status, 'PASS', JSON.stringify(pass));

    const badMd = VALID_GUIDE + '\nInstall `jsr:@netscript/cli@0.0.9`.\n';
    const failMd = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: badMd,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'dist'),
    });
    assertEquals(failMd.status, 'FAIL');
    assert(failMd.findings[0].message.includes('0.0.9'));

    await Deno.writeTextFile(
      join(root, 'dist/guides/jobs/run/index.html'),
      '<!doctype html><html><body><p>Run NetScript 0.0.8.</p></body></html>',
    );
    const failHtml = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'dist'),
    });
    assertEquals(failHtml.status, 'FAIL');
    assert(failHtml.findings[0].message.includes('0.0.8'));
  });
});

Deno.test('gradePage executes R1, R2, R3, R4, and R6 in order', async () => {
  const report = await gradePage('docs/content/guides/ui/change-the-theme.md', {
    repoRoot: REPO_ROOT,
    tokens: TOKENS,
  });
  assertEquals(report.rules.map((r) => r.rule), ['R1', 'R2', 'R3', 'R4', 'R6']);
});
