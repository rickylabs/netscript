import { assertEquals } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { prepareLockedFixture } from '../../../../../../.llm/tools/testing/locked-fixture.ts';
import { postgresProvider } from '../../adapters/database/providers/postgres.provider.ts';
import { generateDatabaseDenoJson } from './generate-db-deno-json.ts';
import workspace from '../../../../../../deno.json' with { type: 'json' };

const databasePackage = new URL('../../../../../database/', import.meta.url);

Deno.test({
  name: 'concurrent requests keep their own SQL spans on the scaffolded Prisma client',
  ignore: !Deno.env.get('COMMAND_POSTGRES_SOCKET'),
  async fn() {
    const fixture = fromFileUrl(new URL('tests/fixtures/command-store/', databasePackage));
    const temp = await Deno.makeTempDir();
    async function deno(...args: string[]): Promise<string> {
      const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
        args,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      const output = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
      assertEquals(code, 0, output);
      return output;
    }
    try {
      // Take the Prisma ranges from the CLI output, so a scaffold upgrade moves this test too.
      const { imports: scaffold }: { imports: Record<string, string> } = JSON.parse(
        generateDatabaseDenoJson(postgresProvider, {
          projectName: 'attribution',
          importMode: 'jsr',
        }),
      );
      const config = temp + '/deno.json';
      await Deno.writeTextFile(
        config,
        JSON.stringify({
          compilerOptions: { strict: true, isolatedDeclarations: false },
          imports: {
            '@opentelemetry/api': 'npm:@opentelemetry/api@' +
              workspace.catalog['@opentelemetry/api'],
            '@opentelemetry/context-async-hooks': 'npm:@opentelemetry/context-async-hooks@^2.9.0',
            '@opentelemetry/sdk-trace-base': 'npm:@opentelemetry/sdk-trace-base@^2.5.0',
            '@prisma/instrumentation-contract': scaffold['@prisma/instrumentation-contract'],
            '@prisma/client': scaffold['@prisma/client'],
            '@prisma/adapter-pg': scaffold['@prisma/adapter-pg'],
            prisma: scaffold.prisma,
          },
        }),
      );
      await Deno.copyFile(fixture + 'schema.prisma', temp + '/schema.prisma');
      let frozen = await prepareLockedFixture(temp);
      // Run the version the frozen fixture selected for the scaffold's range.
      const { imports: locked }: { imports: Record<string, string> } = JSON.parse(
        await Deno.readTextFile(config),
      );
      await deno(
        'run',
        ...frozen,
        '--config',
        config,
        '-A',
        locked.prisma,
        'generate',
        '--schema',
        temp + '/schema.prisma',
      );
      const suite = temp + '/prisma-attribution_test.ts';
      const source = await Deno.readTextFile(fixture + 'prisma-attribution.ts.template');
      const tracing = new URL('prisma-tracing.ts', databasePackage).href;
      await Deno.writeTextFile(suite, source.replace('@netscript/database/tracing', tracing));
      frozen = await prepareLockedFixture(temp, [suite]);
      const output = await deno('test', ...frozen, '--config', config, '--allow-all', suite);
      const evidence = Deno.env.get('COMMAND_POSTGRES_EVIDENCE');
      if (evidence) await Deno.writeTextFile(evidence, `${locked['@prisma/client']}\n${output}`);
    } finally {
      await Deno.remove(temp, { recursive: true });
    }
  },
});
