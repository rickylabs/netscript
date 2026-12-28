import { assert, assertEquals } from 'jsr:@std/assert@1';
import { join } from 'jsr:@std/path@1';
import {
  auditReadmeFile,
  collectReadmeWarnings,
  discoverDefaultTargets,
  OPENER_MAX_WORDS,
  README_WARN_WORDS,
  validateReadmeRelativeLinks,
  validateReadmeStandard,
} from './check-readme-standard.ts';

function validPublishableReadme(overrides: Partial<Record<string, string>> = {}): string {
  return [
    overrides.h1 ?? '# @netscript/demo',
    '',
    overrides.tagline ?? 'Typed runtime helpers for NetScript workspaces.',
    '',
    overrides.install ?? '## Install\n\n```sh\ndeno add jsr:@netscript/demo\n```',
    '',
    overrides.quick ??
      "## Quick example\n\n```ts\nimport { createDemo } from '@netscript/demo';\ncreateDemo();\n```",
    '',
    overrides.permissions ??
      '## Permissions\n\nNo runtime permissions required.',
    '',
    overrides.docs ??
      '## Docs\n\n- [Reference](https://rickylabs.github.io/netscript/reference/demo/)',
    '',
    overrides.extra ?? '',
  ].join('\n');
}

const demo = (overrides: Partial<Record<string, string>> = {}) =>
  validateReadmeStandard(validPublishableReadme(overrides), { expectedName: '@netscript/demo' });

Deno.test('F-25: valid publishable README conforms with zero violations and zero warnings', () => {
  const readme = validPublishableReadme();
  assertEquals(demo(), []);
  assertEquals(collectReadmeWarnings(readme), []);
});

Deno.test('F-25 M1: missing tagline between H1 and first H2 fires tagline-missing (and unedited template fails)', async () => {
  assert(demo({ tagline: '' }).some((v) => v.rule === 'tagline-missing'));

  const template = await Deno.readTextFile('docs/site/_includes/readme-template.md');
  const rules = validateReadmeStandard(template).map((v) => v.rule);
  assert(rules.includes('h1-title'));
  assert(rules.includes('tagline-missing'));
  assert(rules.includes('permissions-empty'));
});

