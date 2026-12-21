import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { fromFileUrl, join, toFileUrl } from '@std/path';
import { substituteTokens } from '@netscript/plugin/adapter';
import { chatMarkdownStub } from './chat-markdown.stub.ts';

const ROOT_DENO_JSON_PATH = fromFileUrl(new URL('../../../../../../deno.json', import.meta.url));

const HANG_REGRESSION_CASES: readonly {
  readonly name: string;
  readonly input: string;
  readonly expectSnippets: readonly string[];
}[] = [
  {
    name: 'indented tilde fence',
    input: '  ~~~ts\nconst answer = 42;\n  ~~~',
    expectSnippets: ['data-language="ts"', '<code>const answer = 42;</code>'],
  },
  {
    name: 'fence with leading space before language (` ``` js`)',
    input: '``` js\nconsole.log(1)\n```',
    expectSnippets: ['data-language="js"', '<code>console.log(1)</code>'],
  },
  {
    name: 'fence with space-separated info attributes (` ```ts title="a.ts"`)',
    input: '```ts title="a.ts"\nconst x = 1;\n```',
    expectSnippets: ['data-language="ts"', '<code>const x = 1;</code>'],
  },
  {
    name: 'fence with trailing info after multiple spaces (` ```python  x`)',
    input: 'Here is code:\n\n```python  x\nprint(1)\n```',
    expectSnippets: ['Here is code:', 'data-language="python"', '<code>print(1)</code>'],
  },
  {
    name: 'bare heading marker with trailing space (`# `)',
    input: '# ',
    expectSnippets: ['<div class="ai-markdown">'],
  },
  {
    name: 'paragraph surrounding bare heading marker (`Intro\\n# \\nmore`)',
    input: 'Intro\n# \nmore',
    expectSnippets: ['Intro', 'more'],
  },
];

async function withEmittedMarkdownFixture<T>(
  run: (
    fixture: { readonly moduleUrl: string; readonly configPath: string; readonly dir: string },
  ) => Promise<T>,
): Promise<T> {
  const rootConfig = JSON.parse(await Deno.readTextFile(ROOT_DENO_JSON_PATH)) as {
    readonly catalog: Readonly<Record<string, string>>;
  };
  const preactVersion = rootConfig.catalog.preact;
  const renderToStringVersion = rootConfig.catalog['preact-render-to-string'];
  const dir = await Deno.makeTempDir({ prefix: 'netscript-chat-markdown-test-' });
  try {
    const configPath = join(dir, 'deno.json');
    await Deno.writeTextFile(
      configPath,
      JSON.stringify({
        imports: {
          preact: `npm:preact@${preactVersion}`,
          'preact/jsx-runtime': `npm:preact@${preactVersion}/jsx-runtime`,
          'preact-render-to-string': `npm:preact-render-to-string@${renderToStringVersion}`,
        },
        compilerOptions: {
          strict: true,
          jsx: 'precompile',
          jsxImportSource: 'preact',
        },
      }),
    );
    const filePath = join(dir, 'chat-markdown.tsx');
    await Deno.writeTextFile(filePath, substituteTokens(chatMarkdownStub, {}));
    return await run({ moduleUrl: toFileUrl(filePath).href, configPath, dir });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function runBoundedSubprocess(
  configPath: string,
  scriptPath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{
  readonly timedOut: boolean;
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ['run', '--no-lock', '--config', configPath, '--allow-read', scriptPath, ...args],
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      child.kill('SIGKILL');
    } catch {
      // Already exited.
    }
  }, timeoutMs);

  try {
    const output = await child.output();
    return {
      timedOut,
      ok: !timedOut && output.success,
      stdout: new TextDecoder().decode(output.stdout).trim(),
      stderr: new TextDecoder().decode(output.stderr).trim(),
    };
  } finally {
    clearTimeout(timer);
  }
}

