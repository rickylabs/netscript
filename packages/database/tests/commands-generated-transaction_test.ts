import { prepareLockedFixture } from '../../../.llm/tools/testing/locked-fixture.ts';
import { checkGeneratedFiles } from '../../../.llm/tools/testing/check-generated-files.ts';
import { assertEquals } from '@std/assert';

Deno.test('generated Prisma bridge retains model delegates and excludes all root operations', async () => {
  const fixture = 'packages/database/tests/fixtures/command-store/';
  const temp = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      temp + '/deno.json',
      JSON.stringify({
        compilerOptions: { strict: true, isolatedDeclarations: false },
        imports: {
          '@prisma/client': 'npm:@prisma/client@^7.10.1',
          '@prisma/adapter-pg': 'npm:@prisma/adapter-pg@^7.10.1',
          prisma: 'npm:prisma@7.10.1',
        },
      }),
    );
    let frozen = await prepareLockedFixture(temp);
    await Deno.copyFile(fixture + 'schema.prisma', temp + '/schema.prisma');
    const generated = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        ...frozen,
        '--config',
        temp + '/deno.json',
        '-A',
        'npm:prisma@7.10.1',
        'generate',
        '--schema',
        temp + '/schema.prisma',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(generated.code, 0, new TextDecoder().decode(generated.stderr));
    for (const name of ['command-store', 'transaction-type']) {
      const source = await Deno.readTextFile(fixture + name + '.ts.template');
      const postgres = import.meta.resolve('@netscript/database/commands/postgres');
      await Deno.writeTextFile(
        temp + '/' + name + '.ts',
        source.replaceAll(
          '@netscript/database/commands/prisma',
          import.meta.resolve('@netscript/database/commands/prisma'),
        )
          .replaceAll('@netscript/database/commands/postgres', postgres),
      );
    }
    // Prisma's generated declarations do not support isolatedDeclarations. This
    // consumer probe type-checks its unmodified generated output; framework gates keep it enabled.

    frozen = await prepareLockedFixture(temp, [temp + '/transaction-type.ts']);
    const checked = await checkGeneratedFiles({
      args: [
        'check',
        '--unstable-kv',
        ...frozen,
        '--config',
        temp + '/deno.json',
        temp + '/transaction-type.ts',
      ],
    });
    assertEquals(checked.code, 0, new TextDecoder().decode(checked.stderr));
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
});
