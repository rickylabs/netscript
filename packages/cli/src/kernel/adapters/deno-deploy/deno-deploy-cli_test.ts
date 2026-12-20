import { assertEquals } from 'jsr:@std/assert@^1';

import { scanUnstableApis } from '../../domain/deploy/unstable-api-guard.ts';
import type { ProcessPort, ProcessResult } from '../../ports/process-port.ts';
import {
  buildDeleteArgs,
  buildDeployArgs,
  buildLogsArgs,
  buildStatusArgs,
  DenoDeployCliAdapter,
} from './deno-deploy-cli.ts';

import { DenoDeployPreflightReader } from './deno-deploy-preflight.ts';

interface RecordedCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
}

class FakeProcess implements ProcessPort {
  readonly calls: RecordedCall[] = [];
  constructor(private readonly result: ProcessResult = { code: 0, stdout: '', stderr: '' }) {}
  exec(
    command: string,
    args: readonly string[],
    options?: { readonly cwd?: string },
  ): Promise<ProcessResult> {
    this.calls.push({ command, args: [...args], cwd: options?.cwd });
    return Promise.resolve(this.result);
  }
}

Deno.test('buildDeployArgs: preview push maps only provided flags', () => {
  assertEquals(buildDeployArgs({ projectRoot: '/p', app: 'orders' }), [
    'deploy',
    '--app',
    'orders',
  ]);
});

Deno.test('buildDeployArgs: production push maps --prod/--org/--app/--env-file/entrypoint in order', () => {
  assertEquals(
    buildDeployArgs({
      projectRoot: '/p',
      prod: true,
      org: 'acme',
      app: 'orders',
      envFile: '.env.production',
      entrypoint: 'main.ts',
    }),
    [
      'deploy',
      '--prod',
      '--org',
      'acme',
      '--app',
      'orders',
      '--env-file',
      '.env.production',
      'main.ts',
    ],
  );
});

Deno.test('buildLogsArgs/buildDeleteArgs/buildStatusArgs: map subcommand + target flags', () => {
  const inv = { projectRoot: '/p', org: 'acme', app: 'orders' };
  assertEquals(buildLogsArgs(inv), ['deploy', 'logs', '--org', 'acme', '--app', 'orders']);
  assertEquals(buildDeleteArgs(inv), ['deploy', 'delete', '--org', 'acme', '--app', 'orders']);
  assertEquals(buildStatusArgs(inv), ['deploy', 'show', '--org', 'acme', '--app', 'orders']);
});

Deno.test('DenoDeployCliAdapter: shells `deno` with deploy argv from the project root', async () => {
  const process = new FakeProcess({ code: 0, stdout: 'ok', stderr: '' });
  const adapter = new DenoDeployCliAdapter(process);

  const result = await adapter.deploy({ projectRoot: '/proj', prod: true, app: 'orders' });

  assertEquals(process.calls.length, 1);
  assertEquals(process.calls[0]?.command, 'deno');
  assertEquals(process.calls[0]?.args, ['deploy', '--prod', '--app', 'orders']);
  assertEquals(process.calls[0]?.cwd, '/proj');
  assertEquals(result, { code: 0, stdout: 'ok', stderr: '' });
});

Deno.test('DenoDeployCliAdapter: propagates a non-zero exit code', async () => {
  const process = new FakeProcess({ code: 1, stdout: '', stderr: 'auth required' });
  const adapter = new DenoDeployCliAdapter(process);

  const result = await adapter.remove({ projectRoot: '/proj', app: 'orders' });

  assertEquals(process.calls[0]?.args, ['deploy', 'delete', '--app', 'orders']);
  assertEquals(result.code, 1);
  assertEquals(result.stderr, 'auth required');
});