for (const testCase of HANG_REGRESSION_CASES) {
  Deno.test(`ChatMarkdown terminates within timeout on ${testCase.name}`, async () => {
    await withEmittedMarkdownFixture(async ({ moduleUrl, configPath, dir }) => {
      const scriptPath = join(dir, 'run.tsx');
      await Deno.writeTextFile(
        scriptPath,
        [
          "import { renderToString } from 'preact-render-to-string';",
          `import { ChatMarkdown } from ${JSON.stringify(moduleUrl)};`,
          'const input = JSON.parse(Deno.args[0]);',
          'const html = renderToString(<ChatMarkdown>{input}</ChatMarkdown>);',
          'console.log(html);',
        ].join('\n'),
      );
      const result = await runBoundedSubprocess(
        configPath,
        scriptPath,
        [JSON.stringify(testCase.input)],
        3_000,
      );
      assert(
        !result.timedOut,
        `ChatMarkdown hung (infinite loop) on input ${JSON.stringify(testCase.input)}`,
      );
      assert(result.ok, `ChatMarkdown render failed: ${result.stderr}`);
      for (const snippet of testCase.expectSnippets) {
        assertStringIncludes(result.stdout, snippet);
      }
    });
  });
}

Deno.test('ChatMarkdown bounded fuzz test finishes every random markdown mix within time bound', async () => {
  await withEmittedMarkdownFixture(async ({ moduleUrl, configPath, dir }) => {
    const scriptPath = join(dir, 'fuzz.tsx');
    await Deno.writeTextFile(
      scriptPath,
      [
        "import { renderToString } from 'preact-render-to-string';",
        `import { ChatMarkdown } from ${JSON.stringify(moduleUrl)};`,
        'const fragments = [',
        '  "",',
        '  "   ",',
        '  "plain text",',
        '  "text with `code`, **bold**, and *italic*",',
        '  "# ",',
        '  "##   ",',
        '  "###### ",',
        '  "# Heading",',
        '  "####### Not heading",',
        '  "```",',
        '  "``` ",',
        '  "``` js",',
        '  "```ts title=\\"a.ts\\"",',
        '  "```python  x",',
        '  "````four",',
        '  "- ",',
        '  "- item",',
        '  "* star",',
        '  "+ plus",',
        '  "1. ",',
        '  "1. ordered",',
        '  "42. numbered",',
        '  "---",',
        '  "> quote",',
        '];',
        'let seed = 0x5eed1234;',
        'const nextInt = (max: number): number => {',
        '  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;',
        '  return seed % max;',
        '};',
        'const started = performance.now();',
        'let rendered = 0;',
        'for (let trial = 0; trial < 200; trial++) {',
        '  const lineCount = 1 + nextInt(12);',
        '  const lines: string[] = [];',
        '  for (let i = 0; i < lineCount; i++) lines.push(fragments[nextInt(fragments.length)]);',
        '  const doc = lines.join(trial % 5 === 0 ? "\\r\\n" : "\\n");',
        '  const html = renderToString(<ChatMarkdown>{doc}</ChatMarkdown>);',
        '  if (!html.startsWith("<div class=\\"ai-markdown\\">")) {',
        '    throw new Error(`unexpected output on trial ${trial}: ${html}`);',
        '  }',
        '  rendered += 1;',
        '}',
        'console.log(JSON.stringify({ rendered, elapsedMs: Math.round(performance.now() - started) }));',
      ].join('\n'),
    );

    const result = await runBoundedSubprocess(configPath, scriptPath, [], 5_000);
    assert(!result.timedOut, 'ChatMarkdown fuzz suite hung past 5000ms time bound');
    assert(result.ok, `ChatMarkdown fuzz suite failed: ${result.stderr}`);
    const summary = JSON.parse(result.stdout) as {
      readonly rendered: number;
      readonly elapsedMs: number;
    };
    assertEquals(summary.rendered, 200);
    assert(summary.elapsedMs < 3_000, `fuzz suite took too long: ${summary.elapsedMs}ms`);
  });
});
