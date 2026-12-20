import { assert, assertEquals } from '@std/assert';
import { dirname, fromFileUrl, join, resolve } from 'jsr:@std/path@^1';
import { checkR1Code, extractCodeBlocksFromAst, parseCompilerDiagnostics } from './r1-code.ts';
import { checkR2Links } from './r2-links.ts';
import { checkR3Wording } from './r3-wording.ts';
import { checkR4Size, countBuiltArticleWords, countProseWords } from './r4-size.ts';
import { checkR6Versions } from './r6-versions.ts';
import { gradePage } from './mod.ts';

const REPO_ROOT = resolve(fromFileUrl(new URL('../../../..', import.meta.url)));

const TOKENS = {
  version: '0.1.0-alpha.4',
  'version.stable': '0.0.11',
  'version.deno': '2.9.8',
  'version.aspire': '17.0.0',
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

Deno.test('R1 Code compiles a page of the site as its build does', async () => {
  const checked: string[] = [];
  const options = {
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
    repoRoot: REPO_ROOT,
    compile: () => Promise.reject(new Error('A page of the site is not compiled block by block.')),
  };
  const pass = await checkR1Code({
    ...options,
    checkPage: (file) => {
      checked.push(file);
      return Promise.resolve([]);
    },
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));
  assertEquals(checked, [options.file]);

  const finding = { file: options.file, line: 20, message: 'TS2322: wrong type.' };
  const fail = await checkR1Code({ ...options, checkPage: () => Promise.resolve([finding]) });
  assertEquals(fail.status, 'FAIL');
  assertEquals(fail.findings, [finding]);
});

Deno.test('R1 Code compiles top-level, blockquoted, and list-nested TS blocks and reports real error lines', async () => {
  const pass = await checkR1Code({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
    repoRoot: REPO_ROOT,
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));

  // Blockquote containing a broken TS fence must be extracted and fail on the real failing line.
  const quotedBad = VALID_GUIDE +
    '\n> Example in a quote:\n>\n> ```ts\n> const value: number = "bad";\n> ```\n';
  const blocks = extractCodeBlocksFromAst(quotedBad, 'docs/content/guides/jobs/run.md');
  assertEquals(blocks.length, 2);

  const fail = await checkR1Code({
    file: 'docs/content/guides/jobs/run.md',
    source: quotedBad,
    repoRoot: REPO_ROOT,
  });
  assertEquals(fail.status, 'FAIL', JSON.stringify(fail));
  assert(fail.findings.length >= 1);
  // Real error line is inside the quoted block (not opening fence line 19), and cites TS2322.
  assert(fail.findings[0]!.line >= 30, `expected quoted code line, got ${fail.findings[0]!.line}`);
  assert(fail.findings[0]!.message.includes('TS2322'), fail.findings[0]!.message);

  // List-nested TS fence is also extracted.
  const listDoc = VALID_GUIDE + '\n1. Step one\n\n    ```ts\n    const ok = 1;\n    ```\n';
  assertEquals(extractCodeBlocksFromAst(listDoc, 'docs/content/guides/jobs/run.md').length, 2);

  // parseCompilerDiagnostics skips preamble and Deno warnings to locate the real TS error.
  const parsed = parseCompilerDiagnostics(
    [
      'source fences: docs/content/guides/jobs/run.md:19',
      'Warning Some package warning',
      'Check file:///tmp/mod.ts',
      "TS2322 [ERROR]: Type 'string' is not assignable to type 'number'.",
      'const count: number = "oops";',
      '      ~~~~~',
      '    at docs/content/guides/jobs/run.md:20:7',
    ].join('\n'),
    'docs/content/guides/jobs/run.md',
    19,
  );
  assertEquals(parsed.length, 1);
  assertEquals(parsed[0]!.line, 20);
  assert(parsed[0]!.message.includes('TS2322'));
  assert(!parsed[0]!.message.includes('Some package warning'));
});

Deno.test('R2 Links uses shared build parser for single-quoted titles, Setext headings, and fallback anchors', async () => {
  await withTempSite({
    'docs/content/_data/planned-pages.json': JSON.stringify({
      theme: '/theme-fallback/',
    }),
    'docs/site/theme-fallback.md': '# Theme\n\n## Known heading\n\nText.\n',
    'docs/content/guides/jobs/run.md': VALID_GUIDE,
  }, async (root) => {
    // Setext heading must resolve #hello via shared headingId.
    const withSetext = VALID_GUIDE +
      '\nHello\n=====\n\nSee [go](?path=test#hello), [relative](./run.md?x=y#hello), [fallback](/theme/?view=map#known-heading) and [Reference](/reference/?q=api).\n';
    const pass = await checkR2Links({
      file: 'docs/content/guides/jobs/run.md',
      source: withSetext,
      contentDir: 'docs/content',
      repoRoot: root,
    });
    assertEquals(pass.status, 'PASS', JSON.stringify(pass));

    // Single-quoted title link to missing page, missing same-file anchor, and missing fallback anchor must fail.
    const broken = VALID_GUIDE +
      "\nSee [x](/missing/ 'go'), [Bad](./run.md?view=system#no-heading), and [Fallback](/theme/?path=demo#missing-fallback).\n";
    const fail = await checkR2Links({
      file: 'docs/content/guides/jobs/run.md',
      source: broken,
      contentDir: 'docs/content',
      repoRoot: root,
    });
    assertEquals(fail.status, 'FAIL', JSON.stringify(fail));
    assertEquals(fail.findings.length, 3);
    assert(fail.findings.some((f) => f.message.includes('/missing/')));
    assert(fail.findings.some((f) => f.message.includes('#no-heading')));
    assert(fail.findings.some((f) => f.message.includes('#missing-fallback')));
  });
});

Deno.test('R2 Links checks anchors against renderedAnchors in coverage.json for .vto and old-docs-only pages', async () => {
  await withTempSite({
    'docs/content/_data/planned-pages.json': JSON.stringify({
      'start/create-a-project': '/quickstart/',
      'guides/all-how-to': '/how-to/',
    }),
    'docs/content/_data/coverage.json': JSON.stringify([
      {
        source: 'quickstart.vto',
        group: 0,
        to: 'page',
        target: '/start/create-a-project/',
        renderedAnchors: ['1-install-the-cli', 'troubleshooting'],
      },
      {
        source: 'how-to/index.md#-areadatatitle-areadataurl-',
        group: 4,
        renderedAnchors: ['web-layer', 'services-sdk'],
      },
    ]),
    'docs/site/quickstart.vto': '<h2>1. Install the CLI</h2>\n<h2>Troubleshooting</h2>\n',
    'docs/content/guides/a.md':
      'See [ok](/start/create-a-project/#troubleshooting) and [ok2](/guides/all-how-to/#web-layer).\n',
  }, async (root) => {
    const pass = await checkR2Links({
      file: 'docs/content/guides/a.md',
      source:
        'See [ok](/start/create-a-project/#troubleshooting) and [ok2](/guides/all-how-to/#web-layer).\n',
      contentDir: 'docs/content',
      repoRoot: root,
    });
    assertEquals(pass.status, 'PASS', JSON.stringify(pass));

    const bad = await checkR2Links({
      file: 'docs/content/guides/a.md',
      source:
        'See [broken](/start/create-a-project/#does-not-exist) and [broken2](/guides/all-how-to/#missing-area).\n',
      contentDir: 'docs/content',
      repoRoot: root,
    });
    assertEquals(bad.status, 'FAIL', JSON.stringify(bad));
    assert(bad.findings.some((f) => f.message.includes('#does-not-exist')));
    assert(bad.findings.some((f) => f.message.includes('#missing-area')));
  });
});

Deno.test('R3 Wording checks rendered front matter fields (task, when) and preserves since as data', () => {
  const pass = checkR3Wording({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));

  const withFrontMatterIssue = VALID_GUIDE.replace(
    'task: Run work in a background worker',
    'task: Fix #3113 in background workers',
  );
  const failFm = checkR3Wording({
    file: 'docs/content/guides/jobs/run.md',
    source: withFrontMatterIssue,
  });
  assertEquals(failFm.status, 'FAIL', JSON.stringify(failFm));
  assert(failFm.findings.some((f) => f.message.includes('#3113')));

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

Deno.test('R4 Size uses shared front matter reader, excludes pipe-free GFM tables, and counts pipe-prefixed prose', async () => {
  const pass = await checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE,
    tokens: TOKENS,
  });
  assertEquals(pass.status, 'PASS', JSON.stringify(pass));

  // A reference page has no steps, so a list of the files that they change is an error.
  const refFm = await checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: VALID_GUIDE.replace('type: guide', 'type: reference'),
    tokens: TOKENS,
  });
  assertEquals(refFm.status, 'FAIL');

  // Generated reference pages have their own path with 1200-word limit.
  const genRef = await checkR4Size({
    file: 'docs/content/reference/cli.md',
    source: '# CLI reference\n\n' + 'word '.repeat(900) + '\n',
    tokens: TOKENS,
    generatedReference: true,
  });
  assertEquals(genRef.status, 'PASS', JSON.stringify(genRef));

  // Valid two-column GFM table WITHOUT leading pipes must be excluded from word count.
  const tableRows = Array.from({ length: 120 }, (_, i) => `item${i} | one two three four five`)
    .join('\n');
  const pipeFreeTableDoc = `---
type: overview
title: Overview
status: shipped
task: Explain the table
when: Choosing options
---

Name | Description
--- | ---
${tableRows}
`;
  assertEquals(countProseWords(pipeFreeTableDoc), 0);
  const tableRes = await checkR4Size({
    file: 'docs/content/guides/overview.md',
    source: pipeFreeTableDoc,
    tokens: TOKENS,
  });
  assertEquals(tableRes.status, 'PASS', JSON.stringify(tableRes));

  // Paragraph starting with a single pipe and 501 words must be counted and fail overview ceiling (500).
  const pipeProseDoc = `---
type: overview
title: Overview
status: shipped
task: Explain the rule
when: Writing prose
---

| ${'word '.repeat(501)}
`;
  assertEquals(countProseWords(pipeProseDoc), 501);
  const pipeProseRes = await checkR4Size({
    file: 'docs/content/guides/overview.md',
    source: pipeProseDoc,
    tokens: TOKENS,
  });
  assertEquals(pipeProseRes.status, 'FAIL', JSON.stringify(pipeProseRes));

  // A command page has the limit of a reference page.
  const command = await checkR4Size({
    file: 'docs/content/reference/cli/run.md',
    source: VALID_GUIDE.replace('type: guide', 'type: command')
      .replace(/touches:[\s\S]*?commands:/, 'commands:'),
    tokens: TOKENS,
  });
  assertEquals(command.status, 'PASS', JSON.stringify(command));
  assert(command.summary.includes('/1200 words'), command.summary);

  // Built article HTML excludes pre/code/table/svg and type cards when counting words.
  const html =
    '<html><body><nav>Ignored nav words</nav><article><p>One two three.</p><pre><code>skip code words</code></pre><table><tr><td>skip table</td></tr></table><svg><text>skip</text></svg><template><pre>skip</pre><p>Skip the type card.</p></template></article></body></html>';
  assertEquals(countBuiltArticleWords(html), 3);
  assertEquals(
    countBuiltArticleWords(
      '<figure data-scope="plot"><figcaption>Peak memory</figcaption><ol><li>Rails 425</li></ol></figure>' +
        '<figure>Ordinary figure</figure><p>Following prose</p>',
    ),
    6,
  );

  // Guide limit is 600 words; 650 words -> WARN; 800 words -> FAIL.
  const warnBody = VALID_GUIDE + '\n' + 'word '.repeat(630) + '\n';
  const warn = await checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: warnBody,
    tokens: TOKENS,
  });
  assertEquals(warn.status, 'WARN', JSON.stringify(warn));

  const failBody = VALID_GUIDE + '\n' + 'word '.repeat(780) + '\n';
  const fail = await checkR4Size({
    file: 'docs/content/guides/jobs/run.md',
    source: failBody,
    tokens: TOKENS,
  });
  assertEquals(fail.status, 'FAIL', JSON.stringify(fail));
});