Deno.test('a built Fresh app scans the deployed config and deploys only .output, respecting explicit entries', async () => {
  const root = await Deno.makeTempDir();
  try {
    const process = new FakeProcess();
    const deploy = new DenoDeployCliAdapter(process);
    const reader = new DenoDeployPreflightReader();
    await Deno.writeTextFile(root + '/main.ts', 'development');
    assertEquals((await reader.readGuardInputs(root)).sources?.[0]?.content, 'development');
    await Deno.mkdir(root + '/.output/server', { recursive: true });
    await Deno.writeTextFile(root + '/.output/deno.json', '{"unstable":["kv"]}');
    await Deno.writeTextFile(root + '/.output/server/index.mjs', 'production');
    const scanned = await reader.readGuardInputs(root);
    assertEquals(scanned.denoJson, { unstable: ['kv'] });
    assertEquals(scanned.sources?.[0]?.content, 'production');
    await deploy.deploy({ projectRoot: root });
    assertEquals(process.calls[0].args, ['deploy', '.output']);
    await deploy.deploy({ projectRoot: root, entrypoint: 'main.ts' });
    assertEquals(process.calls[1].args, ['deploy', 'main.ts']);
    assertEquals(
      (await reader.readGuardInputs(root, 'main.ts')).sources?.[0]?.content,
      'development',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('explicit Nitro roots use their own config and entry, preserving unrelated authored paths', async () => {
  const root = await Deno.makeTempDir();
  try {
    const process = new FakeProcess();
    const deploy = new DenoDeployCliAdapter(process);
    const reader = new DenoDeployPreflightReader();
    await Deno.writeTextFile(root + '/deno.json', '{"unstable":["kv"]}');
    for (const dir of ['apps/web/.output', 'dist']) {
      const entrypoint = dir + '/server/index.mjs';
      await Deno.mkdir(root + '/' + dir + '/server/chunks', { recursive: true });
      await Deno.writeTextFile(root + '/' + entrypoint, "import './chunks/conditional.mjs';");
      await Deno.writeTextFile(
        root + '/' + dir + '/server/chunks/conditional.mjs',
        'if (globalThis.enabled) Deno.openKv();',
      );
      const config = {
        tasks: { start: 'deno run -A --unstable-no-legacy-abort ./server/index.mjs' },
      };
      await Deno.writeTextFile(root + '/' + dir + '/deno.json', JSON.stringify(config));
      if (dir === 'dist') {
        // An authored server/index.mjs with no matching Nitro metadata remains a file entry.
        await deploy.deploy({ projectRoot: root, entrypoint });
        assertEquals(process.calls.at(-1)?.args, ['deploy', entrypoint]);
        assertEquals((await reader.readGuardInputs(root, entrypoint)).denoJson, {
          unstable: ['kv'],
        });
        await Deno.writeTextFile(
          root + '/dist/nitro.json',
          JSON.stringify({ preset: 'deno-server', serverEntry: 'server/other.mjs' }),
        );
        await deploy.deploy({ projectRoot: root, entrypoint });
        assertEquals(process.calls.at(-1)?.args, ['deploy', entrypoint]);
        await Deno.writeTextFile(
          root + '/dist/nitro.json',
          JSON.stringify({
            preset: 'deno-server',
            serverEntry: 'server/index.mjs',
            framework: { name: 'nitro' },
          }),
        );
      }
      await deploy.deploy({ projectRoot: root, entrypoint });
      assertEquals(process.calls.at(-1)?.args, ['deploy', dir]);
      const input = await reader.readGuardInputs(root, entrypoint);
      assertEquals(input.denoJson, config);
      assertEquals(input.sources?.length, 1);
      // Preflight deliberately inspects only config and entrypoint, never unrelated chunks.
      assertEquals(scanUnstableApis(input).ok, true);
      await Deno.writeTextFile(root + '/' + entrypoint, 'Deno.openKv();');
      const direct = scanUnstableApis(await reader.readGuardInputs(root, entrypoint));
      assertEquals(direct.violations.map((item) => item.api), ['Deno.openKv']);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
