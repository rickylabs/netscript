/**
 * @module deploy/compile/compile_container_test
 *
 * End-to-end regression tests for GitHub issue #2735:
 * - Distinct Linux container V8 profile vs Windows service defaults
 * - Cgroup v2/v1 dynamic `--max-old-space-size` calculation (>=1024 MB on 4 GiB)
 * - Bundle-first single Prisma WASM tree-shaking (`deno bundle --platform=deno`)
 * - Auto-populating `target.include` for declared Web Worker entrypoints
 * - `--cached-only --minimum-dependency-age=0` container CMDs & deno.json config
 * - Compiled NetScript binary surviving >1,024 simultaneous connections started
 *   under low soft `ulimit -Sn 256` without `os error 24` exit.
 */

import { dirname, fromFileUrl, join, resolve } from '@std/path';
import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import type { CompileTarget } from '../../../domain/deploy/compile-target.ts';
import { writeLinuxContainerDeploymentArtifacts } from '../../../../public/features/deploy/build/build-windows-strategy.ts';
import { buildCompileConfig } from './compile-config.ts';
import {
  computeContainerV8HeapMb,
  parseCgroupMemoryLimitBytes,
  resolveV8Profile,
} from './compile-profiles.ts';
import { compileTarget } from './compile-runner.ts';
import { scanPrismaWasmEngines } from './compile-worker-includes.ts';
import {
  buildContainerDenoRunArgs,
  buildLinuxContainerRuntimeConfig,
  renderContainerCmdJson,
} from './container-runtime-bootstrap.ts';
import { generateServiceDenoJson } from '../../../templates/service/generate-service-deno-json.ts';
import { renderSystemdUnit } from '../../linux/systemd/systemd-unit.ts';

Deno.test('resolveV8Profile separates Linux container profile from Windows service defaults', () => {
  const win = resolveV8Profile({ type: 'service' }, { targetTriple: 'x86_64-pc-windows-msvc' });
  assertEquals(win.profile, 'windows-service');
  assertEquals(win.maxOldSpaceMB, 256);
  assert(win.flagsArray.includes('--single-threaded'));
  assert(win.flagsArray.includes('--optimize-for-size'));
  assert(win.flagsArray.includes('--no-sparkplug'));

  const linuxDefault = resolveV8Profile(
    { type: 'service' },
    { targetTriple: 'x86_64-unknown-linux-gnu', containerMemoryBytes: null },
  );
  assertEquals(linuxDefault.profile, 'linux-container');
  assertEquals(linuxDefault.maxOldSpaceMB, 1024);
  assertEquals(linuxDefault.flagsArray.includes('--optimize-for-size'), false);
  assertEquals(linuxDefault.flagsArray.includes('--no-sparkplug'), false);
  assertEquals(linuxDefault.flagsArray.includes('--single-threaded'), false);
  assertEquals(linuxDefault.flagsArray, ['--max-old-space-size=1024']);

  const linux4GiB = resolveV8Profile(
    { type: 'service' },
    {
      targetTriple: 'aarch64-unknown-linux-gnu',
      containerMemoryBytes: 4 * 1024 * 1024 * 1024,
    },
  );
  assertEquals(linux4GiB.profile, 'linux-container');
  assert(linux4GiB.maxOldSpaceMB >= 1024);
  assertEquals(linux4GiB.maxOldSpaceMB, 2048);
  assertEquals(linux4GiB.flagsArray, ['--max-old-space-size=2048']);
});

Deno.test('cgroup memory limit parser handles max, unlimited sentinels, and 4 GiB limits', () => {
  assertEquals(parseCgroupMemoryLimitBytes('max\n'), null);
  assertEquals(parseCgroupMemoryLimitBytes('9223372036854771712\n'), null);
  assertEquals(parseCgroupMemoryLimitBytes('4294967296\n'), 4_294_967_296);
  assertEquals(
    computeContainerV8HeapMb('service', { containerMemoryBytes: 4_294_967_296 }),
    2048,
  );
  assertEquals(
    computeContainerV8HeapMb('service', { containerMemoryBytes: 2 * 1024 * 1024 * 1024 }),
    1024,
  );
});

