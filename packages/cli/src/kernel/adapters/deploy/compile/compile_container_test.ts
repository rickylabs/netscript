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
import { bundleTarget } from './compile-bundler.ts';
import { compileTarget } from './compile-runner.ts';
import { resolveTargetWorkerIncludes, scanPrismaWasmEngines } from './compile-worker-includes.ts';
import {
  buildContainerDenoRunArgs,
  buildLinuxContainerRuntimeConfig,
  renderContainerCmdJson,
  renderLinuxContainerEntrypoint,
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

Deno.test('linux container entrypoint uses comma-delimited DENO_V8_FLAGS in source mode and omits runtime DENO_V8_FLAGS in compiled mode', () => {
  const sourceScript = renderLinuxContainerEntrypoint({
    execArgs: ['deno', 'run', 'src/main.ts'],
    mode: 'source',
    defaultHeapMb: 1024,
    extraV8Flags: ['--expose-gc', '--max-semi-space-size=64'],
  });
  assertStringIncludes(
    sourceScript,
    'CGROUP_V8_FLAG="--max-old-space-size=${HEAP_MB},--expose-gc,--max-semi-space-size=64"',
  );
  assertStringIncludes(sourceScript, 'export DENO_V8_FLAGS="${DENO_V8_FLAGS},${CGROUP_V8_FLAG}"');

  const compiledCfg = buildLinuxContainerRuntimeConfig({
    mode: 'compiled',
    entrypoint: './bin/api',
    containerMemoryMb: 4096,
  });
  assertStringIncludes(compiledCfg.entrypointScript, 'ulimit -Hn');
  assertEquals(compiledCfg.entrypointScript.includes('export DENO_V8_FLAGS='), false);
  assertStringIncludes(compiledCfg.entrypointScript, '--v8-flags');
});

Deno.test('resolveTargetWorkerIncludes is race-free across concurrent scans and compile respects cachedOnly', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-concurrent-' });
  const emptyDenoDir = join(root, 'empty-deno-dir');
  try {
    await Deno.mkdir(emptyDenoDir, { recursive: true });
    const targets: CompileTarget[] = [];
    for (let index = 0; index < 8; index += 1) {
      const workdir = `services/svc-${index}`;
      const srcDir = join(root, workdir, 'src');
      await Deno.mkdir(srcDir, { recursive: true });
      await Deno.writeTextFile(join(srcDir, 'w1.ts'), `self.onmessage = () => {};\n`);
      await Deno.writeTextFile(join(srcDir, 'w2.ts'), `self.onmessage = () => {};\n`);
      await Deno.writeTextFile(
        join(srcDir, 'helper.ts'),
        `export function start2() { return new Worker(new URL('./w2.ts', import.meta.url).href, { type: 'module' }); }\n`,
      );
      await Deno.writeTextFile(
        join(srcDir, 'main.ts'),
        `import { start2 } from './helper.ts';
new Worker(new URL('./w1.ts', import.meta.url).href, { type: 'module' });
start2();
`,
      );
      targets.push({
        name: `svc-${index}`,
        type: 'service',
        entrypoint: `${workdir}/src/main.ts`,
        workdir,
        permissions: ['--allow-all'],
      });
    }

    const discoveredAll = await Promise.all(
      targets.map((target) => resolveTargetWorkerIncludes(root, target)),
    );
    for (let index = 0; index < targets.length; index += 1) {
      assertEquals(discoveredAll[index].sort(), [
        `services/svc-${index}/src/w1.ts`,
        `services/svc-${index}/src/w2.ts`,
      ]);
    }

    // WXDy: cachedOnly skips deno bundle (which lacks --cached-only) and enforces offline deno compile.
    const skipped = await bundleTarget(targets[0], {
      projectRoot: root,
      binDir: join(root, 'bin'),
      cachedOnly: true,
    });
    assert('skip' in skipped);

    const incompatible = await compileTarget(targets[0], {
      projectRoot: root,
      binDir: join(root, 'bin'),
      cachedOnly: true,
      requireBundle: true,
    });
    assertEquals(incompatible.success, false);
    assertStringIncludes(incompatible.error ?? '', 'requireBundle');

    const prevDenoDir = Deno.env.get('DENO_DIR');
    Deno.env.set('DENO_DIR', emptyDenoDir);
    try {
      await Deno.mkdir(join(root, 'services', 'uncached', 'src'), { recursive: true });
      await Deno.writeTextFile(
        join(root, 'services', 'uncached', 'src', 'main.ts'),
        `import { join } from 'jsr:@std/path@1'; console.log(join('a', 'b'));\n`,
      );
      const offlineFail = await compileTarget(
        {
          name: 'uncached',
          type: 'service',
          entrypoint: 'services/uncached/src/main.ts',
          workdir: 'services/uncached',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: root,
          binDir: join(root, 'bin'),
          cachedOnly: true,
        },
      );
      assertEquals(offlineFail.success, false);
      assertEquals(offlineFail.bundled, false);
    } finally {
      if (prevDenoDir === undefined) {
        Deno.env.delete('DENO_DIR');
      } else {
        Deno.env.set('DENO_DIR', prevDenoDir);
      }
    }
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test('bundleTarget rewrites unambiguous cross-directory worker URLs and skips colliding specifiers', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-cross-worker-' });
  try {
    // Unambiguous: src/main.ts imports ../pool.ts which spawns ./worker.ts at service root.
    await Deno.mkdir(join(root, 'services', 'cross', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'bin'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ nodeModulesDir: 'none' }),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'cross', 'worker.ts'),
      `self.onmessage = (event) => { self.postMessage({ pong: event.data }); };\n`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'cross', 'pool.ts'),
      `export function runPool() {
  const worker = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage('cross-ok');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'cross', 'src', 'main.ts'),
      `import { runPool } from '../pool.ts';
console.log(JSON.stringify(await runPool()));
`,
    );

    const crossTarget: CompileTarget = {
      name: 'cross',
      type: 'service',
      entrypoint: 'services/cross/src/main.ts',
      workdir: 'services/cross',
      permissions: ['--allow-all'],
    };
    const compileCfg = JSON.stringify({ nodeModulesDir: 'none', minimumDependencyAge: 0 });
    const compiled = await compileTarget(crossTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: compileCfg,
      bundleExternal: [],
      bundleExternalImports: {},
      requireBundle: true,
    });
    assertEquals(compiled.success, true, compiled.error);
    assertEquals(compiled.bundled, true);

    const execOut = await new Deno.Command(compiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      execOut.success,
      true,
      `compiled binary failed: ${new TextDecoder().decode(execOut.stderr)}`,
    );
    assertStringIncludes(new TextDecoder().decode(execOut.stdout), 'cross-ok');

    // Colliding relative specifiers in two directories (including variable-assigned URLs)
    // must skip bundling cleanly and preserve exact per-directory worker resolution when compiled.
    await Deno.mkdir(join(root, 'services', 'col', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'col', 'lib', 'deep', 'nested'), { recursive: true });
    const workerCode = (label: string) =>
      `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;
    await Deno.writeTextFile(join(root, 'services', 'col', 'src', 'worker.ts'), workerCode('src'));
    await Deno.writeTextFile(join(root, 'services', 'col', 'lib', 'worker.ts'), workerCode('lib'));
    await Deno.writeTextFile(
      join(root, 'services', 'col', 'lib', 'pool.ts'),
      `const libWorkerUrl = new URL('./worker.ts', import.meta.url);
export function runLibWorker() {
  const w = new Worker(libWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col', 'lib', 'deep', 'nested', 'bridge.ts'),
      `export { runLibWorker } from '../../pool.ts';\n`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col', 'src', 'main.ts'),
      `import { runLibWorker } from '../lib/deep/nested/bridge.ts';
function runSrcWorker() {
  const srcWorkerUrl = new URL('./worker.ts', import.meta.url);
  const w = new Worker(srcWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
console.log(JSON.stringify([await runSrcWorker(), await runLibWorker()]));
`,
    );

    const colTarget: CompileTarget = {
      name: 'col',
      type: 'service',
      entrypoint: 'services/col/src/main.ts',
      workdir: 'services/col',
      include: ['services/col/src/worker.ts', 'services/col/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const colBundle = await bundleTarget(colTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: compileCfg,
    });
    assert('skip' in colBundle);

    const colCompiled = await compileTarget(colTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: compileCfg,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(colCompiled.success, true, colCompiled.error);
    assertEquals(colCompiled.bundled, false);

    const colBinOut = await new Deno.Command(colCompiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      colBinOut.success,
      true,
      `colliding worker binary failed: ${new TextDecoder().decode(colBinOut.stderr)}`,
    );
    assertEquals(new TextDecoder().decode(colBinOut.stdout).trim(), '["src","lib"]');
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

Deno.test('linux container entrypoint uses comma-delimited DENO_V8_FLAGS in source mode and omits runtime DENO_V8_FLAGS in compiled mode', () => {
  const sourceScript = renderLinuxContainerEntrypoint({
    execArgs: ['deno', 'run', 'src/main.ts'],
    mode: 'source',
    defaultHeapMb: 1024,
    extraV8Flags: ['--expose-gc', '--max-semi-space-size=64'],
  });
  assertStringIncludes(
    sourceScript,
    'CGROUP_V8_FLAG="--max-old-space-size=${HEAP_MB},--expose-gc,--max-semi-space-size=64"',
  );
  assertStringIncludes(sourceScript, 'export DENO_V8_FLAGS="${DENO_V8_FLAGS},${CGROUP_V8_FLAG}"');

  const compiledCfg = buildLinuxContainerRuntimeConfig({
    mode: 'compiled',
    entrypoint: './bin/api',
    containerMemoryMb: 4096,
  });
  assertStringIncludes(compiledCfg.entrypointScript, 'ulimit -Hn');
  assertEquals(compiledCfg.entrypointScript.includes('export DENO_V8_FLAGS='), false);
  assertStringIncludes(compiledCfg.entrypointScript, '--v8-flags');
});

Deno.test('resolveTargetWorkerIncludes is race-free across concurrent scans and compile respects cachedOnly', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-concurrent-' });
  const emptyDenoDir = join(root, 'empty-deno-dir');
  try {
    await Deno.mkdir(emptyDenoDir, { recursive: true });
    const targets: CompileTarget[] = [];
    for (let index = 0; index < 8; index += 1) {
      const workdir = `services/svc-${index}`;
      const srcDir = join(root, workdir, 'src');
      await Deno.mkdir(srcDir, { recursive: true });
      await Deno.writeTextFile(join(srcDir, 'w1.ts'), `self.onmessage = () => {};\n`);
      await Deno.writeTextFile(join(srcDir, 'w2.ts'), `self.onmessage = () => {};\n`);
      await Deno.writeTextFile(
        join(srcDir, 'helper.ts'),
        `export function start2() { return new Worker(new URL('./w2.ts', import.meta.url).href, { type: 'module' }); }\n`,
      );
      await Deno.writeTextFile(
        join(srcDir, 'main.ts'),
        `import { start2 } from './helper.ts';
new Worker(new URL('./w1.ts', import.meta.url).href, { type: 'module' });
start2();
`,
      );
      targets.push({
        name: `svc-${index}`,
        type: 'service',
        entrypoint: `${workdir}/src/main.ts`,
        workdir,
        permissions: ['--allow-all'],
      });
    }

    const discoveredAll = await Promise.all(
      targets.map((target) => resolveTargetWorkerIncludes(root, target)),
    );
    for (let index = 0; index < targets.length; index += 1) {
      assertEquals(discoveredAll[index].sort(), [
        `services/svc-${index}/src/w1.ts`,
        `services/svc-${index}/src/w2.ts`,
      ]);
    }

    // WXDy: cachedOnly skips deno bundle (which lacks --cached-only) and enforces offline deno compile.
    const skipped = await bundleTarget(targets[0], {
      projectRoot: root,
      binDir: join(root, 'bin'),
      cachedOnly: true,
    });
    assert('skip' in skipped);

    const incompatible = await compileTarget(targets[0], {
      projectRoot: root,
      binDir: join(root, 'bin'),
      cachedOnly: true,
      requireBundle: true,
    });
    assertEquals(incompatible.success, false);
    assertStringIncludes(incompatible.error ?? '', 'requireBundle');

    const prevDenoDir = Deno.env.get('DENO_DIR');
    Deno.env.set('DENO_DIR', emptyDenoDir);
    try {
      await Deno.mkdir(join(root, 'services', 'uncached', 'src'), { recursive: true });
      await Deno.writeTextFile(
        join(root, 'services', 'uncached', 'src', 'main.ts'),
        `import { join } from 'jsr:@std/path@1'; console.log(join('a', 'b'));\n`,
      );
      const offlineFail = await compileTarget(
        {
          name: 'uncached',
          type: 'service',
          entrypoint: 'services/uncached/src/main.ts',
          workdir: 'services/uncached',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: root,
          binDir: join(root, 'bin'),
          cachedOnly: true,
        },
      );
      assertEquals(offlineFail.success, false);
      assertEquals(offlineFail.bundled, false);
    } finally {
      if (prevDenoDir === undefined) {
        Deno.env.delete('DENO_DIR');
      } else {
        Deno.env.set('DENO_DIR', prevDenoDir);
      }
    }
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test('bundleTarget rewrites unambiguous cross-directory worker URLs and skips colliding specifiers', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-cross-worker-' });
  try {
    // Unambiguous: src/main.ts imports ../pool.ts which spawns ./worker.ts at service root.
    await Deno.mkdir(join(root, 'services', 'cross', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'bin'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ nodeModulesDir: 'none' }),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'cross', 'worker.ts'),
      `self.onmessage = (event) => { self.postMessage({ pong: event.data }); };\n`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'cross', 'pool.ts'),
      `export function runPool() {
  const worker = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage('cross-ok');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'cross', 'src', 'main.ts'),
      `import { runPool } from '../pool.ts';
console.log(JSON.stringify(await runPool()));
`,
    );

    const crossTarget: CompileTarget = {
      name: 'cross',
      type: 'service',
      entrypoint: 'services/cross/src/main.ts',
      workdir: 'services/cross',
      permissions: ['--allow-all'],
    };
    const compileCfg = JSON.stringify({ nodeModulesDir: 'none', minimumDependencyAge: 0 });
    const compiled = await compileTarget(crossTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: compileCfg,
      bundleExternal: [],
      bundleExternalImports: {},
      requireBundle: true,
    });
    assertEquals(compiled.success, true, compiled.error);
    assertEquals(compiled.bundled, true);

    const execOut = await new Deno.Command(compiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      execOut.success,
      true,
      `compiled binary failed: ${new TextDecoder().decode(execOut.stderr)}`,
    );
    assertStringIncludes(new TextDecoder().decode(execOut.stdout), 'cross-ok');

    // Colliding relative specifiers in two directories (including variable-assigned URLs)
    // must skip bundling cleanly and preserve exact per-directory worker resolution when compiled.
    await Deno.mkdir(join(root, 'services', 'col', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'col', 'lib', 'deep', 'nested'), { recursive: true });
    const workerCode = (label: string) =>
      `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;
    await Deno.writeTextFile(join(root, 'services', 'col', 'src', 'worker.ts'), workerCode('src'));
    await Deno.writeTextFile(join(root, 'services', 'col', 'lib', 'worker.ts'), workerCode('lib'));
    await Deno.writeTextFile(
      join(root, 'services', 'col', 'lib', 'pool.ts'),
      `const libWorkerUrl = new URL('./worker.ts', import.meta.url);
export function runLibWorker() {
  const w = new Worker(libWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col', 'lib', 'deep', 'nested', 'bridge.ts'),
      `export { runLibWorker } from '../../pool.ts';\n`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col', 'src', 'main.ts'),
      `import { runLibWorker } from '../lib/deep/nested/bridge.ts';
function runSrcWorker() {
  const srcWorkerUrl = new URL('./worker.ts', import.meta.url);
  const w = new Worker(srcWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
console.log(JSON.stringify([await runSrcWorker(), await runLibWorker()]));
`,
    );

    const colTarget: CompileTarget = {
      name: 'col',
      type: 'service',
      entrypoint: 'services/col/src/main.ts',
      workdir: 'services/col',
      include: ['services/col/src/worker.ts', 'services/col/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const colBundle = await bundleTarget(colTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: compileCfg,
    });
    assert('skip' in colBundle);

    const colCompiled = await compileTarget(colTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: compileCfg,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(colCompiled.success, true, colCompiled.error);
    assertEquals(colCompiled.bundled, false);

    const colBinOut = await new Deno.Command(colCompiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      colBinOut.success,
      true,
      `colliding worker binary failed: ${new TextDecoder().decode(colBinOut.stderr)}`,
    );
    assertEquals(new TextDecoder().decode(colBinOut.stdout).trim(), '["src","lib"]');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test('bundleTarget detects worker collisions via Deno import-map aliases, .tsx bridges, and unverified bundle URLs', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-alias-tsx-' });
  const workerSource = (label: string) =>
    `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;
  const mainBody = (importSpec: string) =>
    `import { runLibWorker } from ${JSON.stringify(importSpec)};
function runSrcWorker() {
  const srcWorkerUrl = new URL('./worker.ts', import.meta.url);
  const w = new Worker(srcWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
console.log(JSON.stringify([await runSrcWorker(), await runLibWorker()]));
`;

  try {
    await Deno.mkdir(join(root, 'bin'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ nodeModulesDir: 'none' }),
    );

    // Scenario A: Import-map alias collision (`@lib/bridge.ts` -> `lib/pool.ts`).
    await Deno.mkdir(join(root, 'services', 'col-alias', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'col-alias', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'col-alias', 'src', 'worker.ts'),
      workerSource('src'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-alias', 'lib', 'worker.ts'),
      workerSource('lib'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-alias', 'lib', 'pool.ts'),
      `const libWorkerUrl = new URL('./worker.ts', import.meta.url);
export function runLibWorker() {
  const w = new Worker(libWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-alias', 'lib', 'bridge.ts'),
      `export { runLibWorker } from './pool.ts';\n`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-alias', 'src', 'main.ts'),
      mainBody('@lib/bridge.ts'),
    );

    const aliasCfg = JSON.stringify({
      nodeModulesDir: 'none',
      minimumDependencyAge: 0,
      imports: { '@lib/': './services/col-alias/lib/' },
    });
    const aliasTarget: CompileTarget = {
      name: 'col-alias',
      type: 'service',
      entrypoint: 'services/col-alias/src/main.ts',
      workdir: 'services/col-alias',
      include: ['services/col-alias/src/worker.ts', 'services/col-alias/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const aliasBundle = await bundleTarget(aliasTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: aliasCfg,
    });
    assert('skip' in aliasBundle, 'import-map alias collision must skip bundling');

    const aliasCompiled = await compileTarget(aliasTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: aliasCfg,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(aliasCompiled.success, true, aliasCompiled.error);
    assertEquals(aliasCompiled.bundled, false);
    const aliasBinOut = await new Deno.Command(aliasCompiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      aliasBinOut.success,
      true,
      `alias binary failed: ${new TextDecoder().decode(aliasBinOut.stderr)}`,
    );
    assertEquals(new TextDecoder().decode(aliasBinOut.stdout).trim(), '["src","lib"]');

    // Scenario B: Relative `.tsx` bridge collision.
    await Deno.mkdir(join(root, 'services', 'col-tsx', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'col-tsx', 'lib', 'nested'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'src', 'worker.ts'),
      workerSource('src'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'lib', 'worker.ts'),
      workerSource('lib'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'lib', 'pool.ts'),
      `const libWorkerUrl = new URL('./worker.ts', import.meta.url);
export function runLibWorker() {
  const w = new Worker(libWorkerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'lib', 'nested', 'bridge.tsx'),
      `export const tagTsx = <T,>(value: T): T => value;\nexport { runLibWorker } from '../pool.ts';\n`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'src', 'main.ts'),
      mainBody('../lib/nested/bridge.tsx'),
    );

    const baseCfg = JSON.stringify({ nodeModulesDir: 'none', minimumDependencyAge: 0 });
    const tsxTarget: CompileTarget = {
      name: 'col-tsx',
      type: 'service',
      entrypoint: 'services/col-tsx/src/main.ts',
      workdir: 'services/col-tsx',
      include: ['services/col-tsx/src/worker.ts', 'services/col-tsx/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const tsxBundle = await bundleTarget(tsxTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: baseCfg,
    });
    assert('skip' in tsxBundle, '.tsx bridge collision must skip bundling');

    const tsxCompiled = await compileTarget(tsxTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      compileConfigContent: baseCfg,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(tsxCompiled.success, true, tsxCompiled.error);
    assertEquals(tsxCompiled.bundled, false);
    const tsxBinOut = await new Deno.Command(tsxCompiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      tsxBinOut.success,
      true,
      `.tsx binary failed: ${new TextDecoder().decode(tsxBinOut.stderr)}`,
    );
    assertEquals(new TextDecoder().decode(tsxBinOut.stdout).trim(), '["src","lib"]');

    // Scenario C: Unambiguous import-map + .tsx single worker still bundles and rewrites cleanly.
    await Deno.mkdir(join(root, 'services', 'single-alias', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'single-alias', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'single-alias', 'lib', 'worker.ts'),
      workerSource('lib-only'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'single-alias', 'lib', 'pool.tsx'),
      `export const tagTsx = <T,>(value: T): T => value;
export function runOnlyWorker() {
  const w = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'single-alias', 'src', 'main.ts'),
      `import { runOnlyWorker } from '@lib-only/pool.tsx';
console.log(JSON.stringify(await runOnlyWorker()));
`,
    );

    const singleCfg = JSON.stringify({
      nodeModulesDir: 'none',
      minimumDependencyAge: 0,
      imports: { '@lib-only/': './services/single-alias/lib/' },
    });
    const singleCompiled = await compileTarget(
      {
        name: 'single-alias',
        type: 'service',
        entrypoint: 'services/single-alias/src/main.ts',
        workdir: 'services/single-alias',
        permissions: ['--allow-all'],
      },
      {
        projectRoot: root,
        binDir: join(root, 'bin'),
        compileConfigContent: singleCfg,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(singleCompiled.success, true, singleCompiled.error);
    assertEquals(singleCompiled.bundled, true);
    const singleBinOut = await new Deno.Command(singleCompiled.outputPath, {
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      singleBinOut.success,
      true,
      `single-alias binary failed: ${new TextDecoder().decode(singleBinOut.stderr)}`,
    );
    assertEquals(new TextDecoder().decode(singleBinOut.stdout).trim(), '"lib-only"');

    // Scenario D: Post-bundle count guard skips bundling even when rewrites map is empty.
    const encodedHelper = btoa(
      'export const u = new URL("./worker.ts", import.meta.url).href;',
    );
    await Deno.mkdir(join(root, 'services', 'unverified-url', 'src'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'unverified-url', 'src', 'main.ts'),
      `import { u } from 'data:text/javascript;base64,${encodedHelper}';
console.log(u);
`,
    );
    const unverifiedBundle = await bundleTarget(
      {
        name: 'unverified-url',
        type: 'service',
        entrypoint: 'services/unverified-url/src/main.ts',
        workdir: 'services/unverified-url',
        permissions: ['--allow-all'],
      },
      {
        projectRoot: root,
        binDir: join(root, 'bin'),
        compileConfigContent: baseCfg,
      },
    );
    assert('skip' in unverifiedBundle);
    assertStringIncludes(unverifiedBundle.skip, 'unverified');
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});