Deno.test('F-25 M2: publishable package without README.md is discovered and fails closed; empty default scan fails', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-f25-noreadme-' });
  try {
    await Deno.mkdir(join(dir, 'packages', 'noreadme'), { recursive: true });
    await Deno.writeTextFile(
      join(dir, 'packages', 'noreadme', 'deno.json'),
      JSON.stringify({ name: '@netscript/noreadme', version: '0.0.1' }),
    );
    const targets = await discoverDefaultTargets(dir);
    assertEquals(targets, ['packages/noreadme/README.md']);

    const res = await auditReadmeFile('packages/noreadme/README.md', dir);
    assertEquals(res.ok, false);
    assertEquals(res.scope, 'publishable');
    assert(res.violations.some((v) => v.rule === 'missing-file'));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }

  // Empty directory default scan must exit 1 (fail closed).
  const emptyDir = await Deno.makeTempDir({ prefix: 'netscript-f25-empty-' });
  try {
    const script = new URL('./check-readme-standard.ts', import.meta.url).pathname;
    const output = await new Deno.Command(Deno.execPath(), {
      cwd: emptyDir,
      args: ['run', '--no-lock', '--no-prompt', '--allow-read', script, '--json'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(output.code, 1);
    const report = JSON.parse(new TextDecoder().decode(output.stdout));
    assertEquals(report.ok, false);
  } finally {
    await Deno.remove(emptyDir, { recursive: true });
  }
});

Deno.test('F-25 M3: HTML comments cannot satisfy sections/links, and inline `<!--` cannot suppress later checks', () => {
  assert(
    demo({ permissions: '<!--\n## Permissions\n\nNo permissions.\n-->' })
      .some((v) => v.rule === 'permissions-section'),
  );

  const allCommented = validateReadmeStandard(
    '# @netscript/demo\n\nTagline.\n\n<!--\n## Install\n\ndeno add jsr:@netscript/demo\n\n## Quick example\n\n```ts\n1\n```\n\n## Permissions\n\nNone.\n\n## Docs\n\n[Ref](https://example.test)\n-->\n',
    { expectedName: '@netscript/demo' },
  ).map((v) => v.rule);
  assert(allCommented.includes('install-section'));
  assert(allCommented.includes('quick-section'));
  assert(allCommented.includes('permissions-section'));
  assert(allCommented.includes('docs-section'));

  assert(
    demo({ docs: '## Docs\n\n<!-- [Ref](https://example.test) -->' })
      .some((v) => v.rule === 'docs-link'),
  );
  assert(
    demo({ docs: '## Docs\n\n```md\n[Ref](https://example.test)\n```' })
      .some((v) => v.rule === 'docs-link'),
  );

  const suppressedRules = demo({
    extra: 'Use `<!--` markers.\n\nLeaked #1234.\n\n| A | B |\n| --- | --- |\n| unclosed',
  }).map((v) => v.rule);
  assert(suppressedRules.includes('issue-ref-leak'));
  assert(suppressedRules.includes('malformed-table'));

  assert(
    demo({ extra: '<!--\n```ts\n-->\n\nLeaked #4321 after comment.\n' })
      .some((v) => v.rule === 'issue-ref-leak'),
  );
});

Deno.test('F-25: H1 title requires exact expected package name without prefix collision', () => {
  assert(demo({ h1: '# @netscript/demo-extra' }).some((v) => v.rule === 'h1-title'));
  assert(demo({ h1: 'Not a heading' }).some((v) => v.rule === 'h1-title'));
});

Deno.test('F-25: tagline bytes (>250B) and opener length (>60 words) are rejected', () => {
  const overBytes = validateReadmeStandard(
    validPublishableReadme({ tagline: '—'.repeat(90) }),
    { expectedName: '@netscript/demo' },
  );
  assert(overBytes.some((v) => v.rule === 'tagline-bytes'));

  const overWords = validateReadmeStandard(
    validPublishableReadme({
      tagline: Array.from({ length: OPENER_MAX_WORDS + 1 }, () => 'a').join(' '),
    }),
    { expectedName: '@netscript/demo' },
  );
  assert(overWords.some((v) => v.rule === 'opener-length'));
});

Deno.test('F-25: Install allows multi-package deno add and @<version>, rejects prefix mismatch and numeric pins', () => {
  const multiPkgOk = validateReadmeStandard(
    validPublishableReadme({
      install: '## Install\n\n```sh\ndeno add jsr:@netscript/contracts jsr:@netscript/demo\n```',
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(multiPkgOk, []);

  const prefixMismatch = validateReadmeStandard(
    validPublishableReadme({
      install: '## Install\n\n```sh\ndeno add jsr:@netscript/demo-extra\n```',
    }),
    { expectedName: '@netscript/demo' },
  );
  assert(prefixMismatch.some((v) => v.rule === 'install-command'));

  const denoPin = validateReadmeStandard(
    validPublishableReadme({
      install: '## Install\n\n```sh\ndeno add jsr:@netscript/demo@0.0.12\n```',
    }),
    { expectedName: '@netscript/demo' },
  );
  assert(denoPin.some((v) => v.rule === 'install-hardcoded-version'));

  const npxPin = validateReadmeStandard(
    validPublishableReadme({
      install:
        '## Install\n\n```sh\ndeno add jsr:@netscript/demo\nnpx jsr add @netscript/demo@0.0.12\n```',
    }),
    { expectedName: '@netscript/demo' },
  );
  assert(npxPin.some((v) => v.rule === 'install-hardcoded-version'));

  const placeholderOk = validateReadmeStandard(
    validPublishableReadme({
      install: '## Install\n\n```sh\ndeno add jsr:@netscript/demo@<version>\n```',
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(placeholderOk, []);
});

Deno.test('F-25: Quick example requires non-empty closed fence; unclosed fences fail universally', () => {
  const emptyFence = validateReadmeStandard(
    validPublishableReadme({ quick: '## Quick example\n\n```ts\n   \n```' }),
    { expectedName: '@netscript/demo' },
  );
  assert(emptyFence.some((v) => v.rule === 'quick-code-block'));

  const unclosedInternal = validateReadmeStandard('# Internal\n\n```sh\necho hi\n', {
    publishable: false,
  });
  assert(unclosedInternal.some((v) => v.rule === 'unclosed-fence'));

  // A `## Permissions` line nested inside a fenced code block must not satisfy F-9.
  const fencedHeading = validateReadmeStandard(
    validPublishableReadme({
      quick: '## Quick example\n\n```md\n## Permissions\n\nFake section\n```',
      permissions: '',
    }),
    { expectedName: '@netscript/demo' },
  );
  assert(fencedHeading.some((v) => v.rule === 'permissions-section'));
});

Deno.test('F-25: missing, comment-only, subheading-only, or TODO Permissions section fails F-9', () => {
  for (
    const bad of [
      '',
      '## Permissions\n\n<!-- todo -->\n',
      '## Permissions\n\n### Runtime\n',
      '## Permissions\n\nTODO\n',
    ]
  ) {
    const violations = validateReadmeStandard(validPublishableReadme({ permissions: bad }), {
      expectedName: '@netscript/demo',
    });
    assert(
      violations.some((v) => v.rule === 'permissions-section' || v.rule === 'permissions-empty'),
      `expected permissions violation for ${JSON.stringify(bad)}`,
    );
  }

  const altHeading = validateReadmeStandard(
    validPublishableReadme({ permissions: '## Required permissions\n\nRequires `--allow-env`.' }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(altHeading, []);
});

Deno.test('F-25: raw docs/site/ checks boundaries and avoids duplicate reporting on reference links', () => {
  const badLink = validateReadmeStandard(
    validPublishableReadme({
      docs: '## Docs\n\n- [Guide](../../docs/site/guides/demo.md)',
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(badLink.filter((v) => v.rule === 'raw-docs-site-link').length, 1);

  const refDef = validateReadmeStandard(
    validPublishableReadme({
      docs: '## Docs\n\n- [Guide][g]\n\n[g]: docs/site/guides/demo.md',
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(refDef.filter((v) => v.rule === 'raw-docs-site-link').length, 1);

  const safeUrl = validateReadmeStandard(
    validPublishableReadme({
      docs: '## Docs\n\n- [Guide](https://example.test/mydocs/site/guide)',
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(safeUrl, []);
});

Deno.test('F-25: issue leak detection matches F-21 + owner/repo#N while avoiding false positives', () => {
  for (
    const leaky of [
      'Fixed in #7.',
      'See RFC #2602 for details.',
      'Tracked at rickylabs/netscript#1234.',
      'Escaped backticks \\` #1234 \\` stay prose.',
    ]
  ) {
    const v = validateReadmeStandard(validPublishableReadme({ extra: leaky }), {
      expectedName: '@netscript/demo',
    });
    assert(v.some((f) => f.rule === 'issue-ref-leak'), `expected issue-ref-leak for: ${leaky}`);
  }

  const safe = validateReadmeStandard(
    validPublishableReadme({
      extra: [
        'Follows UAX #31, RFC 8291, hex color `#123456`, and wrapped inline code `foo',
        '#9999 bar`.',
        'Link with parens [wiki](https://en.wikipedia.org/wiki/Foo_(bar)#1234 "Title #42").',
        'HTML anchor <a href="#1234">jump</a>.',
        '<!-- multi-line comment mentioning',
        '     #4321 safely ignored -->',
        '- List item:',
        '',
        '    ```ts',
        '    // #5678 inside list-indented code fence',
        '    ```',
        '',
        '    cat foo.json | jq .',
      ].join('\n'),
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(safe, []);
});

Deno.test('F-25: GFM table checks catch outer-pipe, missing-leading-pipe, borderless, and blockquote tables', () => {
  for (
    const badTable of [
      '| Env var | Purpose |\n| --- | --- |\n| `FOO` | Missing trailing pipe',
      '| A | B |\n| --- | --- |\n1 | 2 |',
      '| A | B |\n--- | --- | ---\n| 1 | 2 |',
      'A | B\n--- | ---\n1 | 2 | 3',
      '> | A | B |\n> | --- | --- |\n> | 1 |',
      '| A | B |\n| --- | --- |\n| `string | number` | unescaped union |',
    ]
  ) {
    const v = validateReadmeStandard(validPublishableReadme({ extra: badTable }), {
      expectedName: '@netscript/demo',
    });
    assert(
      v.some((f) => f.rule === 'malformed-table'),
      `expected malformed-table for:\n${badTable}`,
    );
  }

  const validTables = validateReadmeStandard(
    validPublishableReadme({
      extra: [
        '| Type | Meaning |',
        '| :--- | :---: |',
        '| `string \\| number` | Escaped pipe inside cell |',
        '',
        '> | Col1 | Col2 |',
        '> | --- | --- |',
        '> | ok | ok |',
      ].join('\n'),
    }),
    { expectedName: '@netscript/demo' },
  );
  assertEquals(validTables, []);
});

Deno.test('F-25: relative links ignore footnotes, reject escaping/malformed paths without throwing', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-f25-links-' });
  try {
    await Deno.writeTextFile(join(dir, 'present.md'), '# Present\n');
    const readmePath = join(dir, 'README.md');
    await Deno.writeTextFile(readmePath, '# Demo\n');
    const text = [
      'Valid [file](./present.md#heading) and [url](https://example.test/x).',
      'Footnote ref[^1].',
      '',
      '[^1]: Footnote text is not a link definition.',
      '',
      'Broken [inline](./missing.md#sec), [ref][r], [notdir](./README.md/foo), [nul](./%00), and [escape](../../../../etc/hosts).',
      '',
      '[r]: ./also-missing.md',
    ].join('\n');
    const violations = await validateReadmeRelativeLinks(text, readmePath, dir);
    assertEquals(violations.length, 5);
    assert(violations.every((v) => v.rule === 'broken-relative-link'));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('F-25: malformed JSONC or invalid manifest name reports structured violations without throwing', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-f25-manifest-' });
  try {
    // Valid JSONC with comments works cleanly.
    const jsoncPkg = join(dir, 'packages', 'with-comments');
    await Deno.mkdir(jsoncPkg, { recursive: true });
    await Deno.writeTextFile(
      join(jsoncPkg, 'deno.json'),
      '// comment allowed by Deno\n{ "name": "@netscript/with-comments" }\n',
    );
    await Deno.writeTextFile(
      join(jsoncPkg, 'README.md'),
      validPublishableReadme({
        h1: '# @netscript/with-comments',
        install: '## Install\n\n```sh\ndeno add jsr:@netscript/with-comments\n```',
      }),
    );
    const jsoncRes = await auditReadmeFile('packages/with-comments/README.md', dir);
    assertEquals(jsoncRes.ok, true);

    // Malformed deno.json yields manifest-invalid instead of crashing.
    const badJsonPkg = join(dir, 'packages', 'bad-json');
    await Deno.mkdir(badJsonPkg, { recursive: true });
    await Deno.writeTextFile(join(badJsonPkg, 'deno.json'), '{ invalid');
    await Deno.writeTextFile(join(badJsonPkg, 'README.md'), validPublishableReadme());
    const badJsonRes = await auditReadmeFile('packages/bad-json/README.md', dir);
    assertEquals(badJsonRes.ok, false);
    assert(badJsonRes.violations.some((v) => v.rule === 'manifest-invalid'));

    // Wrong package name scope yields manifest-name-invalid instead of weakening expectedName.
    const typoPkg = join(dir, 'packages', 'typo');
    await Deno.mkdir(typoPkg, { recursive: true });
    await Deno.writeTextFile(
      join(typoPkg, 'deno.json'),
      JSON.stringify({ name: 'netscript/typo' }),
    );
    await Deno.writeTextFile(join(typoPkg, 'README.md'), validPublishableReadme());
    const typoRes = await auditReadmeFile('packages/typo/README.md', dir);
    assertEquals(typoRes.ok, false);
    assert(typoRes.violations.some((v) => v.rule === 'manifest-name-invalid'));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('F-25: sibling deno.json publish:false skips JSR rules but keeps table, issue, and link checks', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-f25-internal-' });
  try {
    const pkgDir = join(dir, 'packages', 'internal-bench');
    await Deno.mkdir(pkgDir, { recursive: true });
    await Deno.writeTextFile(
      join(pkgDir, 'deno.json'),
      JSON.stringify({ name: '@netscript/internal-bench', publish: false }),
    );
    const readmePath = join(pkgDir, 'README.md');

    await Deno.writeTextFile(readmePath, '# Internal Bench\n\nLocal benchmark harness.\n');
    const okResult = await auditReadmeFile('packages/internal-bench/README.md', dir);
    assertEquals(okResult.scope, 'internal');
    assertEquals(okResult.ok, true);
    assertEquals(okResult.violations, []);

    await Deno.writeTextFile(
      readmePath,
      '# Internal Bench\n\nSee #9999 and [broken](./nope.md).\n\n| A | B |\n| --- | --- |\n| unclosed\n',
    );
    const failResult = await auditReadmeFile('packages/internal-bench/README.md', dir);
    assertEquals(failResult.ok, false);
    const rules = failResult.violations.map((v) => v.rule);
    assert(rules.includes('issue-ref-leak'));
    assert(rules.includes('broken-relative-link'));
    assert(rules.includes('malformed-table'));
    assertEquals(rules.includes('permissions-section'), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('F-25: advisory length warning (>2500 words) does not fail conformance', () => {
  const longReadme = validPublishableReadme({
    extra: Array.from({ length: README_WARN_WORDS + 50 }, () => 'word').join(' '),
  });
  assertEquals(validateReadmeStandard(longReadme, { expectedName: '@netscript/demo' }), []);
  const warnings = collectReadmeWarnings(longReadme);
  assertEquals(warnings.length, 1);
  assertEquals(warnings[0].rule, 'readme-length');
});

Deno.test('F-25 CLI: accepts standalone "--" separator and validates live workspace READMEs', async () => {
  const script = new URL('./check-readme-standard.ts', import.meta.url).pathname;
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['run', '--frozen', '--no-prompt', '--allow-read', script, '--pretty', '--', '--json'],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(output.stdout);
  const stderr = new TextDecoder().decode(output.stderr);
  assertEquals(output.code, 0, `expected exit 0, stderr: ${stderr}`);
  const report = JSON.parse(stdout);
  assertEquals(report.gate, 'F-25');
  assertEquals(report.ok, true);
  assertEquals(report.nonConformant, 0);
  assert(report.publishable >= 53, `expected >= 53 publishable READMEs, got ${report.publishable}`);
  assert(report.internal >= 10, `expected >= 10 internal READMEs, got ${report.internal}`);
});
