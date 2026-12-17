import { resolveCommandFixtureImports } from './command-fixture-imports.ts';
import { prepareLockedFixture } from '../../../.llm/tools/testing/locked-fixture.ts';
import { assertEquals } from '@std/assert';
import workspace from '../../../deno.json' with { type: 'json' };

Deno.test({
  name: 'real PostgreSQL generated-client command-store conformance',
  ignore: !Deno.env.get('COMMAND_POSTGRES_SOCKET'),
  async fn() {
    const fixture = 'packages/database/tests/fixtures/command-store/';
    const temp = await Deno.makeTempDir();
    try {
      await Deno.writeTextFile(
        temp + '/deno.json',
        JSON.stringify({
          compilerOptions: { strict: true, isolatedDeclarations: false },
          imports: {
            '@opentelemetry/api': 'npm:@opentelemetry/api@' +
              workspace.catalog['@opentelemetry/api'],
            '@prisma/instrumentation-contract': 'npm:@prisma/instrumentation-contract@' +
              workspace.catalog['@prisma/instrumentation-contract'],
            '@prisma/client': 'npm:@prisma/client@^7.10.1',
            '@prisma/adapter-pg': 'npm:@prisma/adapter-pg@^7.10.1',
            prisma: 'npm:prisma@7.10.1',
          },
        }),
      );
      let frozen = await prepareLockedFixture(temp);
      await Deno.writeTextFile(
        temp + '/schema.prisma',
        await Deno.readTextFile(fixture + 'schema.prisma') + '\n' +
          await Deno.readTextFile(fixture + 'bridge-relations.prisma'),
      );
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
      for (const name of ['command-store', 'postgres-conformance']) {
        const source = await Deno.readTextFile(fixture + name + '.ts.template');
        await Deno.writeTextFile(
          temp + '/' + name + (name === 'postgres-conformance' ? '_test' : '') + '.ts',
          resolveCommandFixtureImports(source),
        );
      }

      frozen = await prepareLockedFixture(temp, [temp + '/postgres-conformance_test.ts']);
      const filter = Deno.env.get('COMMAND_POSTGRES_TEST_FILTER');
      const tested = await new Deno.Command(Deno.execPath(), {
        args: [
          'test',
          ...frozen,
          '--config',
          temp + '/deno.json',
          '--allow-all',
          ...(filter ? ['--filter', filter] : []),
          temp + '/postgres-conformance_test.ts',
        ],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      const evidence = Deno.env.get('COMMAND_POSTGRES_EVIDENCE');
      if (evidence) {
        await Deno.writeTextFile(
          evidence,
          new TextDecoder().decode(tested.stdout) + new TextDecoder().decode(tested.stderr),
        );
      }
      assertEquals(
        tested.code,
        0,
        new TextDecoder().decode(tested.stdout) + new TextDecoder().decode(tested.stderr),
      );
    } finally {
      await Deno.remove(temp, { recursive: true });
    }
  },
});
