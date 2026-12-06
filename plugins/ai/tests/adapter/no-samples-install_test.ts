import { checkGeneratedFiles } from '../../../../.llm/tools/testing/check-generated-files.ts';
import { assertEquals } from '@std/assert';
import { createPluginAdapter } from '@netscript/plugin/adapter';
import { aiAdapterPlugin } from '../../src/adapter/plugin.ts';
import { join, resolve } from '@std/path';
import { useLocalWorkspaceImports } from '../../../../packages/cli/tests/support/local-workspace-imports.ts';

Deno.test({
  name: 'plugin install ai --no-samples omits samples and type-checks the generated workspace',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const repoRoot = resolve(new URL('../../../..', import.meta.url).pathname);
    const smokeRoot = await Deno.makeTempDir({ prefix: 'netscript-ai-no-samples-' });
    const projectName = 'consumer';
    const projectRoot = join(smokeRoot, projectName);
    const cli = join(repoRoot, 'packages', 'cli', 'bin', 'netscript.ts');

    try {
      await run(repoRoot, [
        'run',
        '-A',
        cli,
        'init',
        '--no-agent',
        projectName,
        '--path',
        smokeRoot,
        '--db',
        'none',
        '--ci',
        '--yes',
        '--no-git',
        '--force',
      ]);
      await useLocalWorkspaceImports(projectRoot, repoRoot);
      await run(repoRoot, [
        'run',
        '-A',
        cli,
        'plugin',
        'install',
        'ai',
        '--name',
        'ai',
        '--project-root',
        projectRoot,
        '--no-samples',
        '--force',
        '--ci',
        '--local-path',
        join(repoRoot, 'plugins', 'ai'),
      ]);

      // Exercise this checkout's plugin command; the public forwarding command intentionally
      // fetches the published release, which does not contain this change until publication.
      const localAiCli = createPluginAdapter(aiAdapterPlugin).toCli();
      assertEquals(
        (await localAiCli({
          command: 'mcp',
          values: ['add', 'orders'],
          flags: { workspaceRoot: projectRoot, service: 'orders-mcp', path: '/api/mcp' },
        })).code,
        0,
      );

      for (const required of ['ai/ai.ts', 'ai/models.ts', 'ai/mcp/registry.ts']) {
        await Deno.stat(join(projectRoot, required));
      }
      for (
        const omitted of [
          'ai/tools/echo.ts',
          'ai/agents/assistant.ts',
          'ai/routes/chat-stream.ts',
          'ai/routes/chat.tsx',
          'ai/islands/ChatIsland.tsx',
          'ai/routes/api/ai/chat-stream.ts',
          'ai/components/ui/chat-markdown.tsx',
        ]
      ) {
        assertEquals(await exists(join(projectRoot, omitted)), false, omitted);
      }
      // Type-check the generated glue against the repository workspace instead of the
      // `jsr:@netscript/*@<release version>` pins the consumer scaffold declares. Resolving
      // the registry artifact at the workspace's own declared version is circular on a
      // release branch (the version is not published until the release merges); the
      // published-artifact resolution of scaffolded projects is owned by the post-publish
      // production smoke (`e2e-cli-prod.yml`), not this lane.
      const checkArgs = [
        'check',
        '--unstable-kv',
        '--config',
        join(repoRoot, 'deno.json'),
        'ai/ai.ts',
        'ai/models.ts',
        'ai/mcp/registry.ts',
        'ai/mcp/orders.ts',
      ];
      assertSuccess(await checkGeneratedFiles({ cwd: projectRoot, args: checkArgs }), checkArgs);
    } finally {
      await Deno.remove(smokeRoot, { recursive: true });
    }
  },
});

async function run(cwd: string, args: readonly string[]): Promise<void> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertSuccess(output, args);
}

function assertSuccess(output: Deno.CommandOutput, args: readonly string[]): void {
  if (output.success) return;
  const decoder = new TextDecoder();
  throw new Error(
    `deno ${args.join(' ')} failed with ${output.code}\n` +
      decoder.decode(output.stdout) + decoder.decode(output.stderr),
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}
