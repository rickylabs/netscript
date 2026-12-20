import { assert, assertEquals, assertMatch } from '@std/assert';
import { join } from '@std/path';
import { writeJson } from '../page-source.ts';
import { commandDigest, extractSteps } from '../run-page.ts';
import { gradeMain, gradePage, resolveGradeTokens } from './mod.ts';
import { checkR7Run } from './r7-run.ts';
import { checkR8Names } from './r8-names.ts';
import { checkR9Sections } from './r9-sections.ts';
import { checkR10Example } from './r10-example.ts';
import type { PageOptions, PageType } from './types.ts';

const file = 'docs/content/demo.md';
const header = (type: PageType, fields = '') =>
  `---
type: ${type}
title: Jobs
task: Run a job
when: Sending mail
status: shipped
${type === 'guide' || type === 'tutorial' ? 'touches: [{path: job.ts, ownership: yours}]' : ''}
${fields}
---
`;
const guide = header('guide') + `<!-- role: lede -->
Send mail.
<!-- role: step -->
## Add the job
<!-- role: code -->
~~~bash
echo ready
~~~
<!-- role: section -->
## Check the result
<!-- role: recovery -->
Retry the job.
<!-- role: section -->
## Limits
One job.
`;
const page = (source: string, content = ''): PageOptions => ({
  file,
  source,
  content,
  key: 'demo',
});
async function fixture(test: (content: string) => Promise<void>) {
  const root = await Deno.makeTempDir();
  try {
    const content = join(root, 'docs/content');
    await Deno.mkdir(content, { recursive: true });
    await test(content);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test('R7 requires the current receipt and reports the failing command or quoted line', () =>
  fixture(async (content) => {
    const input = page('~~~sh\necho ok\n~~~\n<!-- role: result -->\n~~~text\nok\n~~~', content);
    const path = join(content, '_data/runs/demo.json');
    assertEquals((await checkR7Run(input)).findings[0]?.line, 2);
    const steps = extractSteps(input.source);
    const receipt = {
      schemaVersion: 1,
      page: 'demo',
      ok: true,
      version: '1.0.0',
      date: '2026-05-04',
      digest: await commandDigest(steps),
      steps: steps.map((s) => ({ ...s, ok: true, stdout: 'ok', stderr: '', exitCode: 0 })),
    };
    await writeJson(path, receipt);
    assertEquals((await checkR7Run(input)).status, 'PASS');
    for (const [from, to, line] of [['echo', 'printf', 2], ['\nok', '\nchanged', 6]] as const) {
      assertEquals(
        (await checkR7Run(page(input.source.replace(from, to), content))).findings[0]?.line,
        line,
      );
    }
    receipt.steps[0]!.exitCode = 4;
    await writeJson(path, receipt);
    assertEquals((await checkR7Run(input)).findings[0]?.line, 2);
  }));

const symbol = '@netscript/sdk/client#createServiceClient';
const names = header(
  'overview',
  `commands: [netscript init]
symbols: ['${symbol}']`,
) + `~~~ts
import {
  createServiceClient as client
} from '@netscript/sdk/client';
~~~
~~~bash
netscript init app \\
  --yes
~~~
`;
Deno.test('R8 resolves aliases, subpaths and real flags and detects absent or changed locks', () =>
  fixture(async (content) => {
    const input = page(names, content);
    const lock = join(content, '_data/locks/demo.json');
    assertMatch((await checkR8Names(input)).findings[0]!.message, /Missing lock/);
    assertEquals((await checkR8Names({ ...input, writeLock: true })).findings, []);
    const data = JSON.parse(await Deno.readTextFile(lock));
    assertMatch(data.symbols[symbol], /^[\da-f]{64}$/);
    assertEquals((await checkR8Names(input)).status, 'PASS');
    for (const symbols of [{}, { [symbol]: 'stale' }]) {
      await writeJson(lock, { schemaVersion: 1, symbols });
      const finding = (await checkR8Names(input)).findings[0]!;
      assertMatch(finding.message, /Missing symbol|Stale signature/);
      assertEquals(finding.line, names.split('\n').findIndex((l) => l.startsWith('symbols:')) + 1);
    }

    // Empty symbols list does not create a lock file on --write-lock.
    const noSym = header('overview', 'commands: [netscript contract inspect members]') +
      '~~~bash\ndeno run -A jsr:@netscript/cli@{{version}} init my-app --yes\n~~~\n';
    const noSymRes = await checkR8Names({
      ...page(noSym, content),
      key: 'nosym',
      writeLock: true,
    });
    assertEquals(noSymRes.findings.map((f) => f.message), ['Add "netscript init" to commands.']);
    assertEquals(
      await Deno.stat(join(content, '_data/locks/nosym.json')).catch(() => null),
      null,
    );

    // Valid deno run jsr:@netscript/cli invocation passes when declared and rejects bad options.
    const cliDoc =
      header('overview', 'commands: [netscript init, netscript contract inspect members]') +
      '~~~bash\ndeno run -A jsr:@netscript/cli@{{version}} init my-app --yes\n~~~\n';
    assertEquals(
      (await checkR8Names({ ...page(cliDoc, content), key: 'clidoc', writeLock: true })).findings,
      [],
    );
    assertEquals(
      await Deno.stat(join(content, '_data/locks/clidoc.json')).catch(() => null),
      null,
    );
    const badCliFlag = await checkR8Names(
      page(cliDoc.replace('--yes', '--bogus-flag'), content),
    );
    assertMatch(
      badCliFlag.findings[0]?.message ?? '',
      /Unknown option "--bogus-flag" for netscript init/,
    );
  }));

Deno.test('R8 rejects unknown names, missing declarations and options on the wrong command', () =>
  fixture(async (content) => {
    for (
      const [from, to, problem] of [
        ['#createServiceClient', '#fake', /Unknown export/],
        ['createServiceClient as', 'invented as', /Unknown export/],
        [`'${symbol}'`, '', /to symbols/],
        ['[netscript init]', '[]', /to commands/],
        ['netscript init app', 'netscript plugin imaginary', /Unknown public command/],
        ['[netscript init]', '[netscript absent]', /Unknown public command/],
        ['--yes', '--absent=1', /Unknown option/],
      ] as const
    ) {
      const result = await checkR8Names(page(names.replace(from, to), content));
      const found = result.findings.find((f) => problem.test(f.message));
      assert(found, JSON.stringify(result));
      if (from === '--yes') {
        assertEquals(
          found.line,
          names.split('\n').findIndex((l) => l.includes('--yes')) + 1,
        );
      }
    }
  }));

Deno.test('R9 requires the guide sequence, excludes metadata and enforces each pacing boundary', () => {
  const check = (source: string) => checkR9Sections(page(source)).findings;
  assertEquals(check(guide), []);
  assertMatch(check(guide.replace('## Limits', '## More'))[0]!.message, /limits/);
  assertMatch(
    check(
      guide.replace('## Check the result', '## Limits\n## Check').replace('## Limits\nOne', 'One'),
    )[0]!.message,
    /Move/,
  );
  for (
    const [from, limit, pattern] of [['Send mail.', 60, /Opening/], [
      '<!-- role: code -->',
      148,
      /First code/,
    ], ['<!-- role: recovery -->', 60, /Recovery follows/]] as const
  ) {
    const insert = (n: number) =>
      guide.replace(
        from,
        '<!-- role: body -->\n' + 'word '.repeat(n) + '\n' + (from === 'Send mail.' ? '' : from),
      );
    assertEquals(check(insert(limit)), []);
    assert(check(insert(limit + 1)).some((f) => pattern.test(f.message)), from);
  }
  assertEquals(
    check(
      guide.replace(
        '<!-- role: step -->',
        '<!-- role: meta -->\n' + 'word '.repeat(180) + '\n<!-- role: step -->',
      ),
    ),
    [],
  );

  // Consecutive recovery blocks after one check do not accumulate prose distance against each other.
  const manyRecoveries = guide.replace(
    '<!-- role: recovery -->\nRetry the job.',
    Array.from(
      { length: 4 },
      (_, i) => `<!-- role: recovery -->\n${'word '.repeat(25)} case${i}.`,
    ).join('\n'),
  );
  assertEquals(check(manyRecoveries), []);
});

Deno.test('R9 recognizes role and heading conventions across page types', () => {
  const shell = '~~~bash\necho ok\n~~~\n';
  const code = '~~~ts\nconst n=1;\n~~~\n';
  for (
    const [type, body] of [
      ['tutorial', guide.slice(header('guide').length).replace('## Limits', '## Files created')],
      ['start', shell + '<!-- role: result -->\n~~~text\nok\n~~~\n## Errors'],
      ['concept', 'Answer.\n<!-- role: figure -->\nDrawing\n## Consequences'],
      ['decision', '## Reasons to choose something else\n## Method'],
      ['utility', '1. Do this\n2. Do that'],
      ['overview', 'Definition.\n## When to use it\n' + code + '## Guides'],
      [
        'home',
        shell + '## A feature in four files\n' + code +
        '## Included in NetScript\n## Before you choose NetScript\n## Start here',
      ],
      ['reference', '## Signature\n' + code + '## Parameters\n## Errors\n## Related guides'],
      ['command', '## Usage\n' + shell + '## Options\n## Errors\n## Related guides'],
    ] as const
  ) assertEquals(checkR9Sections(page(header(type) + body)).findings, [], type);
  const input = {
    ...page(header('start') + '<!-- role: tree -->\nFiles'),
    key: 'start/project-structure',
  };
  assertEquals(checkR9Sections(input).status, 'PASS');
  assertEquals(
    checkR9Sections({ ...input, source: input.source + '\n<!-- role: figure -->' }).status,
    'FAIL',
  );

  // Home requires the "feature in ..." heading with a TS block inside it (not a TS block anywhere).
  const homeMissingHeading = header('home') + shell + code +
    '## Included in NetScript\n## Before you choose NetScript\n## Start here';
  assertMatch(
    checkR9Sections(page(homeMissingHeading)).findings[0]?.message ?? '',
    /Missing "feature in code"/,
  );
  const homeHeadingWithoutTs = header('home') + shell +
    '## A feature in four files\nNo code here.\n' +
    '## Included in NetScript\n## Before you choose NetScript\n## Start here';
  assertMatch(
    checkR9Sections(page(homeHeadingWithoutTs)).findings[0]?.message ?? '',
    /Missing "feature in code"/,
  );
});

Deno.test('R10 matches full and excerpt lines, rejects traversal, fabricated lines and missing files', () =>
  fixture(async (content) => {
    await Deno.mkdir(join(content, '_example'));
    await Deno.writeTextFile(join(content, '_example/job.ts'), '  a();\r\n b();\n c();\n');
    const check = (body: string) => checkR10Example(page(body, content));
    const block = '<!-- file: job.ts (excerpt) | focus: line 1 -->\n~~~typescript\na();\nb();\n~~~';
    for (
      const valid of [
        block,
        block.replace(' (excerpt)', '').replace('b();', 'b();\nc();'),
        '~~~tsx no-check: fragment\ninvalid\n~~~',
        '<!-- file: Signature -->\n~~~ts\nx\n~~~',
      ]
    ) assertEquals((await check(valid)).findings, []);
    for (const path of ['missing.ts', '../job.ts']) {
      assertEquals((await check(block.replace('job.ts', path))).status, 'FAIL');
    }
    assertEquals((await check(block.slice(block.indexOf('~~~')))).findings[0]?.line, 1);
    for (const line of ['c();', 'ba();']) {
      assertEquals((await check(block.replace('b();', line))).findings[0]?.line, 4);
    }
    // Empty or whitespace-only TypeScript blocks must fail R10.
    const emptyBlock = await check('<!-- file: job.ts -->\n~~~ts\n   \n~~~');
    assertEquals(emptyBlock.status, 'FAIL');
    assertMatch(emptyBlock.findings[0]?.message ?? '', /Empty TypeScript block/);
  }));

Deno.test('gradePage defaults to Group 0, discovers plans and honors overrides and --write-lock', () =>
  fixture(async (content) => {
    const repoRoot = join(content, '../..');
    const { tokens } = await resolveGradeTokens(Deno.cwd());
    const options = { repoRoot, tokens, sourceOnly: true };
    await Deno.writeTextFile(join(repoRoot, file), guide);
    assert((await gradePage(file, options)).ok);
    const pages = ['demo', 'other', 'third', 'fourth'].map((key) => ({
      key,
      title: key,
      type: 'guide',
    }));
    await writeJson(join(content, '_groups/g01.json'), {
      schemaVersion: 1,
      group: 1,
      title: 'Jobs',
      firstPage: 'demo',
      waitsFor: [],
      pages,
      exampleFiles: [],
      walk: 'jobs',
    });
    for (const extra of [{}, { group: 1 }, { group: 0, allRules: true }]) {
      const result = await gradePage(file, { ...options, ...extra });
      assert(!result.ok);
      assertEquals(result.rules.slice(5).map((r) => r.rule), ['R7', 'R8', 'R9', 'R10']);
    }
    assert((await gradePage(file, { ...options, group: 0 })).ok);
    await Deno.mkdir(join(content, 'other'));
    for (const path of ['other/index.md', 'third.md', 'fourth.md']) {
      await Deno.writeTextFile(join(content, path), guide);
    }
    const steps = extractSteps(guide);
    const args = ['--group', '1', '--source-only'];
    for (const { key } of pages) {
      // Failure on the last page must fail the entire group.
      if (key === 'fourth') assertEquals(await gradeMain(args, options), 1);
      await writeJson(join(content, '_data/runs', key + '.json'), {
        schemaVersion: 1,
        page: key,
        ok: true,
        version: tokens.version,
        date: '2026-05-04',
        digest: await commandDigest(steps),
        steps: steps.map((s) => ({ ...s, ok: true, stdout: 'ready', stderr: '', exitCode: 0 })),
      });
    }
    assertEquals(await gradeMain(args, options), 0);
    await Deno.writeTextFile(join(repoRoot, file), header('overview', `symbols: ['${symbol}']`));
    assertEquals(
      await gradeMain([file, '--group', '0', '--write-lock', '--source-only'], options),
      0,
    );
    assertMatch(
      JSON.parse(await Deno.readTextFile(join(content, '_data/locks/demo.json')))
        .symbols[symbol],
      /^[a-f0-9]{64}$/,
    );
  }));
