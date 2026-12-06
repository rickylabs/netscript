import { assert, assertEquals } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { parseStarterProvenance } from '@netscript/plugin/adapter';
import { checkGeneratedFiles } from '../../../../../../../.llm/tools/testing/check-generated-files.ts';
import { useLocalWorkspaceImports } from '../../../../../tests/support/local-workspace-imports.ts';

const REPO_ROOT = fromFileUrl(new URL('../../../../../../../', import.meta.url));
const PUBLIC_CLI = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript.ts');
const AI_PLUGIN_ROOT = join(REPO_ROOT, 'plugins', 'ai');

const EXPECTED_CHAT_STARTER_REL_PATHS = [
  'routes/chat.tsx',
  'islands/ChatIsland.tsx',
  'routes/api/ai/chat-stream.ts',
  'components/ui/chat-markdown.tsx',
] as const;

async function runCli(cwd: string, args: readonly string[]): Promise<string> {
  const output = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', PUBLIC_CLI, ...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(output.stdout);
  const stderr = new TextDecoder().decode(output.stderr);
  assert(
    output.success,
    `netscript ${
      args.join(' ')
    } failed with exit ${output.code}\nstdout:\n${stdout}\nstderr:\n${stderr}`,
  );
  return stdout;
}

Deno.test({
  name:
    'scaffolded app: plugin resource add ai chat-route --app web lands working multi-artifact starter passing deno check and deno fmt --check',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const smokeRoot = await Deno.realPath(
      await Deno.makeTempDir({ prefix: 'netscript-chat-starter-check-' }),
    );
    const projectName = 'starterdemo';
    const projectRoot = join(smokeRoot, projectName);

    try {
      await runCli(REPO_ROOT, [
        'init',
        '--no-agent',
        projectName,
        '--app-name',
        'web',
        '--path',
        smokeRoot,
        '--db',
        'none',
        '--ci',
        '--yes',
        '--no-git',
        '--force',
      ]);
      await useLocalWorkspaceImports(projectRoot, REPO_ROOT);

      await runCli(projectRoot, [
        'plugin',
        'install',
        'ai',
        '--name',
        'ai',
        '--no-db',
        '--ci',
        '--skip-confirmation',
        '--force',
        '--local-path',
        AI_PLUGIN_ROOT,
        '--project-root',
        projectRoot,
      ]);

      const addStdout = await runCli(projectRoot, [
        'plugin',
        'resource',
        'add',
        'ai',
        'chat-route',
        '--app',
        'web',
        '--project-root',
        projectRoot,
      ]);

      const landedAppFiles: string[] = [];
      for (const rel of EXPECTED_CHAT_STARTER_REL_PATHS) {
        const appFile = join(projectRoot, 'apps', 'web', rel);
        const aiFile = join(projectRoot, 'ai', rel);
        landedAppFiles.push(`apps/web/${rel}`);
        assert(
          addStdout.includes(`Created starter: apps/web/${rel}`),
          `expected output to report apps/web/${rel}:\n${addStdout}`,
        );
        const appBytes = await Deno.readFile(appFile);
        const aiBytes = await Deno.readFile(aiFile);
        assertEquals(appBytes, aiBytes, `expected byte-identical output for ${rel}`);

        const parsed = parseStarterProvenance(new TextDecoder().decode(appBytes));
        assert(parsed !== null, `expected valid provenance header on apps/web/${rel}`);
        assertEquals(parsed.provenance.plugin, '@netscript/plugin-ai');
        assertEquals(parsed.provenance.resource, 'chat-route');
      }

      // 1. Type-check all 4 landed starter files directly inside the scaffolded app.
      const checkResult = await checkGeneratedFiles({
        cwd: projectRoot,
        args: ['check', '--unstable-kv', ...landedAppFiles],
      });
      assertEquals(
        checkResult.code,
        0,
        `deno check failed on landed starter:\n${new TextDecoder().decode(checkResult.stderr)}\n${
          new TextDecoder().decode(checkResult.stdout)
        }`,
      );

      // 2. Verify all 4 stamped starter files pass deno fmt --check under the scaffold's default fmt config.
      const fmtResult = await new Deno.Command(Deno.execPath(), {
        cwd: projectRoot,
        args: ['fmt', '--check', ...landedAppFiles],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        fmtResult.code,
        0,
        `deno fmt --check failed on landed starter:\n${
          new TextDecoder().decode(fmtResult.stderr)
        }\n${new TextDecoder().decode(fmtResult.stdout)}`,
      );

      // 3. Verify all 4 landed starter files pass deno lint under apps/web's Fresh lint config.
      const lintResult = await new Deno.Command(Deno.execPath(), {
        cwd: join(projectRoot, 'apps', 'web'),
        args: ['lint', ...EXPECTED_CHAT_STARTER_REL_PATHS],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        lintResult.code,
        0,
        `deno lint failed on landed starter:\n${new TextDecoder().decode(lintResult.stderr)}\n${
          new TextDecoder().decode(lintResult.stdout)
        }`,
      );
    } finally {
      await Deno.remove(smokeRoot, { recursive: true });
    }
  },
});