Deno.test('R6 Versions requires built HTML, checks meta/tokens, and matches each product to its own version', async () => {
  await withTempSite({
    'dist/guides/jobs/run/index.html':
      `<!doctype html><html><head><meta name="netscript-version" content="0.1.0-alpha.4"></head><body>
      <article><p>Install jsr:@netscript/cli@0.1.0-alpha.4 on Deno 2.9.8 with Aspire 17.0.0.</p>
      <span data-version-source="receipt">Measured on 0.0.9</span></article>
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

    // Missing build directory reports SOURCE ONLY.
    const missingBuild = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'does-not-exist'),
      explicitBuiltDir: true,
    });
    assertEquals(missingBuild.status, 'SOURCE ONLY');

    // Outdated netscript-version meta tag must FAIL.
    await Deno.writeTextFile(
      join(root, 'dist/guides/jobs/run/index.html'),
      '<!doctype html><html><head><meta name="netscript-version" content="0.0.2"></head><body><p>Ok</p></body></html>',
    );
    const badMeta = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'dist'),
    });
    assertEquals(badMeta.status, 'FAIL');
    assert(badMeta.findings[0]!.message.includes('0.0.2'));

    // Unresolved {{version}} token in built HTML must FAIL.
    await Deno.writeTextFile(
      join(root, 'dist/guides/jobs/run/index.html'),
      '<!doctype html><html><head><meta name="netscript-version" content="0.1.0-alpha.4"></head><body><p>Use {{version}}</p></body></html>',
    );
    const unresolved = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'dist'),
    });
    assertEquals(unresolved.status, 'FAIL');
    assert(unresolved.findings[0]!.message.includes('{{version}}'));

    // Cross-product version leak: NetScript 2.9.8 (only Deno's version!) must FAIL.
    await Deno.writeTextFile(
      join(root, 'dist/guides/jobs/run/index.html'),
      '<!doctype html><html><head><meta name="netscript-version" content="0.1.0-alpha.4"></head><body><p>Run NetScript 2.9.8.</p></body></html>',
    );
    const crossProduct = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      builtDir: join(root, 'dist'),
    });
    assertEquals(crossProduct.status, 'FAIL');
    assert(crossProduct.findings[0]!.message.includes('2.9.8'));

    // .NET version after whitespace (not preceded by a word character) must be caught by R6.
    await Deno.writeTextFile(
      join(root, 'dist/guides/jobs/run/index.html'),
      '<!doctype html><html><head><meta name="netscript-version" content="0.1.0-alpha.4"></head><body><p>Install .NET 9.0 or .NET SDK 8.0.</p></body></html>',
    );
    const badDotnet = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      dotnetVersion: '10.0',
      builtDir: join(root, 'dist'),
    });
    assertEquals(badDotnet.status, 'FAIL', JSON.stringify(badDotnet));
    assert(badDotnet.findings.some((f) => f.message.includes('9.0')));
    assert(badDotnet.findings.some((f) => f.message.includes('8.0')));

    await Deno.writeTextFile(
      join(root, 'dist/guides/jobs/run/index.html'),
      '<!doctype html><html><head><meta name="netscript-version" content="0.1.0-alpha.4"></head><body><p>Install .NET 10.0 and .NET SDK 10.0.</p></body></html>',
    );
    const okDotnet = await checkR6Versions({
      file: 'docs/content/guides/jobs/run.md',
      source: VALID_GUIDE,
      contentDir: 'docs/content',
      repoRoot: root,
      tokens: TOKENS,
      dotnetVersion: '10.0',
      builtDir: join(root, 'dist'),
    });
    assertEquals(okDotnet.status, 'PASS', JSON.stringify(okDotnet));
  });
});

Deno.test('gradePage fails without built output unless --source-only is passed', async () => {
  const noBuild = await gradePage('docs/content/guides/ui/change-the-theme.md', {
    repoRoot: REPO_ROOT,
    builtDir: join(REPO_ROOT, '.llm/tmp/nonexistent-built-dir-test'),
    tokens: TOKENS,
  });
  assertEquals(noBuild.rules.map((r) => r.rule), ['R1', 'R2', 'R3', 'R4', 'R6']);
  assertEquals(noBuild.rules[4]!.status, 'SOURCE ONLY');
  assertEquals(noBuild.ok, false);

  const sourceOnly = await gradePage('docs/content/guides/ui/change-the-theme.md', {
    repoRoot: REPO_ROOT,
    sourceOnly: true,
    tokens: TOKENS,
  });
  assertEquals(sourceOnly.rules[4]!.status, 'SOURCE ONLY');
  assertEquals(sourceOnly.ok, true);
});
