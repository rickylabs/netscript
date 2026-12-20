import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import {
  commandDigest,
  extractSteps,
  matchesOutput,
  runPage,
  type RunReceipt,
  verifyReceipt,
} from './run-page.ts';
import { isolatedShellEnv } from './example-workspace.ts';

const source = `<!-- role: code -->
<!-- file: Terminal -->
~~~bash
$ printf 'ready\\n'
~~~
<!-- role: result -->
~~~text
ready
~~~
<!-- role: code -->
<!-- run: skip daemon -->
~~~sh
deno task dev
~~~
`;

Deno.test('extractSteps pairs results, preserves command lines and records annotated skips', () => {
  const steps = extractSteps(source);
  assertEquals(steps[0], {
    line: 4,
    command: "printf 'ready\\n'",
    expected: [{ line: 8, text: 'ready' }],
    skip: undefined,
  });
  assertEquals(steps[1]?.skip, 'skip daemon');
  assertEquals(extractSteps('~~~ts\nfoo()\n~~~\n<!-- role: result -->\n~~~bash\nno\n~~~'), []);

  // Margin note between a command and its result keeps the result attached; heredoc `$ ` stays literal.
  const withNoteAndHeredoc = `<!-- role: code -->
~~~bash
$ cat <<'EOF'
$ kept-literal
EOF
~~~
<!-- role: margin-note -->
Ports vary per run.
<!-- role: result -->
~~~text
$ kept-literal
~~~
`;
  const parsed = extractSteps(withNoteAndHeredoc);
  assertEquals(parsed.length, 1);
  assertEquals(parsed[0]!.command, "cat <<'EOF'\n$ kept-literal\nEOF");
  assertEquals(parsed[0]!.expected, [{ line: 11, text: '$ kept-literal' }]);
});

Deno.test('matchesOutput handles volatile values without matching unrelated statuses or extra lines', () => {
  assert(
    matchesOutput(
      'localhost:44000 12:34:56.010 12345678-1234-1234-1234-123456789012',
      'localhost:51000 15:16:17.999 22345678-1234-1234-1234-123456789012\r\n',
    ),
  );
  assert(matchesOutput('port <port> <timestamp>', '', 'port 4040 2026-01-01T10:10:10Z'));
  assert(!matchesOutput('200', '500'));
  assert(!matchesOutput('ready', 'ready\nextra'));
});

Deno.test('verifyReceipt checks failed, forged and stale evidence at the current lines', async () => {
  const steps = extractSteps(source);
  const receipt: RunReceipt = {
    schemaVersion: 1,
    page: 'demo',
    date: '2026-01-01',
    version: '1.0.0',
    digest: await commandDigest(steps),
    ok: true,
    steps: steps.map((s) => ({
      ...s,
      stdout: s.skip ? '' : 'ready',
      stderr: '',
      ok: true,
      exitCode: s.skip ? null : 0,
    })),
  };
  const check = (data: unknown, body = source) => verifyReceipt('demo', extractSteps(body), data);
  assertEquals(await check(receipt, '\n' + source), []);
  for (
    const input of [
      null,
      undefined,
      { ...receipt, version: 'bad' },
      { ...receipt, date: '2026-02-30' },
      { ...receipt, ok: false },
      { ...receipt, schemaVersion: 2 },
      { ...receipt, digest: 'stale' },
    ]
  ) assert((await check(input)).length);
  assertEquals((await check(receipt, source.replace('printf', 'echo')))[0]?.line, 4);
  assertEquals((await check(receipt, source.replace('\nready', '\nother')))[0]?.line, 8);
  receipt.steps[0]!.stdout = 'wrong';
  assertEquals((await check(receipt))[0]?.line, 8);
  receipt.steps[0]!.exitCode = 1;
  assert((await check(receipt)).some((p) => p.line === 4));
});