Deno.test('generated container CMDs and runtime deno.json configs include cached-only and minimumDependencyAge=0', async () => {
  const serviceJson = JSON.parse(generateServiceDenoJson({
    projectName: 'bench',
    serviceName: 'orders',
    importMode: 'jsr',
  }));
  assertEquals(serviceJson.minimumDependencyAge, 0);
  assertStringIncludes(serviceJson.tasks.start, '--minimum-dependency-age=0');
  assertStringIncludes(serviceJson.tasks['start:container'], '--cached-only');
  assertStringIncludes(serviceJson.tasks['start:container'], '--minimum-dependency-age=0');

  const compileConfig = JSON.parse(await buildCompileConfig('/nonexistent-project-root'));
  assertEquals(compileConfig.minimumDependencyAge, 0);
  assertEquals(compileConfig.nodeModulesDir, 'none');

  const runArgs = buildContainerDenoRunArgs({ entrypoint: 'src/main.ts' });
  assert(runArgs.includes('--cached-only'));
  assert(runArgs.includes('--minimum-dependency-age=0'));
  assertStringIncludes(
    renderContainerCmdJson(runArgs),
    '"--cached-only","--minimum-dependency-age=0"',
  );

  const containerCfg = buildLinuxContainerRuntimeConfig({
    mode: 'source',
    entrypoint: 'src/main.ts',
    containerMemoryMb: 4096,
  });
  assertEquals(containerCfg.denoConfig.minimumDependencyAge, 0);
  assertStringIncludes(containerCfg.entrypointScript, 'ulimit -Hn');
  assertStringIncludes(containerCfg.entrypointScript, '/sys/fs/cgroup/memory.max');
  assertStringIncludes(containerCfg.v8Flags, '--max-old-space-size=2048');

  const unit = renderSystemdUnit({
    description: 'Orders',
    execStart: '/opt/netscript/bin/orders',
    workingDirectory: '/opt/netscript',
    environment: { PORT: '3000' },
    after: [],
    wants: [],
  });
  assertStringIncludes(unit, 'LimitNOFILE=65536');
});

