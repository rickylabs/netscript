import { assertEquals } from '@std/assert';
import { fromFileUrl } from '@std/path';
import { prepareLockedFixture } from '../../../.llm/tools/testing/locked-fixture.ts';
import workspace from '../../../deno.json' with { type: 'json' };

const databasePackage = new URL('../', import.meta.url);

Deno.test({
  name: 'concurrent requests keep their own SQL spans on the Prisma client',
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
      const config = temp + '/deno.json';
      await Deno.writeTextFile(
        config,
        JSON.stringify({
          compilerOptions: { strict: true, isolatedDeclarations: false },
          imports: {
            '@opentelemetry/api': 'npm:@opentelemetry/api@' +
              workspace.catalog['@opentelemetry/api'],
            '@opentelemetry/context-async-hooks': 'npm:@opentelemetry/context-async-hooks@^3.2.0',
            '@opentelemetry/sdk-trace': 'npm:@opentelemetry/sdk-trace@^3.2.0',
            '@prisma/instrumentation-contract': 'npm:@prisma/instrumentation-contract@^7.10.1',
            '@prisma/client': 'npm:@prisma/client@^7.10.1',
            '@prisma/adapter-pg': 'npm:@prisma/adapter-pg@^7.10.1',
            prisma: 'npm:prisma@7.10.1',
          },
        }),
      );
      await Deno.copyFile(fixture + 'schema.prisma', temp + '/schema.prisma');
      let frozen = await prepareLockedFixture(temp);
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