Deno.test('runPage isolates the shell, preserves files between steps and removes the workspace after failure', async () => {
  const root = await Deno.makeTempDir();
  try {
    const steps = extractSteps(
      source +
        '<!-- role: code -->\n~~~sh\necho ok > value\n~~~\n~~~bash\ncat value\nfalse\necho unreachable\n~~~',
    );
    const receipt = await runPage(
      'demo',
      steps,
      2000,
      () =>
        Promise.resolve({
          root,
          shell: () => Promise.reject(new Error('unexpected shell')),
          remove: () => Deno.remove(root, { recursive: true }),
        }),
    );
    assert(!receipt.ok);
    assertEquals(receipt.steps.map((r) => r.exitCode), [0, null, 0, 1]);
    assertEquals(receipt.steps.at(-1)?.stdout, 'ok\n');
    assertEquals(isolatedShellEnv({ DATABASE_URL: 'local' }).DATABASE_URL, undefined);
    assertEquals(await Deno.stat(root).catch(() => null), null);
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test('docs:run --dry-run prints the plan without executing it or writing a receipt', async () => {
  const dir = await Deno.makeTempDir();
  try {
    const path = join(dir, 'test.md');
    await Deno.writeTextFile(path, source);
    const run = (...args: string[]) =>
      new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--cached-only',
          '--frozen',
          '--allow-read',
          '.llm/tools/docs/run-page.ts',
          ...args,
        ],
      }).output();
    const output = await run(path, '--dry-run', '--json');
    assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
    assertStringIncludes(new TextDecoder().decode(output.stdout), 'skip daemon');
    assertEquals(await run(path, '--timeout-ms', '0').then((o) => o.code), 2);
    // Running a page outside docs/content/ without --out must exit 2 instead of writing into the repo.
    assertEquals(await run(path).then((o) => o.code), 2);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('verifyReceipt expands all four RFC 0026 version tokens and reports unexecuted interrupted steps', async () => {
  const tokenPage = `~~~bash
echo "{{version}} {{version.stable}} {{version.deno}} {{version.aspire}}"
~~~
<!-- role: result -->
~~~text
{{version}} {{version.stable}} {{version.deno}} {{version.aspire}}
~~~
<!-- role: code -->
~~~bash
echo second
~~~
`;
  const steps = extractSteps(tokenPage);
  const tokens = {
    version: '0.0.12',
    'version.stable': '0.0.12',
    'version.deno': '2.9.8',
    'version.aspire': '17.0.2',
  };
  const receipt: RunReceipt = {
    schemaVersion: 1,
    page: 'tokens',
    version: '0.0.12',
    tokens,
    date: '2026-01-01',
    digest: await commandDigest(steps),
    ok: true,
    steps: [
      {
        ...steps[0]!,
        exitCode: 0,
        stdout: '0.0.12 0.0.12 2.9.8 17.0.2\n',
        stderr: '',
        ok: true,
      },
      { ...steps[1]!, exitCode: 0, stdout: 'second\n', stderr: '', ok: true },
    ],
  };
  assertEquals(await verifyReceipt('tokens', steps, receipt), []);

  // Interrupted run missing step 2 reports "Step did not run." rather than "Command changed."
  const interrupted: RunReceipt = {
    ...receipt,
    ok: false,
    steps: [receipt.steps[0]!],
  };
  const problems = await verifyReceipt('tokens', steps, interrupted);
  assertEquals(problems, [{ line: steps[1]!.line, message: 'Step did not run.' }]);
});

Deno.test('a timeout fails the step and a skipped command cannot verify quoted output', async () => {
  const root = await Deno.makeTempDir();
  const steps = extractSteps(
    '~~~sh\nsleep 10\n~~~\n<!-- run: skip interactive -->\n~~~bash\nread name\n~~~\n<!-- role: result -->\n~~~text\nOK\n~~~',
  );
  const receipt = await runPage(
    'bounded',
    steps,
    100,
    () =>
      Promise.resolve({
        root,
        shell: () => Promise.reject(new Error()),
        remove: () => Deno.remove(root, { recursive: true }),
      }),
  );
  assertEquals(receipt.ok, false);
  assertStringIncludes(receipt.steps[0]!.stderr, 'timed out');
  assertEquals(receipt.steps[1]!.ok, false);
  assertEquals((await verifyReceipt('bounded', steps, receipt)).map((f) => f.line), [2, 10]);
});

Deno.test('consecutive result blocks report the exact mismatched line', async () => {
  const steps = extractSteps(
    '~~~sh\necho first\n~~~\n<!-- role: result -->\n~~~text\nfirst\n~~~\n<!-- role: result -->\n~~~text\nsecond\nthird\n~~~',
  );
  const data = {
    schemaVersion: 1,
    page: 'many',
    version: '1.0.0',
    date: '2026-01-01',
    digest: await commandDigest(steps),
    ok: true,
    steps: [{ ...steps[0], exitCode: 0, stdout: 'first\nsecond\nother\n', stderr: '', ok: true }],
  };
  assertEquals((await verifyReceipt('many', steps, data))[0]?.line, 11);
  data.steps[0]!.stdout = 'first\nsecond\nthird\n';
  assertEquals(await verifyReceipt('many', steps, data), []);
});
