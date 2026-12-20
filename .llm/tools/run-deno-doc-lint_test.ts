import { assertEquals } from '@std/assert';
import { join } from '@std/path';

Deno.test('doc-lint preserves child failure and atomically writes newline JSON', async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ name: '@test/pkg', exports: './mod.ts' }),
    );
    await Deno.writeTextFile(join(root, 'mod.ts'), 'export const undocumented = 1;\n');
    const reportPath = join(root, 'out', 'report.json');
    const output = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-read',
        '--allow-write',
        '--allow-run',
        new URL('./run-deno-doc-lint.ts', import.meta.url).pathname,
        '--root',
        root,
        '--output',
        reportPath,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(output.code === 0, false);
    const text = await Deno.readTextFile(reportPath);
    assertEquals(text.endsWith('\n'), true);
    const report = JSON.parse(text);
    assertEquals(report.source.exitCode === 0, false);
    assertEquals(report.summary.totalErrors > 0, true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('public siblings require a complete package and report each isolated reference', async () => {
  const root = await Deno.makeTempDir();
  const run = (...flags: string[]) =>
    new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--allow-read',
        '--allow-run',
        new URL('./run-deno-doc-lint.ts', import.meta.url).pathname,
        '--root',
        root,
        ...flags,
      ],
    }).output();
  try {
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({
        name: '@test/routes',
        exports: { '.': './mod.ts', './types': './types.ts' },
      }),
    );
    await Deno.writeTextFile(
      join(root, 'route.ts'),
      '/** Request context. */\nexport type Context = { id: string };\n',
    );
    await Deno.writeTextFile(
      join(root, 'types.ts'),
      "export type { Context } from './route.ts';\n",
    );
    const handler =
      "import type { Context } from './route.ts';\n/** Read the id. */\nexport function id(ctx: Context): string { return ctx.id; }\n";
    await Deno.writeTextFile(join(root, 'mod.ts'), handler);
    const strict = await run();
    assertEquals(strict.code, 1);
    const baseline = JSON.parse(new TextDecoder().decode(strict.stdout));
    assertEquals(baseline.source.exitCode, 0);
    assertEquals('publicSiblings' in baseline.source, false);
    const result = await run('--public-siblings');
    assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
    const report = JSON.parse(new TextDecoder().decode(result.stdout));
    assertEquals(report.source.publicSiblings, true);
    assertEquals(report.packages, baseline.packages);
    assertEquals(report.packages[0].combinedTotal, 0);
    assertEquals(report.packages[0].entrypoints[0].privateTypeRef, 1);
    assertEquals(report.packages[0].entrypointExitCodes['./mod.ts'], 1);
    assertEquals(
      (await run('--public-siblings', '--entrypoints', './mod.ts', '--entrypoints', './route.ts'))
        .code,
      1,
    );
    await Deno.writeTextFile(join(root, 'mod.ts'), handler.replace('/** Read the id. */', ''));
    assertEquals((await run('--public-siblings')).code, 1);
    await Deno.writeTextFile(join(root, 'mod.ts'), handler);
    await Deno.writeTextFile(join(root, 'types.ts'), 'export {};\n');
    const hidden = await run('--public-siblings');
    assertEquals(hidden.code, 1);
    assertEquals(
      JSON.parse(new TextDecoder().decode(hidden.stdout)).summary.totalPrivateTypeRef,
      1,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