Deno.test('compileTarget tree-shakes to a single engine bundle and auto-includes declared Web Workers', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-worker-' });
  try {
    await Deno.mkdir(join(root, 'services', 'orders', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'bin'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'orders', 'src', 'wasm-engines.ts'),
      `export const pgEngine = 'query_compiler_fast_build_postgresql';
export const mysqlEngine = 'query_compiler_fast_build_mysql';
export const sqliteEngine = 'query_compiler_fast_build_sqlite';
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'orders', 'src', 'worker.ts'),
      `self.onmessage = (event) => { self.postMessage({ pong: event.data }); };
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'orders', 'src', 'main.ts'),
      `import { pgEngine } from './wasm-engines.ts';
const worker = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
const reply = await new Promise((resolve, reject) => {
  worker.onmessage = (e) => resolve(e.data);
  worker.onerror = (e) => reject(e.message ?? e);
  worker.postMessage(pgEngine);
});
worker.terminate();
console.log(JSON.stringify(reply));
`,
    );

    const target: CompileTarget = {
      name: 'orders',
      type: 'service',
      entrypoint: 'services/orders/src/main.ts',
      workdir: 'services/orders',
      permissions: ['--allow-all'],
    };

    const result = await compileTarget(target, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      target: Deno.build.target,
      profile: 'linux-container',
      containerMemoryMb: 4096,
      compileConfigContent: '{"nodeModulesDir":"none","minimumDependencyAge":0}',
      bundleExternal: [],
      requireBundle: true,
    });

    assertEquals(result.success, true, result.error);
    assertEquals(result.bundled, true);
    assertEquals(result.profile, 'linux-container');
    assertEquals(result.v8Flags, ['--max-old-space-size=2048']);
    assertEquals(result.wasmEngines, ['postgresql']);
    assertEquals(scanPrismaWasmEngines('query_compiler_fast_build_postgresql'), ['postgresql']);
    assertEquals(target.include, undefined);
    assert(result.includedPaths?.includes('services/orders/src/worker.ts'));

    const run = await new Deno.Command(result.outputPath, {
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const stdout = new TextDecoder().decode(run.stdout).trim();
    const stderr = new TextDecoder().decode(run.stderr).trim();
    assertEquals(run.code, 0, stderr);
    assertEquals(JSON.parse(stdout), { pong: 'query_compiler_fast_build_postgresql' });
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test({
  name:
    'compiled NetScript HTTP binary raises soft RLIMIT_NOFILE and survives >1,024 simultaneous connections without os error 24',
  ignore: Deno.build.os !== 'linux',
  async fn() {
    const repoRoot = resolve(dirname(fromFileUrl(import.meta.url)), '../../../../../../..');
    const fixtureRelDir = '.llm/tmp/compile-1024-fixture';
    const fixtureAbsDir = resolve(repoRoot, fixtureRelDir);
    const outRoot = await Deno.makeTempDir({ prefix: 'netscript-compile-1024-' });
    let child: Deno.ChildProcess | undefined;

    try {
      await Deno.mkdir(fixtureAbsDir, { recursive: true });
      await Deno.mkdir(join(outRoot, 'bin'), { recursive: true });

      // Minimal NetScript service entrypoint importing workspace @netscript/service.
      await Deno.writeTextFile(
        join(fixtureAbsDir, 'server.ts'),
        `import { createService } from '@netscript/service';
let releaseAll!: () => void;
const barrier = new Promise<void>((resolve) => { releaseAll = resolve; });
const running = await createService({}, { name: 'burst-service' })
  .withHealth()
  .use(async (c, next) => {
    if (c.req.path === '/hold') {
      await barrier;
      return c.json({ ok: true });
    }
    if (c.req.path === '/release') {
      releaseAll();
      return c.json({ released: true });
    }
    return await next();
  })
  .serve({
    port: 0,
    hostname: '127.0.0.1',
    handleSignals: true,
    exitOnSignal: true,
  });
console.log('LISTENING:' + running.addr.port);
await new Promise(() => {});
`,
      );

      const compileConfig = JSON.parse(await buildCompileConfig(repoRoot)) as {
        imports?: Record<string, string>;
        [key: string]: unknown;
      };
      compileConfig.imports = {
        ...(compileConfig.imports ?? {}),
        '@netscript/service': resolve(repoRoot, 'packages/service/mod.ts'),
      };

      const result = await compileTarget(
        {
          name: 'burst-service',
          type: 'service',
          entrypoint: `${fixtureRelDir}/server.ts`,
          workdir: fixtureRelDir,
          permissions: ['--allow-all'],
        },
        {
          projectRoot: repoRoot,
          binDir: join(outRoot, 'bin'),
          target: Deno.build.target,
          profile: 'linux-container',
          containerMemoryMb: 4096,
          compileConfigContent: JSON.stringify(compileConfig, null, 2),
          bundleExternal: [],
        },
      );
      assertEquals(result.success, true, result.error);

      // Launch compiled binary starting with soft ulimit -Sn 256 (< 1,024!).
      child = new Deno.Command('bash', {
        args: ['-c', 'ulimit -Sn 256 && exec "$1"', '_', result.outputPath],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).spawn();

      const stdoutReader = child.stdout.getReader();
      const stderrReader = child.stderr.getReader();
      const decoder = new TextDecoder();
      let port = 0;
      let stdoutBuf = '';
      let stderrBuf = '';

      const drainStderr = (async () => {
        while (true) {
          const { done, value } = await stderrReader.read();
          if (done) break;
          stderrBuf += decoder.decode(value);
        }
      })();

      while (port === 0) {
        const { done, value } = await stdoutReader.read();
        if (done) break;
        stdoutBuf += decoder.decode(value);
        const match = stdoutBuf.match(/LISTENING:(\d+)/);
        if (match) port = Number(match[1]);
      }
      void (async () => {
        while (true) {
          const { done } = await stdoutReader.read();
          if (done) break;
        }
      })();
      assert(
        port > 0,
        `compiled binary did not bind port; stdout=${stdoutBuf} stderr=${stderrBuf}`,
      );

      const base = `http://127.0.0.1:${port}`;
      // Hold >1,024 requests simultaneously open across the listener (1,100 concurrent TCP sockets).
      const simultaneousCount = 1100;
      const pending = Array.from(
        { length: simultaneousCount },
        () =>
          fetch(`${base}/hold`).then(async (res) => {
            await res.body?.cancel();
            return res.status;
          }),
      );

      // Allow all 1,100 connections to reach the server handler cleanly, then verify /health stays 200.
      await new Promise((r) => setTimeout(r, 400));
      const healthRes = await fetch(`${base}/health`);
      assertEquals(healthRes.status, 200);
      await healthRes.body?.cancel();

      const relRes = await fetch(`${base}/release`);
      assertEquals(relRes.status, 200);
      await relRes.body?.cancel();

      const statuses = await Promise.all(pending);
      const okCount = statuses.filter((s) => s === 200).length;
      assertEquals(okCount, simultaneousCount);
      assertEquals(stderrBuf.includes('os error 24'), false);

      child.kill('SIGTERM');
      const exitStatus = await child.status;
      await drainStderr;
      assertEquals(exitStatus.code, 0, stderrBuf);
      child = undefined;
    } finally {
      if (child) {
        try {
          child.kill('SIGKILL');
          await child.status;
        } catch { /* ignore */ }
      }
      await Deno.remove(outRoot, { recursive: true }).catch(() => {});
      await Deno.remove(fixtureAbsDir, { recursive: true }).catch(() => {});
    }
  },
});

Deno.test('compileTarget cleans up temp config on requireBundle failure, avoids target mutation, and emits concrete linux-container entrypoints', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-cleanup-' });
  try {
    await Deno.mkdir(join(root, 'services', 'api', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'bin'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'api', 'src', 'main.ts'),
      `import 'jsr:@std/nonexistent-pkg-for-bundle-failure-test@0.0.0';\n`,
    );

    const target: CompileTarget = {
      name: 'api-fail',
      type: 'service',
      entrypoint: 'services/api/src/main.ts',
      workdir: 'services/api',
      permissions: ['--allow-all'],
      workerEntrypoints: ['services/api/src/main.ts'],
    };

    const result = await compileTarget(target, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      target: 'x86_64-unknown-linux-gnu',
      profile: 'linux-container',
      requireBundle: true,
    });
    assertEquals(result.success, false);
    assertEquals(result.bundled, false);
    assertEquals(target.include, undefined);

    const compileConfigStat = await Deno.stat(join(root, '.compile-api-fail.json')).then(
      () => true,
      () => false,
    );
    assertEquals(compileConfigStat, false, 'temp .compile-<name>.json must be removed on failure');

    const configDir = join(root, 'config');
    const scriptsDir = join(root, 'scripts');
    await Deno.mkdir(configDir, { recursive: true });
    await Deno.mkdir(scriptsDir, { recursive: true });
    await writeLinuxContainerDeploymentArtifacts({
      targets: [
        { name: 'users', type: 'service' },
        { name: 'workers', type: 'plugin' },
      ],
      projectName: 'shop',
      compileTarget: 'x86_64-unknown-linux-gnu',
      configDir,
      scriptsDir,
      containerMemoryMb: 4096,
    });

    const runtimeJson = JSON.parse(
      await Deno.readTextFile(join(configDir, 'container-runtime.json')),
    ) as { cmd: string[]; services: Record<string, string>; v8Flags: string };
    assertEquals(runtimeJson.cmd, ['./bin/users']);
    assertEquals(runtimeJson.services, {
      users: './bin/users',
      workers: './bin/workers',
    });
    assertEquals(runtimeJson.v8Flags, '--max-old-space-size=2048');

    const entrypointScript = await Deno.readTextFile(
      join(scriptsDir, 'container-entrypoint.sh'),
    );
    assertEquals(entrypointScript.includes('<service>'), false);
    assertStringIncludes(entrypointScript, './bin/users');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});
