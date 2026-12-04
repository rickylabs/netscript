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
import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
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

Deno.test('deployment buildCompileConfig and sourcemap verification handle aliases, JSX .tsx bridges, comments, dead code, and dynamic import.meta.url safely', async () => {
  const root = await Deno.makeTempDir({ prefix: 'netscript-compile-sourcemap-' });
  const workerSource = (label: string) =>
    `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;
  const runUrlHelper = `function runWorker(workerUrl: URL | string) {
  const w = new Worker(typeof workerUrl === 'string' ? workerUrl : workerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}`;
  const mainBody = (importSpec: string, includeDeadHelper = false) =>
    `import { runLibWorker } from ${JSON.stringify(importSpec)};
${runUrlHelper}
${
      includeDeadHelper
        ? "function unusedHelper() { return new URL('./worker.ts', import.meta.url).href; }"
        : ''
    }
function runSrcWorker() {
  return runWorker(new URL('./worker.ts', import.meta.url));
}
console.log(JSON.stringify([await runSrcWorker(), await runLibWorker()]));
`;
  const runDetachedBinary = async (
    binPath: string,
    serviceDir: string,
    label: string,
  ): Promise<string> => {
    const movedDir = `${serviceDir}-moved-aside`;
    await Deno.rename(serviceDir, movedDir);
    try {
      const out = await new Deno.Command(binPath, {
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        out.success,
        true,
        `${label} binary failed: ${new TextDecoder().decode(out.stderr)}`,
      );
      return new TextDecoder().decode(out.stdout).trim();
    } finally {
      await Deno.rename(movedDir, serviceDir).catch(() => {});
    }
  };

  try {
    await Deno.mkdir(join(root, 'bin'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({
        nodeModulesDir: 'none',
        imports: {
          '@lib/': './services/col-alias/lib/',
          '@lib-only/': './services/single-alias/lib/',
          '@gen-only/': './.generated/lib/',
        },
        compilerOptions: {
          jsx: 'react',
          jsxFactory: 'h',
        },
      }),
    );

    // Scenario A: Root deno.json `@lib/` alias collision built via deployment `buildCompileConfig`.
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
      `${runUrlHelper}
const libWorkerUrl = new URL('./worker.ts', import.meta.url);
export function runLibWorker() {
  return runWorker(libWorkerUrl);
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
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert(
      'skip' in aliasBundle,
      'deployment buildCompileConfig alias collision must skip bundling',
    );

    const aliasCompiled = await compileTarget(aliasTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(aliasCompiled.success, true, aliasCompiled.error);
    assertEquals(aliasCompiled.bundled, false);
    assertEquals(
      await runDetachedBinary(
        aliasCompiled.outputPath,
        join(root, 'services', 'col-alias'),
        'col-alias',
      ),
      '["src","lib"]',
    );

    // Scenario B: Relative `.tsx` JSX-evaluating bridge collision via deployment `buildCompileConfig`.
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
      `${runUrlHelper}
const libWorkerUrl = new URL('./worker.ts', import.meta.url);
export function runLibWorker() {
  return runWorker(libWorkerUrl);
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'lib', 'nested', 'bridge.tsx'),
      `import { runLibWorker as innerRun } from '../pool.ts';
const h = (
  component: () => { tag: string },
  _props: Record<string, unknown> | null,
) => component();
const Tag = () => ({ tag: 'span' });
const tagNode = <Tag />;
export async function runLibWorker() {
  if (tagNode.tag !== 'span') throw new Error('unexpected JSX tag');
  return await innerRun();
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'col-tsx', 'src', 'main.ts'),
      mainBody('../lib/nested/bridge.tsx'),
    );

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
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert('skip' in tsxBundle, '.tsx JSX bridge collision must skip bundling');

    const tsxCompiled = await compileTarget(tsxTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(tsxCompiled.success, true, tsxCompiled.error);
    assertEquals(tsxCompiled.bundled, false);
    assertEquals(
      await runDetachedBinary(tsxCompiled.outputPath, join(root, 'services', 'col-tsx'), 'col-tsx'),
      '["src","lib"]',
    );

    // Scenario C: Unambiguous `@lib-only/` + `.tsx` JSX single worker bundles and runs detached.
    await Deno.mkdir(join(root, 'services', 'single-alias', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'single-alias', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'single-alias', 'lib', 'worker.ts'),
      workerSource('lib-only'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'single-alias', 'lib', 'pool.tsx'),
      `const h = (
  component: () => { tag: string },
  _props: Record<string, unknown> | null,
) => component();
const Marker = () => ({ tag: 'section' });
const jsxMarker = <Marker />;
export function runOnlyWorker() {
  if (jsxMarker.tag !== 'section') throw new Error('unexpected JSX marker');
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
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(singleCompiled.success, true, singleCompiled.error);
    assertEquals(singleCompiled.bundled, true);
    assertEquals(
      await runDetachedBinary(
        singleCompiled.outputPath,
        join(root, 'services', 'single-alias'),
        'single-alias',
      ),
      '"lib-only"',
    );

    // Scenario D: Dead helper in `src` + inline block comment in `lib` must not fool bundler.
    await Deno.mkdir(join(root, 'services', 'comment-dead', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'comment-dead', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'comment-dead', 'src', 'worker.ts'),
      workerSource('src'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'comment-dead', 'lib', 'worker.ts'),
      workerSource('lib'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'comment-dead', 'lib', 'pool.ts'),
      `${runUrlHelper}
const libWorkerUrl = new URL(/* relative to this module */ './worker.ts', import.meta.url);
export function runLibWorker() {
  return runWorker(libWorkerUrl);
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'comment-dead', 'src', 'main.ts'),
      mainBody('../lib/pool.ts', true),
    );

    const commentDeadTarget: CompileTarget = {
      name: 'comment-dead',
      type: 'service',
      entrypoint: 'services/comment-dead/src/main.ts',
      workdir: 'services/comment-dead',
      include: ['services/comment-dead/src/worker.ts', 'services/comment-dead/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const commentDeadBundle = await bundleTarget(commentDeadTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert('skip' in commentDeadBundle, 'comment + dead helper collision must skip bundling');

    const commentDeadCompiled = await compileTarget(commentDeadTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(commentDeadCompiled.success, true, commentDeadCompiled.error);
    assertEquals(commentDeadCompiled.bundled, false);
    assertEquals(
      await runDetachedBinary(
        commentDeadCompiled.outputPath,
        join(root, 'services', 'comment-dead'),
        'comment-dead',
      ),
      '["src","lib"]',
    );

    // Scenario E: Dynamic cross-directory `new URL(rel, import.meta.url)` is caught via sourcemap.
    await Deno.mkdir(join(root, 'services', 'dynamic-meta', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'dynamic-meta', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'dynamic-meta', 'src', 'worker.ts'),
      workerSource('src'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'dynamic-meta', 'lib', 'worker.ts'),
      workerSource('lib'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'dynamic-meta', 'lib', 'pool.ts'),
      `${runUrlHelper}
export function runLibWorker() {
  const rel = './worker.ts';
  return runWorker(new URL(rel, import.meta.url));
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'dynamic-meta', 'src', 'main.ts'),
      mainBody('../lib/pool.ts'),
    );

    const dynamicMetaTarget: CompileTarget = {
      name: 'dynamic-meta',
      type: 'service',
      entrypoint: 'services/dynamic-meta/src/main.ts',
      workdir: 'services/dynamic-meta',
      include: ['services/dynamic-meta/src/worker.ts', 'services/dynamic-meta/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const dynamicMetaBundle = await bundleTarget(dynamicMetaTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert('skip' in dynamicMetaBundle, 'cross-directory dynamic import.meta.url must skip');
    assertStringIncludes(dynamicMetaBundle.skip, 'import.meta');

    const dynamicMetaCompiled = await compileTarget(dynamicMetaTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(dynamicMetaCompiled.success, true, dynamicMetaCompiled.error);
    assertEquals(dynamicMetaCompiled.bundled, false);
    assertEquals(
      await runDetachedBinary(
        dynamicMetaCompiled.outputPath,
        join(root, 'services', 'dynamic-meta'),
        'dynamic-meta',
      ),
      '["src","lib"]',
    );

    // Scenario F: Unverified base64 `data:` module URL skips bundling and leaves no .map behind.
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
        bundleExternal: [],
        bundleExternalImports: {},
      },
    );
    assert('skip' in unverifiedBundle);
    assertStringIncludes(unverifiedBundle.skip, 'unverified');
    const leftoverMap = await Deno.stat(
      join(root, 'services', 'unverified-url', 'src', '.bundle-unverified-url.js.map'),
    ).then(
      () => true,
      () => false,
    );
    assertEquals(leftoverMap, false);

    // Scenario G: Destructured `const { url } = import.meta` across directories skips bundling cleanly.
    await Deno.mkdir(join(root, 'services', 'destructure-meta', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'destructure-meta', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'destructure-meta', 'src', 'worker.ts'),
      workerSource('src'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'destructure-meta', 'lib', 'worker.ts'),
      workerSource('lib'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'destructure-meta', 'lib', 'pool.ts'),
      `${runUrlHelper}
export function runLibWorker() {
  const { url } = import.meta;
  return runWorker(new URL('./worker.ts', url));
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'destructure-meta', 'src', 'main.ts'),
      mainBody('../lib/pool.ts'),
    );
    const destructureTarget: CompileTarget = {
      name: 'destructure-meta',
      type: 'service',
      entrypoint: 'services/destructure-meta/src/main.ts',
      workdir: 'services/destructure-meta',
      include: [
        'services/destructure-meta/src/worker.ts',
        'services/destructure-meta/lib/worker.ts',
      ],
      permissions: ['--allow-all'],
    };
    const destructureBundle = await bundleTarget(destructureTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert('skip' in destructureBundle, 'destructured cross-dir import.meta must skip bundling');
    assertStringIncludes(destructureBundle.skip, 'import.meta');

    const destructureCompiled = await compileTarget(destructureTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(destructureCompiled.success, true, destructureCompiled.error);
    assertEquals(destructureCompiled.bundled, false);
    assertEquals(
      await runDetachedBinary(
        destructureCompiled.outputPath,
        join(root, 'services', 'destructure-meta'),
        'destructure-meta',
      ),
      '["src","lib"]',
    );

    // Scenario H: Ordinary string and template data matching `new URL(...)` is never rewritten.
    await Deno.mkdir(join(root, 'services', 'string-literal', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'string-literal', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'string-literal', 'lib', 'worker.ts'),
      workerSource('lib-only'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'string-literal', 'lib', 'pool.ts'),
      `export function quotedExample() {
  return "new URL('./worker.ts', import.meta.url)";
}
export function templateExample() {
  return \`new URL('./worker.ts', import.meta.url)\`;
}
export function runRealWorker() {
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
      join(root, 'services', 'string-literal', 'src', 'main.ts'),
      `import { quotedExample, runRealWorker, templateExample } from '../lib/pool.ts';
console.log(JSON.stringify([quotedExample(), templateExample(), await runRealWorker()]));
`,
    );
    const stringLiteralCompiled = await compileTarget(
      {
        name: 'string-literal',
        type: 'service',
        entrypoint: 'services/string-literal/src/main.ts',
        workdir: 'services/string-literal',
        permissions: ['--allow-all'],
      },
      {
        projectRoot: root,
        binDir: join(root, 'bin'),
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(stringLiteralCompiled.success, true, stringLiteralCompiled.error);
    assertEquals(stringLiteralCompiled.bundled, true);
    assertEquals(
      await runDetachedBinary(
        stringLiteralCompiled.outputPath,
        join(root, 'services', 'string-literal'),
        'string-literal',
      ),
      '["new URL(\'./worker.ts\', import.meta.url)","new URL(\'./worker.ts\', import.meta.url)","lib-only"]',
    );

    // Scenario I: Root dot-prefixed alias `./.generated/lib/` preserves `./` in deployment config.
    await Deno.mkdir(join(root, '.generated', 'lib'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'dot-alias', 'src'), { recursive: true });
    await Deno.writeTextFile(
      join(root, '.generated', 'lib', 'worker.ts'),
      workerSource('dot-only'),
    );
    await Deno.writeTextFile(
      join(root, '.generated', 'lib', 'pool.tsx'),
      `const h = (
  component: () => { tag: string },
  _props: Record<string, unknown> | null,
) => component();
const Badge = () => ({ tag: 'dot' });
const badge = <Badge />;
export function runDotWorker() {
  if (badge.tag !== 'dot') throw new Error('unexpected JSX dot tag');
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
      join(root, 'services', 'dot-alias', 'src', 'main.ts'),
      `import { runDotWorker } from '@gen-only/pool.tsx';
console.log(JSON.stringify(await runDotWorker()));
`,
    );
    const dotCompiled = await compileTarget(
      {
        name: 'dot-alias',
        type: 'service',
        entrypoint: 'services/dot-alias/src/main.ts',
        workdir: 'services/dot-alias',
        permissions: ['--allow-all'],
      },
      {
        projectRoot: root,
        binDir: join(root, 'bin'),
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(dotCompiled.success, true, dotCompiled.error);
    assertEquals(dotCompiled.bundled, true);
    const movedGenDir = join(root, '.generated-moved-aside');
    await Deno.rename(join(root, '.generated'), movedGenDir);
    try {
      assertEquals(
        await runDetachedBinary(
          dotCompiled.outputPath,
          join(root, 'services', 'dot-alias'),
          'dot-alias',
        ),
        '"dot-only"',
      );
    } finally {
      await Deno.rename(movedGenDir, join(root, '.generated')).catch(() => {});
    }

    // Scenario J: Fragment/query/empty/relative-file URL base in `lib/pool.ts` preserves ownership.
    await Deno.mkdir(join(root, 'services', 'fragment-meta', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'fragment-meta', 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'fragment-meta', 'src', 'worker.ts'),
      workerSource('src'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'fragment-meta', 'lib', 'worker.ts'),
      workerSource('lib'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'fragment-meta', 'lib', 'pool.ts'),
      `${runUrlHelper}
const moduleUrl = new URL('#worker', import.meta.url);
export function runLibWorker() {
  return runWorker(new URL('./worker.ts', moduleUrl));
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'fragment-meta', 'src', 'main.ts'),
      mainBody('../lib/pool.ts'),
    );

    const fragmentTarget: CompileTarget = {
      name: 'fragment-meta',
      type: 'service',
      entrypoint: 'services/fragment-meta/src/main.ts',
      workdir: 'services/fragment-meta',
      include: ['services/fragment-meta/src/worker.ts', 'services/fragment-meta/lib/worker.ts'],
      permissions: ['--allow-all'],
    };
    const fragmentBundle = await bundleTarget(fragmentTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert('skip' in fragmentBundle, 'fragment-only import.meta.url in subdirectory must skip');
    assertStringIncludes(fragmentBundle.skip, 'import.meta');

    const fragmentCompiled = await compileTarget(fragmentTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(fragmentCompiled.success, true, fragmentCompiled.error);
    assertEquals(fragmentCompiled.bundled, false);
    assertEquals(
      await runDetachedBinary(
        fragmentCompiled.outputPath,
        join(root, 'services', 'fragment-meta'),
        'fragment-meta',
      ),
      '["src","lib"]',
    );

    const fragmentRequired = await compileTarget(fragmentTarget, {
      projectRoot: root,
      binDir: join(root, 'bin'),
      bundleExternal: [],
      bundleExternalImports: {},
      requireBundle: true,
    });
    assertEquals(fragmentRequired.success, false);
    assertEquals(fragmentRequired.bundled, false);
    assertStringIncludes(fragmentRequired.error ?? '', 'Bundle required but skipped');
    const fragmentTempCfgExists = await Deno.stat(join(root, '.compile-fragment-meta.json')).then(
      () => true,
      () => false,
    );
    assertEquals(fragmentTempCfgExists, false);

    for (
      const [suffix, specExpr] of [
        ['query', "'?v=1'"],
        ['empty', "''"],
        ['file', "'file:./worker.ts'"],
      ] as const
    ) {
      await Deno.writeTextFile(
        join(root, 'services', 'fragment-meta', 'lib', 'pool.ts'),
        `${runUrlHelper}
const moduleUrl = new URL(${specExpr}, import.meta.url);
export function runLibWorker() {
  return runWorker(new URL('./worker.ts', moduleUrl));
}
`,
      );
      const subBundle = await bundleTarget(fragmentTarget, {
        projectRoot: root,
        binDir: join(root, 'bin'),
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assert('skip' in subBundle, `cross-directory ${suffix} import.meta.url must skip`);
      assertStringIncludes(subBundle.skip, 'import.meta');
    }

    // Scenario K: URL-shaped string/template literals in `.tsx` do not trigger false collision.
    await Deno.mkdir(join(root, 'services', 'tsx-strings', 'src'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'tsx-strings', 'lib'), { recursive: true });
    await Deno.mkdir(join(root, 'services', 'tsx-strings', 'display'), { recursive: true });
    await Deno.writeTextFile(
      join(root, 'services', 'tsx-strings', 'lib', 'worker.ts'),
      workerSource('lib-only'),
    );
    await Deno.writeTextFile(
      join(root, 'services', 'tsx-strings', 'lib', 'pool.ts'),
      `export function runRealWorker() {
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
      join(root, 'services', 'tsx-strings', 'display', 'examples.tsx'),
      `const h = (
  component: () => { tag: string },
  _props: Record<string, unknown> | null,
) => component();
const Badge = () => ({ tag: 'tsx' });
const badge = <Badge />;
export function quotedTsxExample() {
  if (badge.tag !== 'tsx') throw new Error('unexpected JSX tag');
  return "new URL('./worker.ts', import.meta.url)";
}
export function templateTsxExample() {
  return \`new URL('./worker.ts', import.meta.url)\`;
}
`,
    );
    await Deno.writeTextFile(
      join(root, 'services', 'tsx-strings', 'src', 'main.ts'),
      `import { quotedTsxExample, templateTsxExample } from '../display/examples.tsx';
import { runRealWorker } from '../lib/pool.ts';
console.log(JSON.stringify([quotedTsxExample(), templateTsxExample(), await runRealWorker()]));
`,
    );

    const tsxStringsCompiled = await compileTarget(
      {
        name: 'tsx-strings',
        type: 'service',
        entrypoint: 'services/tsx-strings/src/main.ts',
        workdir: 'services/tsx-strings',
        permissions: ['--allow-all'],
      },
      {
        projectRoot: root,
        binDir: join(root, 'bin'),
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(tsxStringsCompiled.success, true, tsxStringsCompiled.error);
    assertEquals(tsxStringsCompiled.bundled, true);
    assertEquals(
      await runDetachedBinary(
        tsxStringsCompiled.outputPath,
        join(root, 'services', 'tsx-strings'),
        'tsx-strings',
      ),
      '["new URL(\'./worker.ts\', import.meta.url)","new URL(\'./worker.ts\', import.meta.url)","lib-only"]',
    );
  } finally {
    await Deno.remove(root, { recursive: true }).catch(() => {});
  }
});

Deno.test('deployment compiler guards same-dir filename-sensitive import.meta, template worker literals, and percent-encoded worker paths', async () => {
  const outer = await Deno.makeTempDir({ prefix: 'netscript-compile-r10-' });
  const projectRoot = join(outer, 'project');
  const movedProjectRoot = join(outer, 'project-moved-aside');
  const binDir = join(outer, 'bin');

  const workerSource = (label: string) =>
    `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;
  const runUrlHelper = `function runWorker(workerUrl: URL | string) {
  const w = new Worker(typeof workerUrl === 'string' ? workerUrl : workerUrl.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}`;

  const runDetachedFromMovedProject = async (binPath: string, label: string): Promise<string> => {
    await Deno.rename(projectRoot, movedProjectRoot);
    try {
      const out = await new Deno.Command(binPath, {
        cwd: binDir,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        out.success,
        true,
        `${label} detached binary failed: ${new TextDecoder().decode(out.stderr)}`,
      );
      return new TextDecoder().decode(out.stdout).trim();
    } finally {
      await Deno.rename(movedProjectRoot, projectRoot).catch(() => {});
    }
  };

  try {
    await Deno.mkdir(projectRoot, { recursive: true });
    await Deno.mkdir(binDir, { recursive: true });
    await Deno.writeTextFile(
      join(projectRoot, 'deno.json'),
      JSON.stringify({ nodeModulesDir: 'none' }, null, 2),
    );

    // 1. Same-directory `#worker` URL base changes filename in `.bundle-*.js`; must skip bundling cleanly.
    const sameDirDir = join(projectRoot, 'services', 'same-dir-fragment-meta', 'src');
    await Deno.mkdir(sameDirDir, { recursive: true });
    await Deno.writeTextFile(join(sameDirDir, 'worker.ts'), workerSource('src'));
    await Deno.writeTextFile(join(sameDirDir, 'pool.worker.ts'), workerSource('pool-sibling'));
    await Deno.writeTextFile(
      join(sameDirDir, 'pool.ts'),
      `${runUrlHelper}
const moduleUrl = new URL('#worker', import.meta.url);
export function runPoolWorker() {
  const siblingUrl = new URL(moduleUrl.href.replace(/\\.ts(?:#.*)?$/, '.worker.ts'));
  return runWorker(siblingUrl);
}
`,
    );
    await Deno.writeTextFile(
      join(sameDirDir, 'main.ts'),
      `import { runPoolWorker } from './pool.ts';
${runUrlHelper}
function runSrcWorker() {
  return runWorker(new URL('./worker.ts', import.meta.url));
}
console.log(JSON.stringify([await runSrcWorker(), await runPoolWorker()]));
`,
    );

    const sameDirTarget: CompileTarget = {
      name: 'same-dir-fragment-meta',
      type: 'service',
      entrypoint: 'services/same-dir-fragment-meta/src/main.ts',
      workdir: 'services/same-dir-fragment-meta',
      include: [
        'services/same-dir-fragment-meta/src/worker.ts',
        'services/same-dir-fragment-meta/src/pool.worker.ts',
      ],
      permissions: ['--allow-all'],
    };
    const sameDirBundle = await bundleTarget(sameDirTarget, {
      projectRoot,
      binDir,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assert('skip' in sameDirBundle, 'same-directory fragment import.meta.url must skip bundling');
    assertStringIncludes(sameDirBundle.skip, 'import.meta');

    const sameDirCompiled = await compileTarget(sameDirTarget, {
      projectRoot,
      binDir,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(sameDirCompiled.success, true, sameDirCompiled.error);
    assertEquals(sameDirCompiled.bundled, false);
    assertEquals(
      await runDetachedFromMovedProject(sameDirCompiled.outputPath, 'same-dir-fragment-meta'),
      '["src","pool-sibling"]',
    );

    const sameDirRequired = await compileTarget(sameDirTarget, {
      projectRoot,
      binDir,
      bundleExternal: [],
      bundleExternalImports: {},
      requireBundle: true,
    });
    assertEquals(sameDirRequired.success, false);
    assertEquals(sameDirRequired.bundled, false);
    assertStringIncludes(sameDirRequired.error ?? '', 'Bundle required but skipped');

    // 2. Same-directory `import.meta.dirname` remains valid when bundled into `src/.bundle-*.js`.
    const dirnameDir = join(projectRoot, 'services', 'same-dir-dirname-meta', 'src');
    await Deno.mkdir(dirnameDir, { recursive: true });
    await Deno.writeTextFile(join(dirnameDir, 'worker.ts'), workerSource('dirname-ok'));
    await Deno.writeTextFile(
      join(dirnameDir, 'main.ts'),
      `const dirBase = (import.meta.dirname ?? '').split(/[\\\\/]/).at(-1) ?? '';
const w = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
const reply = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify([dirBase, reply]));
`,
    );

    const dirnameCompiled = await compileTarget(
      {
        name: 'same-dir-dirname-meta',
        type: 'service',
        entrypoint: 'services/same-dir-dirname-meta/src/main.ts',
        workdir: 'services/same-dir-dirname-meta',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(dirnameCompiled.success, true, dirnameCompiled.error);
    assertEquals(dirnameCompiled.bundled, true);
    assertEquals(
      dirnameCompiled.includedPaths?.includes('services/same-dir-dirname-meta/src/worker.ts'),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(dirnameCompiled.outputPath, 'same-dir-dirname-meta'),
      '["src","dirname-ok"]',
    );

    // 3. Static template-literal worker discovery succeeds without false `.tsx` string-literal includes.
    const tplRoot = join(projectRoot, 'services', 'template-worker');
    await Deno.mkdir(join(tplRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(tplRoot, 'lib'), { recursive: true });
    await Deno.mkdir(join(tplRoot, 'display'), { recursive: true });
    await Deno.writeTextFile(join(tplRoot, 'lib', 'worker.ts'), workerSource('lib-template'));
    await Deno.writeTextFile(join(tplRoot, 'display', 'worker.ts'), workerSource('wrong-display'));
    await Deno.writeTextFile(
      join(tplRoot, 'lib', 'pool.ts'),
      `export function runTemplateWorker() {
  const w = new Worker(new URL(\`./worker.ts\`, import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(tplRoot, 'display', 'examples.tsx'),
      `/** @jsx h */
const h = (tag: string, _props: Record<string, unknown> | null, ...children: string[]) =>
  \`<\${tag}>\${children.join('')}</\${tag}>\`;
const Badge = <div><strong>demo</strong></div>;
export function quotedWorkerExample() {
  if (!Badge.includes('demo')) throw new Error('unexpected JSX markup');
  return "new Worker(new URL('./worker.ts', import.meta.url))";
}
export function templateWorkerExample() {
  return \`new Worker(new URL('./worker.ts', import.meta.url))\`;
}
`,
    );
    await Deno.writeTextFile(
      join(tplRoot, 'src', 'main.ts'),
      `import { quotedWorkerExample, templateWorkerExample } from '../display/examples.tsx';
import { runTemplateWorker } from '../lib/pool.ts';
console.log(JSON.stringify([quotedWorkerExample(), templateWorkerExample(), await runTemplateWorker()]));
`,
    );

    const templateCompiled = await compileTarget(
      {
        name: 'template-worker',
        type: 'service',
        entrypoint: 'services/template-worker/src/main.ts',
        workdir: 'services/template-worker',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(templateCompiled.success, true, templateCompiled.error);
    assertEquals(templateCompiled.bundled, true);
    assertEquals(
      templateCompiled.includedPaths?.includes('services/template-worker/lib/worker.ts'),
      true,
    );
    assertEquals(
      templateCompiled.includedPaths?.includes('services/template-worker/display/worker.ts'),
      false,
    );
    assertEquals(
      await runDetachedFromMovedProject(templateCompiled.outputPath, 'template-worker'),
      '["new Worker(new URL(\'./worker.ts\', import.meta.url))","new Worker(new URL(\'./worker.ts\', import.meta.url))","lib-template"]',
    );

    // 4. Percent-encoded worker spec resolves via WHATWG URL in direct fallback without explicit include.
    const pctRoot = join(projectRoot, 'services', 'percent-encoded-worker');
    await Deno.mkdir(join(pctRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(pctRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(pctRoot, 'lib', 'worker file.ts'),
      workerSource('percent-space'),
    );
    await Deno.writeTextFile(
      join(pctRoot, 'lib', 'pool.ts'),
      `export function runSpaceWorker() {
  const w = new Worker(new URL('./worker%20file.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(pctRoot, 'src', 'main.ts'),
      `import { runSpaceWorker } from '../lib/pool.ts';
console.log(JSON.stringify(await runSpaceWorker()));
`,
    );

    const percentCompiled = await compileTarget(
      {
        name: 'percent-encoded-worker',
        type: 'service',
        entrypoint: 'services/percent-encoded-worker/src/main.ts',
        workdir: 'services/percent-encoded-worker',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
      },
    );
    assertEquals(percentCompiled.success, true, percentCompiled.error);
    assertEquals(percentCompiled.bundled, false);
    assertEquals(
      percentCompiled.includedPaths?.includes('services/percent-encoded-worker/lib/worker file.ts'),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(percentCompiled.outputPath, 'percent-encoded-worker'),
      '"percent-space"',
    );
  } finally {
    await Deno.remove(outer, { recursive: true }).catch(() => {});
  }
});

Deno.test('deployment compiler handles JSX text apostrophes/URLs/code blocks and transitive nested workers', async () => {
  const outer = await Deno.makeTempDir({ prefix: 'netscript-compile-r11-' });
  const projectRoot = join(outer, 'project');
  const movedProjectRoot = join(outer, 'project-moved-aside');
  const binDir = join(outer, 'bin');

  const leafWorkerSource = (label: string) =>
    `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;

  const relayWorkerSource = (importOrDirectCode: string) =>
    `${importOrDirectCode}
self.onmessage = async () => {
  try {
    const val = await spawnChild();
    self.postMessage(val);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`;

  const runDetachedFromMovedProject = async (binPath: string, label: string): Promise<string> => {
    await Deno.rename(projectRoot, movedProjectRoot);
    try {
      const out = await new Deno.Command(binPath, {
        cwd: binDir,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        out.success,
        true,
        `${label} detached binary failed: ${new TextDecoder().decode(out.stderr)}`,
      );
      return new TextDecoder().decode(out.stdout).trim();
    } finally {
      await Deno.rename(movedProjectRoot, projectRoot).catch(() => {});
    }
  };

  try {
    await Deno.mkdir(projectRoot, { recursive: true });
    await Deno.mkdir(binDir, { recursive: true });
    await Deno.writeTextFile(
      join(projectRoot, 'deno.json'),
      JSON.stringify({ nodeModulesDir: 'none' }, null, 2),
    );

    // 1. JSX child text with apostrophe + URL slash + plain <code> worker example.
    const jsxRoot = join(projectRoot, 'services', 'jsx-text-workers');
    await Deno.mkdir(join(jsxRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(jsxRoot, 'lib'), { recursive: true });
    await Deno.mkdir(join(jsxRoot, 'display'), { recursive: true });
    await Deno.writeTextFile(join(jsxRoot, 'lib', 'worker-a.ts'), leafWorkerSource('worker-a'));
    await Deno.writeTextFile(join(jsxRoot, 'lib', 'worker-b.ts'), leafWorkerSource('worker-b'));
    await Deno.writeTextFile(
      join(jsxRoot, 'display', 'worker.ts'),
      leafWorkerSource('wrong-display'),
    );
    await Deno.writeTextFile(
      join(jsxRoot, 'display', 'view.tsx'),
      `/** @jsx h */
const pending: Promise<unknown>[] = [];
const h = (tag: string, _props: Record<string, unknown> | null, ...children: unknown[]): string =>
  \`<\${tag}>\${children.join('')}</\${tag}>\`;
function trackWorker(w: Worker): string {
  const p = new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  pending.push(p);
  return String(pending.length);
}
export async function renderView() {
  const markup = <div><span>It's ready {trackWorker(new Worker(new URL('../lib/worker-a.ts', import.meta.url).href, { type: 'module' }))}</span><span>https://example.org/ {trackWorker(new Worker(new URL('../lib/worker-b.ts', import.meta.url).href, { type: 'module' }))}</span><code>new Worker(new URL('./worker.ts', import.meta.url))</code></div>;
  const replies = await Promise.all(pending);
  return { markup, replies };
}
`,
    );
    await Deno.writeTextFile(
      join(jsxRoot, 'src', 'main.ts'),
      `import { renderView } from '../display/view.tsx';
console.log(JSON.stringify(await renderView()));
`,
    );

    const jsxCompiled = await compileTarget(
      {
        name: 'jsx-text-workers',
        type: 'service',
        entrypoint: 'services/jsx-text-workers/src/main.ts',
        workdir: 'services/jsx-text-workers',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(jsxCompiled.success, true, jsxCompiled.error);
    assertEquals(jsxCompiled.bundled, true);
    assertEquals(
      jsxCompiled.includedPaths?.includes('services/jsx-text-workers/lib/worker-a.ts'),
      true,
    );
    assertEquals(
      jsxCompiled.includedPaths?.includes('services/jsx-text-workers/lib/worker-b.ts'),
      true,
    );
    assertEquals(
      jsxCompiled.includedPaths?.includes('services/jsx-text-workers/display/worker.ts'),
      false,
    );
    assertEquals(
      await runDetachedFromMovedProject(jsxCompiled.outputPath, 'jsx-text-workers'),
      JSON.stringify({
        markup:
          "<div><span>It's ready 1</span><span>https://example.org/ 2</span><code>new Worker(new URL('./worker.ts', import.meta.url))</code></div>",
        replies: ['worker-a', 'worker-b'],
      }),
    );

    // 2. Transitive nested worker discovery through worker -> helper -> leaf worker.
    const nestedRoot = join(projectRoot, 'services', 'nested-workers');
    await Deno.mkdir(join(nestedRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(nestedRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(join(nestedRoot, 'lib', 'leaf.ts'), leafWorkerSource('leaf'));
    await Deno.writeTextFile(
      join(nestedRoot, 'lib', 'spawn-leaf.ts'),
      `export function spawnChild() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(nestedRoot, 'lib', 'worker.ts'),
      relayWorkerSource(`import { spawnChild } from './spawn-leaf.ts';`),
    );
    await Deno.writeTextFile(
      join(nestedRoot, 'src', 'main.ts'),
      `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const nestedCompiled = await compileTarget(
      {
        name: 'nested-workers',
        type: 'service',
        entrypoint: 'services/nested-workers/src/main.ts',
        workdir: 'services/nested-workers',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(nestedCompiled.success, true, nestedCompiled.error);
    assertEquals(nestedCompiled.bundled, true);
    assertEquals(
      nestedCompiled.includedPaths?.includes('services/nested-workers/lib/worker.ts'),
      true,
    );
    assertEquals(
      nestedCompiled.includedPaths?.includes('services/nested-workers/lib/leaf.ts'),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(nestedCompiled.outputPath, 'nested-workers'),
      '"leaf"',
    );

    // 3. Nested `#` filenames handled cleanly by `deno info` (file:// URL) + transitive BFS.
    const hashRoot = join(projectRoot, 'services', 'hash-nested-worker');
    await Deno.mkdir(join(hashRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(hashRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(join(hashRoot, 'lib', 'leaf#2.ts'), leafWorkerSource('hash-leaf'));
    await Deno.writeTextFile(
      join(hashRoot, 'lib', 'worker#1.ts'),
      relayWorkerSource(`function spawnChild() {
  const w = new Worker(new URL('./leaf%232.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}`),
    );
    await Deno.writeTextFile(
      join(hashRoot, 'src', 'main.ts'),
      `const w = new Worker(new URL('../lib/worker%231.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const hashCompiled = await compileTarget(
      {
        name: 'hash-nested-worker',
        type: 'service',
        entrypoint: 'services/hash-nested-worker/src/main.ts',
        workdir: 'services/hash-nested-worker',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
      },
    );
    assertEquals(hashCompiled.success, true, hashCompiled.error);
    assertEquals(hashCompiled.bundled, false);
    assertEquals(
      hashCompiled.includedPaths?.includes('services/hash-nested-worker/lib/worker#1.ts'),
      true,
    );
    assertEquals(
      hashCompiled.includedPaths?.includes('services/hash-nested-worker/lib/leaf#2.ts'),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(hashCompiled.outputPath, 'hash-nested-worker'),
      '"hash-leaf"',
    );

    // 4. Declared `workerEntrypoints` preserves literal `#` filenames across workdir & projectRoot paths.
    const declaredHashRoot = join(projectRoot, 'services', 'declared-hash-worker');
    await Deno.mkdir(join(declaredHashRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(declaredHashRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(declaredHashRoot, 'lib', 'leaf#2.ts'),
      leafWorkerSource('declared-hash-leaf'),
    );
    await Deno.writeTextFile(
      join(declaredHashRoot, 'lib', 'worker#1.ts'),
      relayWorkerSource(`function spawnChild() {
  const w = new Worker(new URL('./leaf%232.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}`),
    );
    await Deno.writeTextFile(
      join(declaredHashRoot, 'src', 'main.ts'),
      `const relWorker = '../lib/worker%231.ts';
const w = new Worker(new URL(relWorker, import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const declaredHashTarget: CompileTarget = {
      name: 'declared-hash-worker',
      type: 'service',
      entrypoint: 'services/declared-hash-worker/src/main.ts',
      workdir: 'services/declared-hash-worker',
      workerEntrypoints: ['lib/worker#1.ts'],
      permissions: ['--allow-all'],
    };
    assertEquals(
      await resolveTargetWorkerIncludes(projectRoot, {
        ...declaredHashTarget,
        workerEntrypoints: ['services/declared-hash-worker/lib/worker#1.ts'],
      }),
      [
        'services/declared-hash-worker/lib/worker#1.ts',
        'services/declared-hash-worker/lib/leaf#2.ts',
      ],
    );

    const declaredHashCompiled = await compileTarget(declaredHashTarget, {
      projectRoot,
      binDir,
      bundleExternal: [],
      bundleExternalImports: {},
    });
    assertEquals(declaredHashCompiled.success, true, declaredHashCompiled.error);
    assertEquals(
      declaredHashCompiled.includedPaths?.includes('services/declared-hash-worker/lib/worker#1.ts'),
      true,
    );
    assertEquals(
      declaredHashCompiled.includedPaths?.includes('services/declared-hash-worker/lib/leaf#2.ts'),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(declaredHashCompiled.outputPath, 'declared-hash-worker'),
      '"declared-hash-leaf"',
    );

    // 5. Directory `include` scans files inside included folders for nested child workers outside them.
    const dirIncludeRoot = join(projectRoot, 'services', 'dir-include-worker');
    await Deno.mkdir(join(dirIncludeRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(dirIncludeRoot, 'jobs', 'sub'), { recursive: true });
    await Deno.mkdir(join(dirIncludeRoot, 'outside'), { recursive: true });
    await Deno.writeTextFile(
      join(dirIncludeRoot, 'outside', 'leaf.ts'),
      leafWorkerSource('directory-leaf'),
    );
    await Deno.writeTextFile(
      join(dirIncludeRoot, 'jobs', 'sub', 'parent.ts'),
      relayWorkerSource(`function spawnChild() {
  const w = new Worker(new URL('../../outside/leaf.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}`),
    );
    await Deno.writeTextFile(
      join(dirIncludeRoot, 'src', 'main.ts'),
      `function startDeclaredWorker(url: URL) {
  const w = new Worker(url.href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
const parentUrl = new URL('../jobs/sub/parent.ts', import.meta.url);
console.log(JSON.stringify(await startDeclaredWorker(parentUrl)));
`,
    );

    const dirIncludeCompiled = await compileTarget(
      {
        name: 'dir-include-worker',
        type: 'service',
        entrypoint: 'services/dir-include-worker/src/main.ts',
        workdir: 'services/dir-include-worker',
        include: ['services/dir-include-worker/jobs'],
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(dirIncludeCompiled.success, true, dirIncludeCompiled.error);
    assertEquals(dirIncludeCompiled.bundled, true);
    assertEquals(
      dirIncludeCompiled.includedPaths?.includes('services/dir-include-worker/jobs'),
      true,
    );
    assertEquals(
      dirIncludeCompiled.includedPaths?.includes('services/dir-include-worker/outside/leaf.ts'),
      true,
    );
    assertEquals(
      dirIncludeCompiled.includedPaths?.includes('services/dir-include-worker/jobs/sub/parent.ts'),
      false,
    );
    assertEquals(
      await runDetachedFromMovedProject(dirIncludeCompiled.outputPath, 'dir-include-worker'),
      '"directory-leaf"',
    );

    // 6. Include directory with >=2,000 modules never starves entrypoint workers, and scan limit fails closed.
    const largeDirRoot = join(projectRoot, 'services', 'large-include-dir');
    const largeAssetsDir = join(largeDirRoot, 'assets');
    await Deno.mkdir(join(largeDirRoot, 'src'), { recursive: true });
    await Deno.mkdir(largeAssetsDir, { recursive: true });
    for (let batchStart = 0; batchStart < 2_005; batchStart += 100) {
      const batchEnd = Math.min(batchStart + 100, 2_005);
      await Promise.all(
        Array.from(
          { length: batchEnd - batchStart },
          (_, offset) =>
            Deno.writeTextFile(
              join(largeAssetsDir, `f${batchStart + offset}.ts`),
              `export const v = ${batchStart + offset};\n`,
            ),
        ),
      );
    }
    await Deno.writeTextFile(join(largeDirRoot, 'src', 'worker.ts'), leafWorkerSource('src'));
    await Deno.writeTextFile(
      join(largeDirRoot, 'src', 'main.ts'),
      `const w = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const largeDirTarget: CompileTarget = {
      name: 'large-include-dir',
      type: 'service',
      entrypoint: 'services/large-include-dir/src/main.ts',
      workdir: 'services/large-include-dir',
      include: ['services/large-include-dir/assets'],
      permissions: ['--allow-all'],
    };
    const largeDirCompiled = await compileTarget(largeDirTarget, {
      projectRoot,
      binDir,
      bundleExternal: [],
      bundleExternalImports: {},
      requireBundle: true,
    });
    assertEquals(largeDirCompiled.success, true, largeDirCompiled.error);
    assertEquals(largeDirCompiled.bundled, true);
    assertEquals(
      largeDirCompiled.includedPaths?.includes('services/large-include-dir/assets'),
      true,
    );
    assertEquals(
      largeDirCompiled.includedPaths?.includes('services/large-include-dir/src/worker.ts'),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(largeDirCompiled.outputPath, 'large-include-dir'),
      '"src"',
    );
    await assertRejects(
      () =>
        resolveTargetWorkerIncludes(projectRoot, largeDirTarget, undefined, {
          maxScannedModules: 5,
        }),
      Error,
      'scan limit',
    );

    // 7. Unrelated project-root `lib/worker` does not shadow exact service-relative `lib/worker#1.ts`.
    await Deno.mkdir(join(projectRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(join(projectRoot, 'lib', 'worker'), 'unrelated asset\n');
    const shadowedRoot = join(projectRoot, 'services', 'shadowed-hash-worker');
    await Deno.mkdir(join(shadowedRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(shadowedRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(shadowedRoot, 'lib', 'leaf#2.ts'),
      leafWorkerSource('shadow-hash-leaf'),
    );
    await Deno.writeTextFile(
      join(shadowedRoot, 'lib', 'worker#1.ts'),
      relayWorkerSource(`function spawnChild() {
  const w = new Worker(new URL('./leaf%232.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}`),
    );
    await Deno.writeTextFile(
      join(shadowedRoot, 'src', 'main.ts'),
      `const relWorker = '../lib/worker%231.ts';
const w = new Worker(new URL(relWorker, import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const shadowedCompiled = await compileTarget(
      {
        name: 'shadowed-hash-worker',
        type: 'service',
        entrypoint: 'services/shadowed-hash-worker/src/main.ts',
        workdir: 'services/shadowed-hash-worker',
        workerEntrypoints: ['lib/worker#1.ts'],
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
      },
    );
    assertEquals(shadowedCompiled.success, true, shadowedCompiled.error);
    assertEquals(
      shadowedCompiled.includedPaths?.includes('services/shadowed-hash-worker/lib/worker#1.ts'),
      true,
    );
    assertEquals(
      shadowedCompiled.includedPaths?.includes('services/shadowed-hash-worker/lib/leaf#2.ts'),
      true,
    );
    assertEquals(shadowedCompiled.includedPaths?.includes('lib/worker'), false);
    assertEquals(
      await runDetachedFromMovedProject(shadowedCompiled.outputPath, 'shadowed-hash-worker'),
      '"shadow-hash-leaf"',
    );

    // 8. Scan limit counts each distinct module exactly once across queues.
    const exactLimitRoot = join(projectRoot, 'services', 'exact-limit');
    await Deno.mkdir(join(exactLimitRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(exactLimitRoot, 'assets'), { recursive: true });
    await Deno.writeTextFile(join(exactLimitRoot, 'src', 'worker.ts'), leafWorkerSource('exact'));
    await Deno.writeTextFile(
      join(exactLimitRoot, 'src', 'main.ts'),
      `const w = new Worker(new URL('./worker.ts', import.meta.url).href, { type: 'module' });
w.onmessage = () => w.terminate();
`,
    );
    await Promise.all(
      ['a.ts', 'b.ts', 'c.ts'].map((name) =>
        Deno.writeTextFile(join(exactLimitRoot, 'assets', name), 'export const ok = true;\n')
      ),
    );
    const twoModuleTarget: CompileTarget = {
      name: 'exact-limit-two',
      type: 'service',
      entrypoint: 'services/exact-limit/src/main.ts',
      workdir: 'services/exact-limit',
      permissions: ['--allow-all'],
    };
    assertEquals(
      await resolveTargetWorkerIncludes(projectRoot, twoModuleTarget, undefined, {
        maxScannedModules: 2,
      }),
      ['services/exact-limit/src/worker.ts'],
    );
    await assertRejects(
      () =>
        resolveTargetWorkerIncludes(projectRoot, twoModuleTarget, undefined, {
          maxScannedModules: 1,
        }),
      Error,
      'scan limit',
    );
    const fiveModuleTarget: CompileTarget = {
      ...twoModuleTarget,
      name: 'exact-limit-five',
      include: ['services/exact-limit/assets'],
    };
    assertEquals(
      await resolveTargetWorkerIncludes(projectRoot, fiveModuleTarget, undefined, {
        maxScannedModules: 5,
      }),
      ['services/exact-limit/assets', 'services/exact-limit/src/worker.ts'],
    );
    await assertRejects(
      () =>
        resolveTargetWorkerIncludes(projectRoot, fiveModuleTarget, undefined, {
          maxScannedModules: 4,
        }),
      Error,
      'scan limit',
    );

    // 9. Nested worker importing an HTTPS specifier redirected to a local module via import map discovers its leaf.
    await Deno.writeTextFile(
      join(projectRoot, 'deno.json'),
      JSON.stringify(
        {
          nodeModulesDir: 'none',
          imports: {
            'https://example.test/spawn-leaf.ts':
              './services/https-mapped-nested-worker/lib/spawn-leaf.ts',
          },
        },
        null,
        2,
      ),
    );
    const httpsMapRoot = join(projectRoot, 'services', 'https-mapped-nested-worker');
    await Deno.mkdir(join(httpsMapRoot, 'src'), { recursive: true });
    await Deno.mkdir(join(httpsMapRoot, 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(httpsMapRoot, 'lib', 'leaf.ts'),
      leafWorkerSource('https-mapped-leaf'),
    );
    await Deno.writeTextFile(
      join(httpsMapRoot, 'lib', 'spawn-leaf.ts'),
      `export function spawnChild() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(httpsMapRoot, 'lib', 'worker.ts'),
      relayWorkerSource(`import { spawnChild } from 'https://example.test/spawn-leaf.ts';`),
    );
    await Deno.writeTextFile(
      join(httpsMapRoot, 'src', 'main.ts'),
      `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const httpsMappedCompiled = await compileTarget(
      {
        name: 'https-mapped-nested-worker',
        type: 'service',
        entrypoint: 'services/https-mapped-nested-worker/src/main.ts',
        workdir: 'services/https-mapped-nested-worker',
        permissions: ['--allow-all'],
      },
      {
        projectRoot,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(httpsMappedCompiled.success, true, httpsMappedCompiled.error);
    assertEquals(httpsMappedCompiled.bundled, true);
    assertEquals(
      httpsMappedCompiled.includedPaths?.includes(
        'services/https-mapped-nested-worker/lib/worker.ts',
      ),
      true,
    );
    assertEquals(
      httpsMappedCompiled.includedPaths?.includes(
        'services/https-mapped-nested-worker/lib/leaf.ts',
      ),
      true,
    );
    assertEquals(
      await runDetachedFromMovedProject(
        httpsMappedCompiled.outputPath,
        'https-mapped-nested-worker',
      ),
      '"https-mapped-leaf"',
    );
  } finally {
    await Deno.remove(outer, { recursive: true }).catch(() => {});
  }
});

Deno.test('deployment compiler resolves remote intermediaries, enforces cachedOnly worker dependencies, and rebases external import-map keys', async () => {
  const outer = await Deno.makeTempDir({ prefix: 'netscript-compile-r15-' });
  const cacheDir = join(outer, 'deno-dir');
  const binDir = join(outer, 'bin');
  const prevDenoDir = Deno.env.get('DENO_DIR');
  const prevJsrUrl = Deno.env.get('JSR_URL');
  const prevNpmRegistry = Deno.env.get('NPM_CONFIG_REGISTRY');
  const prevTmpDir = Deno.env.get('TMPDIR');

  const leafWorkerSource = (label: string) =>
    `self.onmessage = () => { self.postMessage(${JSON.stringify(label)}); };\n`;

  const relayWorkerSource = (importCode: string) =>
    `${importCode}
self.onmessage = async () => {
  try {
    const val = await spawnChild();
    self.postMessage(val);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`;

  const runDetached = async (
    binPath: string,
    projectDir: string,
    label: string,
  ): Promise<string> => {
    const movedDir = `${projectDir}-moved-aside`;
    await Deno.rename(projectDir, movedDir);
    try {
      const out = await new Deno.Command(binPath, {
        cwd: binDir,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        out.success,
        true,
        `${label} detached binary failed: ${new TextDecoder().decode(out.stderr)}`,
      );
      return new TextDecoder().decode(out.stdout).trim();
    } finally {
      await Deno.rename(movedDir, projectDir).catch(() => {});
    }
  };

  try {
    await Deno.mkdir(cacheDir, { recursive: true });
    await Deno.mkdir(binDir, { recursive: true });
    Deno.env.set('DENO_DIR', cacheDir);

    // 1. Remote HTTP intermediary importing an HTTPS-mapped local helper that spawns a leaf worker.
    let serverHits = 0;
    let dynMidHits = 0;
    let dynNextHits = 0;
    let scopedMidHits = 0;
    let dynMixNpmHits = 0;
    let dynMixJsrHits = 0;
    let jsrHits = 0;
    let settingsJsonHits = 0;
    let jsonMidHits = 0;
    let dynSettingsJsonHits = 0;
    let jsonDynMidHits = 0;
    let bridgeMidHits = 0;
    let neverFetchedTypeHits = 0;
    let doubleMapMidHits = 0;
    let doubleMapNextHits = 0;
    let doubleMapNpmMidHits = 0;
    let dataMidHits = 0;
    let shapeHits = 0;
    let importTypeMidHits = 0;
    let dataFragMidHits = 0;
    let viewGenericTsxHits = 0;
    let viewGenericJsxHits = 0;
    let autoJsxViewHits = 0;
    let noextBadJsHits = 0;
    let noextBadTsHits = 0;
    let noextGoodJsxHits = 0;
    let prefixTxtHits = 0;
    let prefixBinHits = 0;
    let dualTextEsmHits = 0;
    let dataDualTextFirstHits = 0;
    let dataDualEsmFirstHits = 0;
    let trailingSlashHits = 0;
    let dualSharedHits = 0;
    let npmRegistryHits = 0;

    const noextRawJsxBody =
      `function h(...args){return args.length}\nexport const label=<span>ok</span>;\nimport {spawnChild as leaf} from "https://example.test/remote-spawn-leaf.ts";\nexport function spawnChild(){return label ? leaf() : Promise.resolve("");}\n`;

    const dataRemoteUrl = `data:text/javascript;base64,${
      btoa('export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n')
    }`;
    const dataFragRemoteUrl = `data:application/typescript;base64,${
      btoa('export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n')
    }#v1`;

    const jsrWarmModuleSource = `export const jsrTag = "warm-jsr";\n`;
    const jsrWarmModuleDigest = Array.from(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(jsrWarmModuleSource)),
      ),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('');

    const server = Deno.serve({ port: 0, onListen: () => {} }, (req) => {
      const pathname = new URL(req.url).pathname;
      if (pathname === '/mid.ts') {
        serverHits += 1;
        return new Response(
          `export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/dyn-mid.ts') {
        dynMidHits += 1;
        return new Response(
          `export async function spawnChild() {\n  const m = await import("./dyn-next.ts");\n  return m.spawnChild();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/dyn-next.ts') {
        dynNextHits += 1;
        return new Response(
          `export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/scoped-mid.ts') {
        scopedMidHits += 1;
        return new Response(
          `export { spawnChild } from "scoped-helper";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/dyn-mix-npm.ts') {
        dynMixNpmHits += 1;
        return new Response(
          `export async function spawnChild() {\n  const m = await import("./dyn-next.ts");\n  if (Deno.args.includes("__never__")) {\n    await import("npm:netscript-cold-sibling-r17@1.0.0");\n  }\n  return m.spawnChild();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/dyn-mix-jsr.ts') {
        dynMixJsrHits += 1;
        return new Response(
          `export async function spawnChild() {\n  const m = await import("./dyn-next.ts");\n  const pkg = await import("jsr:@netscript-r17/warm@1.0.0");\n  if (pkg.jsrTag !== "warm-jsr") throw new Error("bad jsr tag");\n  return m.spawnChild();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/jsr/@netscript-r17/warm/meta.json') {
        jsrHits += 1;
        return new Response(
          JSON.stringify({
            scope: 'netscript-r17',
            name: 'warm',
            latest: '1.0.0',
            versions: { '1.0.0': {} },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname === '/jsr/@netscript-r17/warm/1.0.0_meta.json') {
        jsrHits += 1;
        return new Response(
          JSON.stringify({
            exports: { '.': './mod.ts' },
            manifest: {
              '/mod.ts': {
                size: jsrWarmModuleSource.length,
                checksum: `sha256-${jsrWarmModuleDigest}`,
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname === '/jsr/@netscript-r17/warm/1.0.0/mod.ts') {
        jsrHits += 1;
        return new Response(jsrWarmModuleSource, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/settings.json') {
        settingsJsonHits += 1;
        return new Response(JSON.stringify({ tag: 'ok' }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (pathname === '/json-mid.ts') {
        jsonMidHits += 1;
        return new Response(
          `import settings from "./settings.json" with { type: "json" };\nimport { spawnChild as baseSpawn } from "./dyn-next.ts";\nexport function spawnChild() {\n  if (settings.tag !== "ok") throw new Error("bad settings");\n  return baseSpawn();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/dyn-settings.json') {
        dynSettingsJsonHits += 1;
        return new Response(JSON.stringify({ tag: 'dyn' }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      if (pathname === '/json-dyn-mid.ts') {
        jsonDynMidHits += 1;
        return new Response(
          `export async function spawnChild() {\n  const settings = await import("./dyn-settings.json", { with: { type: "json" } });\n  if (settings.default.tag !== "dyn") throw new Error("bad dyn settings");\n  const next = await import("./dyn-next.ts");\n  return next.spawnChild();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/never-fetched-type.ts') {
        neverFetchedTypeHits += 1;
        return new Response(`export interface NeverFetched { readonly ok: boolean }\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/bridge-mid.ts') {
        bridgeMidHits += 1;
        return new Response(
          `import type { NeverFetched } from "./never-fetched-type.ts";\nexport type { NeverFetched };\nexport { spawnChild } from "https://example.test/remote-bridge.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/double-map-mid.ts') {
        doubleMapMidHits += 1;
        return new Response(
          `export async function spawnChild() {\n  const m = await import("nested-alias");\n  return m.spawnChild();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/double-map-next.ts') {
        doubleMapNextHits += 1;
        return new Response(
          `export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/double-map-npm-mid.ts') {
        doubleMapNpmMidHits += 1;
        return new Response(
          `export async function spawnChild() {\n  const next = await import("./dyn-next.ts");\n  if (Deno.args.includes("__never__")) {\n    await import("nested-npm");\n  }\n  return next.spawnChild();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/data-mid.ts') {
        dataMidHits += 1;
        return new Response(
          `export { spawnChild } from ${JSON.stringify(dataRemoteUrl)};\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/shape.ts') {
        shapeHits += 1;
        return new Response(`export interface Schema { readonly ok: boolean }\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/import-type-mid.ts') {
        importTypeMidHits += 1;
        return new Response(
          `type Schema = import("./shape.ts").Schema;\ninterface Holder { readonly s: import("./shape.ts").Schema }\nexport type Exposed = Schema | Holder;\nexport { spawnChild } from "./dyn-next.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/data-frag-mid.ts') {
        dataFragMidHits += 1;
        return new Response(
          `export { spawnChild } from ${JSON.stringify(dataFragRemoteUrl)};\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/view-generic.tsx') {
        viewGenericTsxHits += 1;
        return new Response(
          `const h = (_tag: unknown, _props: Record<string, unknown> | null) => ({ tag: 'div' });\nconst node = <div />;\nimport { spawnChild as baseSpawn } from "https://example.test/remote-spawn-leaf.ts";\nexport function spawnChild() {\n  if (node.tag !== 'div') throw new Error('unexpected node');\n  return baseSpawn();\n}\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/view-generic.jsx') {
        viewGenericJsxHits += 1;
        return new Response(
          `const h = (_tag, _props) => ({ tag: 'span' });\nconst node = <span />;\nimport { spawnChild as baseSpawn } from "https://example.test/remote-spawn-leaf.ts";\nexport function spawnChild() {\n  if (node.tag !== 'span') throw new Error('unexpected node');\n  return baseSpawn();\n}\n`,
          { headers: { 'content-type': 'text/javascript' } },
        );
      }
      if (pathname === '/auto-jsx-view.tsx') {
        autoJsxViewHits += 1;
        return new Response(`export function spawnChild() {\n  return <span />;\n}\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/noext-bad-js') {
        noextBadJsHits += 1;
        return new Response(noextRawJsxBody, {
          headers: { 'content-type': 'text/javascript' },
        });
      }
      if (pathname === '/noext-bad-ts') {
        noextBadTsHits += 1;
        return new Response(noextRawJsxBody, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/noext-good-jsx') {
        noextGoodJsxHits += 1;
        return new Response(noextRawJsxBody, {
          headers: { 'content-type': 'text/jsx' },
        });
      }
      if (pathname === '/prefix.txt') {
        prefixTxtHits += 1;
        return new Response('mixed:', {
          headers: { 'content-type': 'text/plain' },
        });
      }
      if (pathname === '/prefix.bin') {
        prefixBinHits += 1;
        return new Response(new TextEncoder().encode('mixed:'), {
          headers: { 'content-type': 'application/octet-stream' },
        });
      }
      if (pathname === '/dual-text-esm.ts') {
        dualTextEsmHits += 1;
        return new Response(
          `export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/data-dual-text-first-mid.ts') {
        dataDualTextFirstHits += 1;
        const origin = new URL(req.url).origin;
        const dataUrl = `data:application/typescript;base64,${
          btoa(
            `import rawSrc from "${origin}/dual-text-esm.ts" with { type: "text" };\nimport { spawnChild as baseSpawn } from "${origin}/dual-text-esm.ts";\nexport function spawnChild() {\n  if (!rawSrc.includes("spawnChild")) throw new Error("missing text");\n  return baseSpawn();\n}\n`,
          )
        }#v1`;
        return new Response(`export { spawnChild } from ${JSON.stringify(dataUrl)};\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/data-dual-esm-first-mid.ts') {
        dataDualEsmFirstHits += 1;
        const origin = new URL(req.url).origin;
        const dataUrl = `data:application/typescript;base64,${
          btoa(
            `import { spawnChild as baseSpawn } from "${origin}/dual-text-esm.ts";\nimport rawSrc from "${origin}/dual-text-esm.ts" with { type: "text" };\nexport function spawnChild() {\n  if (!rawSrc.includes("spawnChild")) throw new Error("missing text");\n  return baseSpawn();\n}\n`,
          )
        }#v1`;
        return new Response(`export { spawnChild } from ${JSON.stringify(dataUrl)};\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/dual-shared.ts') {
        dualSharedHits += 1;
        return new Response(
          `export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/bad-data-tsx-dual-mid.ts') {
        const origin = new URL(req.url).origin;
        const dataUrl = `data:text/tsx;base64,${
          btoa(
            `/** @jsxRuntime precompile */\nimport rawSrc from "${origin}/dual-shared.ts" with { type: "text" };\nimport { spawnChild as baseSpawn } from "${origin}/dual-shared.ts";\nexport function spawnChild() {\n  const node = <span />;\n  if (!node || !rawSrc.includes("spawnChild")) throw new Error("missing text");\n  return baseSpawn();\n}\n`,
          )
        }#v1`;
        return new Response(`export { spawnChild } from ${JSON.stringify(dataUrl)};\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/bad-data-jsx-esm-mid.ts') {
        const origin = new URL(req.url).origin;
        const dataUrl = `data:text/jsx;base64,${
          btoa(
            `/** @jsxRuntime precompile */\nimport { spawnChild as baseSpawn } from "${origin}/dual-shared.ts";\nexport function spawnChild() {\n  const node = <span />;\n  return node ? baseSpawn() : "";\n}\n`,
          )
        }#v1`;
        return new Response(`export { spawnChild } from ${JSON.stringify(dataUrl)};\n`, {
          headers: { 'content-type': 'application/typescript' },
        });
      }
      if (pathname === '/bad-remote-jsx-mid.tsx') {
        return new Response(
          `/** @jsxRuntime precompile */\nexport { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\nexport const node = <span />;\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname === '/trailing-slash-helper/') {
        trailingSlashHits += 1;
        return new Response(
          `export const slashTag = 'slash';\n`,
          { headers: { 'content-type': 'application/typescript' } },
        );
      }
      if (pathname.startsWith('/npm-registry')) {
        npmRegistryHits += 1;
        return new Response('not found', { status: 404 });
      }
      serverHits += 1;
      return new Response('not found', { status: 404 });
    });

    const remoteProject = join(outer, 'remote-project');
    let bundledBinPath = '';
    let cachedBinPath = '';
    let dynCachedBinPath = '';
    let scopedDecoyBinPath = '';
    let scopedOnlyBinPath = '';
    let dynMixJsrWarmBinPath = '';
    let jsonStaticBinPath = '';
    let jsonDynWarmBinPath = '';
    let bridgeBinPath = '';
    let doubleMapWarmBinPath = '';
    let dataMidBinPath = '';
    let dataLocalBinPath = '';
    let importTypeMidBinPath = '';
    let localImportTypeBinPath = '';
    let dataFragBinPath = '';
    let viewGenericTsxBinPath = '';
    let viewGenericJsxBinPath = '';
    let autoJsxRemoteBinPath = '';
    let autoJsxLocalBinPath = '';
    let noextGoodJsxBinPath = '';
    const rawAssetReqBundleBinPaths: Array<{ readonly label: string; readonly path: string }> = [];
    let dualTextEsmOnlineBinPath = '';
    let dualTextEsmCachedBinPath = '';
    let noEsbuildAutoRemoteBinPath = '';
    let noEsbuildAutoLocalBinPath = '';
    let noEsbuildIgnoreLocalBinPath = '';
    let semiJsxReqBundleBinPath = '';
    let wsTsxCachedBinPath = '';
    let wsJsxCachedBinPath = '';
    let wsRemoteCachedBinPath = '';
    let wsTsxReqBundleBinPath = '';
    let wsJsxReqBundleBinPath = '';
    const wsTmpRoot = join(outer, 'ws-tmpdir-project');
    const protoAliasRoot = join(outer, 'proto-alias-project');
    let protoTsxCachedBinPath = '';
    let protoJsxCachedBinPath = '';
    let protoTsxReqBundleBinPath = '';
    let protoJsxReqBundleBinPath = '';
    let dataTsxDualOkBinPath = '';
    let semiJsxCachedBinPath = '';
    let semiAutoTsxBinPath = '';
    let semiAutoJsxBinPath = '';
    let dataDualTextFirstBinPath = '';
    let dataDualEsmFirstBinPath = '';
    let localDataDualBinPath = '';
    let nbspIgnoreTsxBinPath = '';
    let ffIgnoreJsxBinPath = '';
    try {
      const port = server.addr.port;
      const remoteOrigin = `http://127.0.0.1:${port}`;
      const remoteSvc = join(remoteProject, 'services', 'remote-mid-worker');
      await Deno.mkdir(join(remoteSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(remoteSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
            },
          },
          null,
          2,
        ),
      );
      await Deno.writeTextFile(join(remoteSvc, 'lib', 'leaf.ts'), leafWorkerSource('leaf'));
      await Deno.writeTextFile(
        join(remoteSvc, 'lib', 'spawn-leaf.ts'),
        `export async function spawnChild() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  return \`mixed:\${leaf}\`;
}
`,
      );
      await Deno.writeTextFile(
        join(remoteSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/mid.ts';`),
      );
      await Deno.writeTextFile(
        join(remoteSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );

      const remoteTarget: CompileTarget = {
        name: 'remote-mid-worker',
        type: 'service',
        entrypoint: 'services/remote-mid-worker/src/main.ts',
        workdir: 'services/remote-mid-worker',
        permissions: ['--allow-all'],
      };

      const coldCachedFail = await compileTarget(remoteTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(coldCachedFail.success, false);
      assertEquals(coldCachedFail.bundled, false);
      assertStringIncludes(coldCachedFail.error ?? '', 'Cached-only');
      assertEquals(serverHits, 0);
      const coldTempCfg = await Deno.stat(join(remoteProject, '.compile-remote-mid-worker.json'))
        .then(() => true, () => false);
      assertEquals(coldTempCfg, false);

      const warmBundleOk = await compileTarget(remoteTarget, {
        projectRoot: remoteProject,
        binDir,
        requireBundle: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(warmBundleOk.success, true, warmBundleOk.error);
      assertEquals(warmBundleOk.bundled, true);
      assertEquals(serverHits, 1);
      assertEquals(
        warmBundleOk.includedPaths?.includes('services/remote-mid-worker/lib/worker.ts'),
        true,
      );
      assertEquals(
        warmBundleOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      bundledBinPath = warmBundleOk.outputPath;

      const warmCachedOk = await compileTarget(
        { ...remoteTarget, name: 'remote-mid-worker-cached' },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(warmCachedOk.success, true, warmCachedOk.error);
      assertEquals(warmCachedOk.bundled, false);
      assertEquals(serverHits, 1);
      assertEquals(
        warmCachedOk.includedPaths?.includes('services/remote-mid-worker/lib/worker.ts'),
        true,
      );
      assertEquals(
        warmCachedOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      cachedBinPath = warmCachedOk.outputPath;

      // 1b. Partially warmed HTTP intermediary with cold dynamic child must fail cachedOnly offline.
      const dynSvc = join(remoteProject, 'services', 'remote-dyn-mid');
      await Deno.mkdir(join(dynSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(dynSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(dynSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/dyn-mid.ts';`),
      );
      await Deno.writeTextFile(
        join(dynSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheDynMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/dyn-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheDynMid.success, true, new TextDecoder().decode(cacheDynMid.stderr));
      assertEquals(dynMidHits, 1);
      // Evict only the transitive dynamic child from DENO_DIR to match a partially warmed cache.
      const dynNextDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode('/dyn-next.ts')),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, dynNextDigest),
      );
      dynNextHits = 0;

      const dynTarget: CompileTarget = {
        name: 'remote-dyn-mid',
        type: 'service',
        entrypoint: 'services/remote-dyn-mid/src/main.ts',
        workdir: 'services/remote-dyn-mid',
        permissions: ['--allow-all'],
      };
      const partialCachedFail = await compileTarget(dynTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(partialCachedFail.success, false);
      assertEquals(partialCachedFail.bundled, false);
      assertStringIncludes(partialCachedFail.error ?? '', 'Cached-only');
      assertEquals(dynNextHits, 0);
      assertEquals(
        await Deno.stat(partialCachedFail.outputPath).then(() => true, () => false),
        false,
      );
      assertEquals(
        await Deno.stat(join(remoteProject, '.compile-remote-dyn-mid.json'))
          .then(() => true, () => false),
        false,
      );

      const cacheDynNext = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/dyn-next.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheDynNext.success, true, new TextDecoder().decode(cacheDynNext.stderr));
      assertEquals(dynNextHits, 1);

      const dynCachedOk = await compileTarget(dynTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(dynCachedOk.success, true, dynCachedOk.error);
      assertEquals(dynCachedOk.bundled, false);
      assertEquals(dynNextHits, 1);
      assertEquals(
        dynCachedOk.includedPaths?.includes('services/remote-dyn-mid/lib/worker.ts'),
        true,
      );
      assertEquals(
        dynCachedOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dynCachedBinPath = dynCachedOk.outputPath;

      // 1c. Static 404 worker dependency fails closed even when bundling is enabled.
      const errSvc = join(remoteProject, 'services', 'remote-404-worker');
      await Deno.mkdir(join(errSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(errSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(errSvc, 'lib', 'worker.ts'),
        `import { missing } from '${remoteOrigin}/missing-404.ts';
self.onmessage = () => { self.postMessage(missing); };
`,
      );
      await Deno.writeTextFile(
        join(errSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const err404Fail = await compileTarget(
        {
          name: 'remote-404-worker',
          type: 'service',
          entrypoint: 'services/remote-404-worker/src/main.ts',
          workdir: 'services/remote-404-worker',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          requireBundle: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(err404Fail.success, false);
      assertEquals(err404Fail.bundled, false);
      assertStringIncludes(err404Fail.error ?? '', 'missing-404.ts');
      for (
        const leftover of [
          err404Fail.outputPath,
          join(remoteProject, '.compile-remote-404-worker.json'),
          join(errSvc, 'src', '.bundle-remote-404-worker.js'),
          join(errSvc, 'src', '.bundle-remote-404-worker.js.map'),
        ]
      ) {
        assertEquals(await Deno.stat(leftover).then(() => true, () => false), false);
      }

      // 1d. Scoped import map in cached remote module (both with global decoy and scope-only).
      await Deno.writeTextFile(join(remoteSvc, 'lib', 'decoy.ts'), leafWorkerSource('decoy'));
      await Deno.writeTextFile(
        join(remoteSvc, 'lib', 'spawn-decoy.ts'),
        `export async function spawnChild() {
  const w = new Worker(new URL('./decoy.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  return \`mixed:\${leaf}\`;
}
`,
      );
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
              'https://example.test/remote-bridge.ts': './services/remote-mid-worker/lib/bridge.ts',
              '@bridge-alias/spawn-leaf.ts': './services/remote-mid-worker/lib/spawn-leaf.ts',
              'scoped-helper': './services/remote-mid-worker/lib/spawn-decoy.ts',
            },
            scopes: {
              [`http://127.0.0.1:${port}/`]: {
                'scoped-helper': './services/remote-mid-worker/lib/spawn-leaf.ts',
              },
            },
          },
          null,
          2,
        ),
      );
      const scopedSvc = join(remoteProject, 'services', 'remote-scoped-worker');
      await Deno.mkdir(join(scopedSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(scopedSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(scopedSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/scoped-mid.ts';`),
      );
      await Deno.writeTextFile(
        join(scopedSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheScoped = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/scoped-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheScoped.success, true, new TextDecoder().decode(cacheScoped.stderr));
      assertEquals(scopedMidHits, 1);

      const scopedDecoyTarget: CompileTarget = {
        name: 'remote-scoped-worker-decoy',
        type: 'service',
        entrypoint: 'services/remote-scoped-worker/src/main.ts',
        workdir: 'services/remote-scoped-worker',
        permissions: ['--allow-all'],
      };
      const scopedDecoyOk = await compileTarget(scopedDecoyTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(scopedDecoyOk.success, true, scopedDecoyOk.error);
      assertEquals(scopedDecoyOk.bundled, false);
      assertEquals(scopedMidHits, 1);
      assertEquals(
        scopedDecoyOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      assertEquals(
        scopedDecoyOk.includedPaths?.includes('services/remote-mid-worker/lib/decoy.ts'),
        false,
      );
      scopedDecoyBinPath = scopedDecoyOk.outputPath;

      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
              'https://example.test/remote-bridge.ts': './services/remote-mid-worker/lib/bridge.ts',
              '@bridge-alias/spawn-leaf.ts': './services/remote-mid-worker/lib/spawn-leaf.ts',
            },
            scopes: {
              [`http://127.0.0.1:${port}/`]: {
                'scoped-helper': './services/remote-mid-worker/lib/spawn-leaf.ts',
              },
            },
          },
          null,
          2,
        ),
      );
      const scopedOnlyOk = await compileTarget(
        { ...scopedDecoyTarget, name: 'remote-scoped-worker-only' },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(scopedOnlyOk.success, true, scopedOnlyOk.error);
      assertEquals(scopedOnlyOk.bundled, false);
      assertEquals(scopedMidHits, 1);
      assertEquals(
        scopedOnlyOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      scopedOnlyBinPath = scopedOnlyOk.outputPath;

      // 1e. Warm HTTP sibling must not mask uncached dynamic npm:/jsr: dependencies in cachedOnly.
      const mixNpmSvc = join(remoteProject, 'services', 'remote-mix-npm');
      await Deno.mkdir(join(mixNpmSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(mixNpmSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(mixNpmSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/dyn-mix-npm.ts';`),
      );
      await Deno.writeTextFile(
        join(mixNpmSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheMixNpm = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--no-npm',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/dyn-mix-npm.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheMixNpm.success, true, new TextDecoder().decode(cacheMixNpm.stderr));
      assertEquals(dynMixNpmHits, 1);
      const dynNextHitsBeforeMix = dynNextHits;

      const mixNpmFail = await compileTarget(
        {
          name: 'remote-mix-npm',
          type: 'service',
          entrypoint: 'services/remote-mix-npm/src/main.ts',
          workdir: 'services/remote-mix-npm',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(mixNpmFail.success, false);
      assertEquals(mixNpmFail.bundled, false);
      assertStringIncludes(mixNpmFail.error ?? '', 'Cached-only');
      assertEquals(dynMixNpmHits, 1);
      assertEquals(dynNextHits, dynNextHitsBeforeMix);
      assertEquals(await Deno.stat(mixNpmFail.outputPath).then(() => true, () => false), false);
      assertEquals(
        await Deno.stat(join(remoteProject, '.compile-remote-mix-npm.json'))
          .then(() => true, () => false),
        false,
      );

      Deno.env.set('JSR_URL', `http://127.0.0.1:${port}/jsr`);
      const mixJsrSvc = join(remoteProject, 'services', 'remote-mix-jsr');
      await Deno.mkdir(join(mixJsrSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(mixJsrSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(mixJsrSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/dyn-mix-jsr.ts';`),
      );
      await Deno.writeTextFile(
        join(mixJsrSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheMixJsr = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/dyn-mix-jsr.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheMixJsr.success, true, new TextDecoder().decode(cacheMixJsr.stderr));
      assertEquals(dynMixJsrHits, 1);
      // Evict only the JSR package manifest cache entries so the HTTP graph stays warm while JSR is cold.
      const jsrMetaDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('/jsr/@netscript-r17/warm/meta.json'),
          ),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      const jsrVerMetaDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('/jsr/@netscript-r17/warm/1.0.0_meta.json'),
          ),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, jsrMetaDigest),
      );
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, jsrVerMetaDigest),
      );
      const jsrHitsBeforeCold = jsrHits;

      const mixJsrColdFail = await compileTarget(
        {
          name: 'remote-mix-jsr',
          type: 'service',
          entrypoint: 'services/remote-mix-jsr/src/main.ts',
          workdir: 'services/remote-mix-jsr',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(mixJsrColdFail.success, false);
      assertEquals(mixJsrColdFail.bundled, false);
      assertStringIncludes(mixJsrColdFail.error ?? '', 'Cached-only');
      assertEquals(jsrHits, jsrHitsBeforeCold);
      assertEquals(
        await Deno.stat(mixJsrColdFail.outputPath).then(() => true, () => false),
        false,
      );

      const warmMixJsr = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          'jsr:@netscript-r17/warm@1.0.0',
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(warmMixJsr.success, true, new TextDecoder().decode(warmMixJsr.stderr));
      const jsrHitsAfterWarm = jsrHits;

      const mixJsrWarmOk = await compileTarget(
        {
          name: 'remote-mix-jsr',
          type: 'service',
          entrypoint: 'services/remote-mix-jsr/src/main.ts',
          workdir: 'services/remote-mix-jsr',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(mixJsrWarmOk.success, true, mixJsrWarmOk.error);
      assertEquals(mixJsrWarmOk.bundled, false);
      assertEquals(jsrHits, jsrHitsAfterWarm);
      assertEquals(
        mixJsrWarmOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dynMixJsrWarmBinPath = mixJsrWarmOk.outputPath;

      const localDynNpmSvc = join(remoteProject, 'services', 'local-dyn-npm');
      await Deno.mkdir(join(localDynNpmSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(localDynNpmSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(localDynNpmSvc, 'lib', 'worker.ts'),
        `self.onmessage = async () => {
  if (Deno.args.includes("__never__")) {
    await import("npm:netscript-cold-local-r17@1.0.0");
  }
  self.postMessage("ok");
};
`,
      );
      await Deno.writeTextFile(
        join(localDynNpmSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
w.postMessage('go');
`,
      );
      const localDynNpmFail = await compileTarget(
        {
          name: 'local-dyn-npm',
          type: 'service',
          entrypoint: 'services/local-dyn-npm/src/main.ts',
          workdir: 'services/local-dyn-npm',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(localDynNpmFail.success, false);
      assertEquals(localDynNpmFail.bundled, false);
      assertStringIncludes(localDynNpmFail.error ?? '', 'Cached-only');
      assertEquals(
        await Deno.stat(localDynNpmFail.outputPath).then(() => true, () => false),
        false,
      );

      // 1f. Cached-only verification preserves JSON import attributes (static warm & dynamic cold/warm).
      const jsonStaticSvc = join(remoteProject, 'services', 'remote-json-static');
      await Deno.mkdir(join(jsonStaticSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(jsonStaticSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(jsonStaticSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/json-mid.ts';`),
      );
      await Deno.writeTextFile(
        join(jsonStaticSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheJsonMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/json-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheJsonMid.success, true, new TextDecoder().decode(cacheJsonMid.stderr));
      assertEquals(jsonMidHits, 1);
      assertEquals(settingsJsonHits, 1);

      const jsonStaticOk = await compileTarget(
        {
          name: 'remote-json-static',
          type: 'service',
          entrypoint: 'services/remote-json-static/src/main.ts',
          workdir: 'services/remote-json-static',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(jsonStaticOk.success, true, jsonStaticOk.error);
      assertEquals(jsonStaticOk.bundled, false);
      assertEquals(jsonMidHits, 1);
      assertEquals(settingsJsonHits, 1);
      assertEquals(
        jsonStaticOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      jsonStaticBinPath = jsonStaticOk.outputPath;

      const jsonDynSvc = join(remoteProject, 'services', 'remote-json-dyn');
      await Deno.mkdir(join(jsonDynSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(jsonDynSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(jsonDynSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/json-dyn-mid.ts';`),
      );
      await Deno.writeTextFile(
        join(jsonDynSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheJsonDynMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/json-dyn-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        cacheJsonDynMid.success,
        true,
        new TextDecoder().decode(cacheJsonDynMid.stderr),
      );
      assertEquals(jsonDynMidHits, 1);
      assertEquals(dynSettingsJsonHits, 1);

      // Evict dyn-settings.json so only the attributed dynamic JSON asset is cold.
      const dynSettingsDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('/dyn-settings.json'),
          ),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, dynSettingsDigest),
      );

      const jsonDynTarget: CompileTarget = {
        name: 'remote-json-dyn',
        type: 'service',
        entrypoint: 'services/remote-json-dyn/src/main.ts',
        workdir: 'services/remote-json-dyn',
        permissions: ['--allow-all'],
      };
      const jsonDynColdFail = await compileTarget(jsonDynTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(jsonDynColdFail.success, false);
      assertEquals(jsonDynColdFail.bundled, false);
      assertStringIncludes(jsonDynColdFail.error ?? '', 'Cached-only');
      assertEquals(dynSettingsJsonHits, 1);
      assertEquals(
        await Deno.stat(jsonDynColdFail.outputPath).then(() => true, () => false),
        false,
      );

      const rewarmJsonDyn = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/json-dyn-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(rewarmJsonDyn.success, true, new TextDecoder().decode(rewarmJsonDyn.stderr));
      assertEquals(dynSettingsJsonHits, 2);

      const jsonDynWarmOk = await compileTarget(jsonDynTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(jsonDynWarmOk.success, true, jsonDynWarmOk.error);
      assertEquals(jsonDynWarmOk.bundled, false);
      assertEquals(dynSettingsJsonHits, 2);
      assertEquals(
        jsonDynWarmOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      jsonDynWarmBinPath = jsonDynWarmOk.outputPath;

      // 1g. Multi-hop remote -> local bridge -> bare alias -> leaf worker, plus type-only remote import.
      await Deno.writeTextFile(
        join(remoteSvc, 'lib', 'bridge.ts'),
        `export { spawnChild } from '@bridge-alias/spawn-leaf.ts';\n`,
      );
      const bridgeSvc = join(remoteProject, 'services', 'remote-bridge-worker');
      await Deno.mkdir(join(bridgeSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(bridgeSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(bridgeSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/bridge-mid.ts';`),
      );
      await Deno.writeTextFile(
        join(bridgeSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheBridge = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/bridge-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheBridge.success, true, new TextDecoder().decode(cacheBridge.stderr));
      assertEquals(bridgeMidHits, 1);
      // Evict any type-only remote dependency cached by `deno cache` to ensure `cachedOnly` skips type-only edges.
      const neverFetchedDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('/never-fetched-type.ts'),
          ),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, neverFetchedDigest),
      ).catch(() => {});
      neverFetchedTypeHits = 0;

      const bridgeCachedOk = await compileTarget(
        {
          name: 'remote-bridge-worker',
          type: 'service',
          entrypoint: 'services/remote-bridge-worker/src/main.ts',
          workdir: 'services/remote-bridge-worker',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(bridgeCachedOk.success, true, bridgeCachedOk.error);
      assertEquals(bridgeCachedOk.bundled, false);
      assertEquals(bridgeMidHits, 1);
      assertEquals(neverFetchedTypeHits, 0);
      assertEquals(
        bridgeCachedOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      bridgeBinPath = bridgeCachedOk.outputPath;

      // 1h. Single-lookup scoped probe defeats top-level decoy mappings for HTTP and npm: specs.
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
              'https://example.test/remote-bridge.ts': './services/remote-mid-worker/lib/bridge.ts',
              '@bridge-alias/spawn-leaf.ts': './services/remote-mid-worker/lib/spawn-leaf.ts',
              [`http://127.0.0.1:${port}/double-map-next.ts`]:
                './services/remote-mid-worker/lib/spawn-decoy.ts',
              'npm:netscript-cold-double-r18@1.0.0':
                './services/remote-mid-worker/lib/spawn-decoy.ts',
            },
            scopes: {
              [`http://127.0.0.1:${port}/`]: {
                'nested-alias': `http://127.0.0.1:${port}/double-map-next.ts`,
                'nested-npm': 'npm:netscript-cold-double-r18@1.0.0',
              },
            },
          },
          null,
          2,
        ),
      );

      const doubleMapSvc = join(remoteProject, 'services', 'remote-double-map');
      await Deno.mkdir(join(doubleMapSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(doubleMapSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(doubleMapSvc, 'lib', 'worker.ts'),
        relayWorkerSource(
          `import { spawnChild } from '${remoteOrigin}/double-map-mid.ts';`,
        ),
      );
      await Deno.writeTextFile(
        join(doubleMapSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheDoubleMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/double-map-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheDoubleMid.success, true, new TextDecoder().decode(cacheDoubleMid.stderr));
      assertEquals(doubleMapMidHits, 1);
      assertEquals(doubleMapNextHits, 1);

      const doubleNextDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode('/double-map-next.ts'),
          ),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, doubleNextDigest),
      );
      doubleMapNextHits = 0;

      const doubleMapTarget: CompileTarget = {
        name: 'remote-double-map',
        type: 'service',
        entrypoint: 'services/remote-double-map/src/main.ts',
        workdir: 'services/remote-double-map',
        permissions: ['--allow-all'],
      };
      const doubleMapColdFail = await compileTarget(doubleMapTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(doubleMapColdFail.success, false);
      assertEquals(doubleMapColdFail.bundled, false);
      assertStringIncludes(doubleMapColdFail.error ?? '', 'Cached-only');
      assertEquals(doubleMapNextHits, 0);
      assertEquals(
        await Deno.stat(doubleMapColdFail.outputPath).then(() => true, () => false),
        false,
      );

      const rewarmDoubleNext = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/double-map-next.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        rewarmDoubleNext.success,
        true,
        new TextDecoder().decode(rewarmDoubleNext.stderr),
      );
      assertEquals(doubleMapNextHits, 1);

      const doubleMapWarmOk = await compileTarget(doubleMapTarget, {
        projectRoot: remoteProject,
        binDir,
        cachedOnly: true,
        bundleExternal: [],
        bundleExternalImports: {},
      });
      assertEquals(doubleMapWarmOk.success, true, doubleMapWarmOk.error);
      assertEquals(doubleMapWarmOk.bundled, false);
      assertEquals(doubleMapNextHits, 1);
      assertEquals(
        doubleMapWarmOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      assertEquals(
        doubleMapWarmOk.includedPaths?.includes('services/remote-mid-worker/lib/decoy.ts'),
        false,
      );
      doubleMapWarmBinPath = doubleMapWarmOk.outputPath;

      const doubleMapNpmSvc = join(remoteProject, 'services', 'remote-double-map-npm');
      await Deno.mkdir(join(doubleMapNpmSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(doubleMapNpmSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(doubleMapNpmSvc, 'lib', 'worker.ts'),
        relayWorkerSource(
          `import { spawnChild } from '${remoteOrigin}/double-map-npm-mid.ts';`,
        ),
      );
      await Deno.writeTextFile(
        join(doubleMapNpmSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
w.postMessage('go');
`,
      );
      const cacheDoubleNpmMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--no-npm',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/double-map-npm-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        cacheDoubleNpmMid.success,
        true,
        new TextDecoder().decode(cacheDoubleNpmMid.stderr),
      );
      assertEquals(doubleMapNpmMidHits, 1);

      const doubleMapNpmFail = await compileTarget(
        {
          name: 'remote-double-map-npm',
          type: 'service',
          entrypoint: 'services/remote-double-map-npm/src/main.ts',
          workdir: 'services/remote-double-map-npm',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(doubleMapNpmFail.success, false);
      assertEquals(doubleMapNpmFail.bundled, false);
      assertStringIncludes(doubleMapNpmFail.error ?? '', 'Cached-only');
      assertEquals(doubleMapNpmMidHits, 1);
      assertEquals(
        await Deno.stat(doubleMapNpmFail.outputPath).then(() => true, () => false),
        false,
      );

      // 1i. `data:` intermediary inside cached remote HTTP graph and local worker discovers leaf worker.
      const dataMidSvc = join(remoteProject, 'services', 'remote-data-mid');
      await Deno.mkdir(join(dataMidSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(dataMidSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(dataMidSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/data-mid.ts';`),
      );
      await Deno.writeTextFile(
        join(dataMidSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheDataMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/data-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheDataMid.success, true, new TextDecoder().decode(cacheDataMid.stderr));
      assertEquals(dataMidHits, 1);

      const dataMidOk = await compileTarget(
        {
          name: 'remote-data-mid',
          type: 'service',
          entrypoint: 'services/remote-data-mid/src/main.ts',
          workdir: 'services/remote-data-mid',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(dataMidOk.success, true, dataMidOk.error);
      assertEquals(dataMidOk.bundled, false);
      assertEquals(dataMidHits, 1);
      assertEquals(
        dataMidOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dataMidBinPath = dataMidOk.outputPath;

      const localDataUrl = `data:text/typescript,${
        encodeURIComponent(
          'export { spawnChild } from "https://example.test/remote-spawn-leaf.ts";\n',
        )
      }`;
      const localDataSvc = join(remoteProject, 'services', 'local-data-mid');
      await Deno.mkdir(join(localDataSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(localDataSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(localDataSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from ${JSON.stringify(localDataUrl)};`),
      );
      await Deno.writeTextFile(
        join(localDataSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const localDataOk = await compileTarget(
        {
          name: 'local-data-mid',
          type: 'service',
          entrypoint: 'services/local-data-mid/src/main.ts',
          workdir: 'services/local-data-mid',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(localDataOk.success, true, localDataOk.error);
      assertEquals(localDataOk.bundled, false);
      assertEquals(
        localDataOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dataLocalBinPath = localDataOk.outputPath;

      // 1j. TypeScript `type X = import('./shape.ts').Schema` in remote and local workers is ignored as type-only.
      const importTypeSvc = join(remoteProject, 'services', 'remote-import-type');
      await Deno.mkdir(join(importTypeSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(importTypeSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(importTypeSvc, 'lib', 'worker.ts'),
        relayWorkerSource(
          `import { spawnChild } from '${remoteOrigin}/import-type-mid.ts';`,
        ),
      );
      await Deno.writeTextFile(
        join(importTypeSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheImportTypeMid = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/import-type-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(
        cacheImportTypeMid.success,
        true,
        new TextDecoder().decode(cacheImportTypeMid.stderr),
      );
      assertEquals(importTypeMidHits, 1);

      const shapeDigest = Array.from(
        new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode('/shape.ts')),
        ),
        (b) => b.toString(16).padStart(2, '0'),
      ).join('');
      await Deno.remove(
        join(cacheDir, 'remote', 'http', `127.0.0.1_port_${port}`, shapeDigest),
      ).catch(() => {});
      shapeHits = 0;

      const importTypeOk = await compileTarget(
        {
          name: 'remote-import-type',
          type: 'service',
          entrypoint: 'services/remote-import-type/src/main.ts',
          workdir: 'services/remote-import-type',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(importTypeOk.success, true, importTypeOk.error);
      assertEquals(importTypeOk.bundled, false);
      assertEquals(importTypeMidHits, 1);
      assertEquals(shapeHits, 0);
      assertEquals(
        importTypeOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      importTypeMidBinPath = importTypeOk.outputPath;

      const localImportTypeSvc = join(remoteProject, 'services', 'local-import-type');
      await Deno.mkdir(join(localImportTypeSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(localImportTypeSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(localImportTypeSvc, 'lib', 'leaf.ts'),
        leafWorkerSource('local-leaf'),
      );
      await Deno.writeTextFile(
        join(localImportTypeSvc, 'lib', 'decoy.ts'),
        leafWorkerSource('local-decoy'),
      );
      await Deno.writeTextFile(
        join(localImportTypeSvc, 'lib', 'decoy-shape.ts'),
        `export interface Schema { readonly ok: boolean }\nexport function unusedDecoy() {\n  return new Worker(new URL('./decoy.ts', import.meta.url).href, { type: 'module' });\n}\n`,
      );
      await Deno.writeTextFile(
        join(localImportTypeSvc, 'lib', 'worker.ts'),
        `type Schema = import('./decoy-shape.ts').Schema;
export type { Schema };
self.onmessage = async () => {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  self.postMessage(leaf);
};
`,
      );
      await Deno.writeTextFile(
        join(localImportTypeSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const localImportTypeOk = await compileTarget(
        {
          name: 'local-import-type',
          type: 'service',
          entrypoint: 'services/local-import-type/src/main.ts',
          workdir: 'services/local-import-type',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(localImportTypeOk.success, true, localImportTypeOk.error);
      assertEquals(localImportTypeOk.bundled, false);
      assertEquals(
        localImportTypeOk.includedPaths?.includes('services/local-import-type/lib/leaf.ts'),
        true,
      );
      assertEquals(
        localImportTypeOk.includedPaths?.includes('services/local-import-type/lib/decoy.ts'),
        false,
      );
      localImportTypeBinPath = localImportTypeOk.outputPath;

      // 1k. Base64 `data:` module with `#v1` fragment behind cached HTTP module finds leaf worker.
      const dataFragSvc = join(remoteProject, 'services', 'remote-data-frag');
      await Deno.mkdir(join(dataFragSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(dataFragSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(dataFragSvc, 'lib', 'worker.ts'),
        relayWorkerSource(
          `import { spawnChild } from '${remoteOrigin}/data-frag-mid.ts';`,
        ),
      );
      await Deno.writeTextFile(
        join(dataFragSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheDataFrag = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/data-frag-mid.ts`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheDataFrag.success, true, new TextDecoder().decode(cacheDataFrag.stderr));
      assertEquals(dataFragMidHits, 1);

      const dataFragOk = await compileTarget(
        {
          name: 'remote-data-frag',
          type: 'service',
          entrypoint: 'services/remote-data-frag/src/main.ts',
          workdir: 'services/remote-data-frag',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(dataFragOk.success, true, dataFragOk.error);
      assertEquals(dataFragOk.bundled, false);
      assertEquals(dataFragMidHits, 1);
      assertEquals(
        dataFragOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dataFragBinPath = dataFragOk.outputPath;

      // 1l. Cached `.tsx` served as `application/typescript` and `.jsx` served as `text/javascript`.
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            compilerOptions: {
              jsx: 'react',
              jsxFactory: 'h',
            },
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
              'https://example.test/remote-bridge.ts': './services/remote-mid-worker/lib/bridge.ts',
              '@bridge-alias/spawn-leaf.ts': './services/remote-mid-worker/lib/spawn-leaf.ts',
            },
          },
          null,
          2,
        ),
      );

      for (
        const [svcName, remoteFile, expectedHits] of [
          ['remote-view-generic-tsx', 'view-generic.tsx', () => viewGenericTsxHits],
          ['remote-view-generic-jsx', 'view-generic.jsx', () => viewGenericJsxHits],
        ] as const
      ) {
        const genericSvc = join(remoteProject, 'services', svcName);
        await Deno.mkdir(join(genericSvc, 'src'), { recursive: true });
        await Deno.mkdir(join(genericSvc, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(genericSvc, 'lib', 'worker.ts'),
          relayWorkerSource(
            `import { spawnChild } from '${remoteOrigin}/${remoteFile}';`,
          ),
        );
        await Deno.writeTextFile(
          join(genericSvc, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
        const cacheGeneric = await new Deno.Command('deno', {
          args: [
            'cache',
            '--no-lock',
            '--allow-import',
            `--config=${join(remoteProject, 'deno.json')}`,
            `http://127.0.0.1:${port}/${remoteFile}`,
          ],
          stdin: 'null',
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        assertEquals(cacheGeneric.success, true, new TextDecoder().decode(cacheGeneric.stderr));
        assertEquals(expectedHits(), 1);

        const compiledGeneric = await compileTarget(
          {
            name: svcName,
            type: 'service',
            entrypoint: `services/${svcName}/src/main.ts`,
            workdir: `services/${svcName}`,
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(compiledGeneric.success, true, compiledGeneric.error);
        assertEquals(compiledGeneric.bundled, false);
        assertEquals(expectedHits(), 1);
        assertEquals(
          compiledGeneric.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        if (svcName === 'remote-view-generic-tsx') {
          viewGenericTsxBinPath = compiledGeneric.outputPath;
        } else {
          viewGenericJsxBinPath = compiledGeneric.outputPath;
        }
      }

      // 1m. Automatic JSX runtime (`jsxImportSource`) on cached remote `.tsx` and local `.tsx` worker.
      await Deno.writeTextFile(
        join(remoteSvc, 'lib', 'jsx-runtime.ts'),
        `import { spawnChild as baseSpawn } from './spawn-leaf.ts';
export function jsx(_type: unknown, _props: unknown): Promise<string> {
  return baseSpawn();
}
export const jsxs = jsx;
export const jsxDEV = jsx;
export namespace JSX {
  export type Element = Promise<string>;
  export interface IntrinsicElements {
    [elemName: string]: Record<string, unknown>;
  }
}
`,
      );
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            compilerOptions: {
              jsx: 'react-jsx',
              jsxImportSource: '@fixture/view',
            },
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
              '@fixture/view/jsx-runtime': './services/remote-mid-worker/lib/jsx-runtime.ts',
            },
          },
          null,
          2,
        ),
      );

      const autoJsxRemoteSvc = join(remoteProject, 'services', 'remote-auto-jsx');
      await Deno.mkdir(join(autoJsxRemoteSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(autoJsxRemoteSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(autoJsxRemoteSvc, 'lib', 'worker.ts'),
        relayWorkerSource(
          `import { spawnChild } from '${remoteOrigin}/auto-jsx-view.tsx';`,
        ),
      );
      await Deno.writeTextFile(
        join(autoJsxRemoteSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheAutoJsx = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/auto-jsx-view.tsx`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheAutoJsx.success, true, new TextDecoder().decode(cacheAutoJsx.stderr));
      assertEquals(autoJsxViewHits, 1);

      const autoJsxRemoteOk = await compileTarget(
        {
          name: 'remote-auto-jsx',
          type: 'service',
          entrypoint: 'services/remote-auto-jsx/src/main.ts',
          workdir: 'services/remote-auto-jsx',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(autoJsxRemoteOk.success, true, autoJsxRemoteOk.error);
      assertEquals(autoJsxRemoteOk.bundled, false);
      assertEquals(autoJsxViewHits, 1);
      assertEquals(
        autoJsxRemoteOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      autoJsxRemoteBinPath = autoJsxRemoteOk.outputPath;

      const autoJsxLocalSvc = join(remoteProject, 'services', 'local-auto-jsx');
      await Deno.mkdir(join(autoJsxLocalSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(autoJsxLocalSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(autoJsxLocalSvc, 'lib', 'worker.tsx'),
        `self.onmessage = async () => {\n  const val = await (<span />);\n  self.postMessage(val);\n};\n`,
      );
      await Deno.writeTextFile(
        join(autoJsxLocalSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.tsx', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const autoJsxLocalOk = await compileTarget(
        {
          name: 'local-auto-jsx',
          type: 'service',
          entrypoint: 'services/local-auto-jsx/src/main.ts',
          workdir: 'services/local-auto-jsx',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(autoJsxLocalOk.success, true, autoJsxLocalOk.error);
      assertEquals(autoJsxLocalOk.bundled, false);
      assertEquals(
        autoJsxLocalOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      autoJsxLocalBinPath = autoJsxLocalOk.outputPath;

      // 1n. Extensionless raw JSX under generic `text/javascript`/`application/typescript` headers fails closed, while `text/jsx` succeeds.
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            compilerOptions: {
              jsx: 'react',
              jsxFactory: 'h',
            },
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
            },
          },
          null,
          2,
        ),
      );

      for (
        const [svcName, remotePath] of [
          ['remote-noext-bad-js', 'noext-bad-js'],
          ['remote-noext-bad-ts', 'noext-bad-ts'],
        ] as const
      ) {
        const badSvc = join(remoteProject, 'services', svcName);
        await Deno.mkdir(join(badSvc, 'src'), { recursive: true });
        await Deno.mkdir(join(badSvc, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(badSvc, 'lib', 'worker.ts'),
          relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/${remotePath}';`),
        );
        await Deno.writeTextFile(
          join(badSvc, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );

        const badTarget: CompileTarget = {
          name: svcName,
          type: 'service',
          entrypoint: `services/${svcName}/src/main.ts`,
          workdir: `services/${svcName}`,
          permissions: ['--allow-all'],
        };
        const onlineFail = await compileTarget(badTarget, {
          projectRoot: remoteProject,
          binDir,
          requireBundle: true,
          bundleExternal: [],
          bundleExternalImports: {},
        });
        assertEquals(onlineFail.success, false);
        assertEquals(onlineFail.bundled, false);
        assertEquals(
          await Deno.stat(onlineFail.outputPath).then(() => true, () => false),
          false,
        );
        assertEquals(
          await Deno.stat(join(remoteProject, `.compile-${svcName}.json`))
            .then(() => true, () => false),
          false,
        );
      }
      assertEquals(noextBadJsHits, 1);
      assertEquals(noextBadTsHits, 1);

      // Re-run `remote-noext-bad-js` offline (now cached in DENO_DIR/remote) with zero extra HTTP hits -> must still reject cleanly!
      const badJsCachedFail = await compileTarget(
        {
          name: 'remote-noext-bad-js',
          type: 'service',
          entrypoint: 'services/remote-noext-bad-js/src/main.ts',
          workdir: 'services/remote-noext-bad-js',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(badJsCachedFail.success, false);
      assertEquals(badJsCachedFail.bundled, false);
      assertEquals(noextBadJsHits, 1);
      assertEquals(
        await Deno.stat(badJsCachedFail.outputPath).then(() => true, () => false),
        false,
      );

      const goodNoextSvc = join(remoteProject, 'services', 'remote-noext-good-jsx');
      await Deno.mkdir(join(goodNoextSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(goodNoextSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(goodNoextSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/noext-good-jsx';`),
      );
      await Deno.writeTextFile(
        join(goodNoextSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const cacheNoextGood = await new Deno.Command('deno', {
        args: [
          'cache',
          '--no-lock',
          '--allow-import',
          `--config=${join(remoteProject, 'deno.json')}`,
          `http://127.0.0.1:${port}/noext-good-jsx`,
        ],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assertEquals(cacheNoextGood.success, true, new TextDecoder().decode(cacheNoextGood.stderr));
      assertEquals(noextGoodJsxHits, 1);

      const noextGoodOk = await compileTarget(
        {
          name: 'remote-noext-good-jsx',
          type: 'service',
          entrypoint: 'services/remote-noext-good-jsx/src/main.ts',
          workdir: 'services/remote-noext-good-jsx',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(noextGoodOk.success, true, noextGoodOk.error);
      assertEquals(noextGoodOk.bundled, false);
      assertEquals(noextGoodJsxHits, 1);
      assertEquals(
        noextGoodOk.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      noextGoodJsxBinPath = noextGoodOk.outputPath;

      // 1o. Required-bundle remote `text` and `bytes` assets (static + dynamic) and dual `text`+ESM imports.
      await Deno.writeTextFile(
        join(remoteProject, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            unstable: ['raw-imports'],
            imports: {
              'https://example.test/remote-spawn-leaf.ts':
                './services/remote-mid-worker/lib/spawn-leaf.ts',
            },
          },
          null,
          2,
        ),
      );
      await Deno.writeTextFile(
        join(remoteSvc, 'lib', 'leaf-only.ts'),
        `export async function spawnLeafOnly() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  return await new Promise<string>((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
      );

      const rawAssetCases = [
        {
          name: 'reqbundle-static-text',
          workerBody: `import prefix from '${remoteOrigin}/prefix.txt' with { type: 'text' };
import { spawnLeafOnly } from '../../remote-mid-worker/lib/leaf-only.ts';
self.onmessage = async () => {
  try {
    const leaf = await spawnLeafOnly();
    self.postMessage(\`\${prefix}\${leaf}\`);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`,
        },
        {
          name: 'reqbundle-dynamic-text',
          workerBody: `import { spawnLeafOnly } from '../../remote-mid-worker/lib/leaf-only.ts';
self.onmessage = async () => {
  try {
    const mod = await import('${remoteOrigin}/prefix.txt', { with: { type: 'text' } });
    const leaf = await spawnLeafOnly();
    self.postMessage(\`\${mod.default}\${leaf}\`);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`,
        },
        {
          name: 'reqbundle-static-bytes',
          workerBody: `import prefixBytes from '${remoteOrigin}/prefix.bin' with { type: 'bytes' };
import { spawnLeafOnly } from '../../remote-mid-worker/lib/leaf-only.ts';
self.onmessage = async () => {
  try {
    const leaf = await spawnLeafOnly();
    self.postMessage(\`\${new TextDecoder().decode(prefixBytes)}\${leaf}\`);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`,
        },
        {
          name: 'reqbundle-dynamic-bytes',
          workerBody: `import { spawnLeafOnly } from '../../remote-mid-worker/lib/leaf-only.ts';
self.onmessage = async () => {
  try {
    const mod = await import('${remoteOrigin}/prefix.bin', { with: { type: 'bytes' } });
    const leaf = await spawnLeafOnly();
    self.postMessage(\`\${new TextDecoder().decode(mod.default)}\${leaf}\`);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`,
        },
      ] as const;

      for (const rawCase of rawAssetCases) {
        const svcDir = join(remoteProject, 'services', rawCase.name);
        await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
        await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
        await Deno.writeTextFile(join(svcDir, 'lib', 'worker.ts'), rawCase.workerBody);
        await Deno.writeTextFile(
          join(svcDir, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
        const compiled = await compileTarget(
          {
            name: rawCase.name,
            type: 'service',
            entrypoint: `services/${rawCase.name}/src/main.ts`,
            workdir: `services/${rawCase.name}`,
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            requireBundle: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(compiled.success, true, `${rawCase.name}: ${compiled.error}`);
        assertEquals(compiled.bundled, true);
        assertEquals(
          compiled.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        rawAssetReqBundleBinPaths.push({ label: rawCase.name, path: compiled.outputPath });
      }
      assert(prefixTxtHits >= 1);
      assert(prefixBinHits >= 1);

      const dualSvc = join(remoteProject, 'services', 'remote-dual-text-esm');
      await Deno.mkdir(join(dualSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(dualSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(dualSvc, 'lib', 'worker.ts'),
        `import rawSource from '${remoteOrigin}/dual-text-esm.ts' with { type: 'text' };
import { spawnChild } from '${remoteOrigin}/dual-text-esm.ts';
self.onmessage = async () => {
  try {
    if (!rawSource.includes('spawnChild')) {
      throw new Error('missing text source');
    }
    const val = await spawnChild();
    self.postMessage(val);
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`,
      );
      await Deno.writeTextFile(
        join(dualSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );
      const dualOnline = await compileTarget(
        {
          name: 'remote-dual-text-esm-online',
          type: 'service',
          entrypoint: 'services/remote-dual-text-esm/src/main.ts',
          workdir: 'services/remote-dual-text-esm',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          requireBundle: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(dualOnline.success, true, dualOnline.error);
      assertEquals(dualOnline.bundled, true);
      assertEquals(
        dualOnline.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dualTextEsmOnlineBinPath = dualOnline.outputPath;
      const dualHitsAfterOnline = dualTextEsmHits;
      assertEquals(dualHitsAfterOnline, 1);

      const dualCached = await compileTarget(
        {
          name: 'remote-dual-text-esm-cached',
          type: 'service',
          entrypoint: 'services/remote-dual-text-esm/src/main.ts',
          workdir: 'services/remote-dual-text-esm',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          cachedOnly: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(dualCached.success, true, dualCached.error);
      assertEquals(dualCached.bundled, false);
      assertEquals(dualTextEsmHits, dualHitsAfterOnline);
      assertEquals(
        dualCached.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      dualTextEsmCachedBinPath = dualCached.outputPath;

      // 1p. Cached-only automatic JSX and local JSX AST extraction never touch npm / esbuild when DENO_DIR has no bundler binary.
      const noEsbuildCacheDir = join(outer, 'deno-dir-no-esbuild');
      await Deno.mkdir(noEsbuildCacheDir, { recursive: true });
      Deno.env.set('DENO_DIR', noEsbuildCacheDir);
      Deno.env.set('NPM_CONFIG_REGISTRY', `http://127.0.0.1:${port}/npm-registry`);
      try {
        await Deno.writeTextFile(
          join(remoteProject, 'deno.json'),
          JSON.stringify(
            {
              nodeModulesDir: 'none',
              compilerOptions: {
                jsx: 'react-jsx',
                jsxImportSource: '@fixture/view',
              },
              imports: {
                'https://example.test/remote-spawn-leaf.ts':
                  './services/remote-mid-worker/lib/spawn-leaf.ts',
                '@fixture/view/jsx-runtime': './services/remote-mid-worker/lib/jsx-runtime.ts',
              },
            },
            null,
            2,
          ),
        );
        const cacheNoEsbuild = await new Deno.Command('deno', {
          args: [
            'cache',
            '--no-lock',
            '--allow-import',
            `--config=${join(remoteProject, 'deno.json')}`,
            `http://127.0.0.1:${port}/auto-jsx-view.tsx`,
          ],
          stdin: 'null',
          stdout: 'piped',
          stderr: 'piped',
        }).output();
        assertEquals(
          cacheNoEsbuild.success,
          true,
          new TextDecoder().decode(cacheNoEsbuild.stderr),
        );
        const autoJsxHitsBeforeCached = autoJsxViewHits;
        assertEquals(npmRegistryHits, 0);

        const remoteAutoNoEsbuild = await compileTarget(
          {
            name: 'remote-auto-jsx-no-esbuild',
            type: 'service',
            entrypoint: 'services/remote-auto-jsx/src/main.ts',
            workdir: 'services/remote-auto-jsx',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(remoteAutoNoEsbuild.success, true, remoteAutoNoEsbuild.error);
        assertEquals(remoteAutoNoEsbuild.bundled, false);
        assertEquals(autoJsxViewHits, autoJsxHitsBeforeCached);
        assertEquals(npmRegistryHits, 0);
        assertEquals(
          remoteAutoNoEsbuild.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        noEsbuildAutoRemoteBinPath = remoteAutoNoEsbuild.outputPath;

        const localAutoNoEsbuild = await compileTarget(
          {
            name: 'local-auto-jsx-no-esbuild',
            type: 'service',
            entrypoint: 'services/local-auto-jsx/src/main.ts',
            workdir: 'services/local-auto-jsx',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(localAutoNoEsbuild.success, true, localAutoNoEsbuild.error);
        assertEquals(localAutoNoEsbuild.bundled, false);
        assertEquals(npmRegistryHits, 0);
        assertEquals(
          localAutoNoEsbuild.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        noEsbuildAutoLocalBinPath = localAutoNoEsbuild.outputPath;

        const ignoreJsxSvc = join(remoteProject, 'services', 'local-jsx-ignore-no-esbuild');
        await Deno.mkdir(join(ignoreJsxSvc, 'src'), { recursive: true });
        await Deno.mkdir(join(ignoreJsxSvc, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(ignoreJsxSvc, 'lib', 'real-leaf.ts'),
          leafWorkerSource('real-leaf'),
        );
        await Deno.writeTextFile(
          join(ignoreJsxSvc, 'lib', 'decoy-leaf.ts'),
          leafWorkerSource('decoy-leaf'),
        );
        await Deno.writeTextFile(
          join(ignoreJsxSvc, 'lib', 'worker.tsx'),
          `// deno-lint-ignore-file
const spawnReal = () => {
  const w = new Worker(new URL('./real-leaf.ts', import.meta.url).href, { type: 'module' });
  return new Promise<string>((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
};
self.onmessage = async () => {
  // deno-lint-ignore
  const leaf = await spawnReal();
  const jsxNode = (
    <span>
      It's https://example.org/ new Worker(new URL('./decoy-leaf.ts', import.meta.url))
    </span>
  );
  const val = await jsxNode;
  self.postMessage(\`\${val}:\${leaf}\`);
};
`,
        );
        await Deno.writeTextFile(
          join(ignoreJsxSvc, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.tsx', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
        const ignoreJsxNoEsbuild = await compileTarget(
          {
            name: 'local-jsx-ignore-no-esbuild',
            type: 'service',
            entrypoint: 'services/local-jsx-ignore-no-esbuild/src/main.ts',
            workdir: 'services/local-jsx-ignore-no-esbuild',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(ignoreJsxNoEsbuild.success, true, ignoreJsxNoEsbuild.error);
        assertEquals(ignoreJsxNoEsbuild.bundled, false);
        assertEquals(npmRegistryHits, 0);
        assertEquals(
          ignoreJsxNoEsbuild.includedPaths?.includes(
            'services/local-jsx-ignore-no-esbuild/lib/real-leaf.ts',
          ),
          true,
        );
        assertEquals(
          ignoreJsxNoEsbuild.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        assertEquals(
          ignoreJsxNoEsbuild.includedPaths?.includes(
            'services/local-jsx-ignore-no-esbuild/lib/decoy-leaf.ts',
          ),
          false,
        );
        noEsbuildIgnoreLocalBinPath = ignoreJsxNoEsbuild.outputPath;

        // 1q. Empty statements (`;`) in JSX, unicode leading whitespace before lint-ignore, and dual `text`+ESM in `data:` URLs.
        const semiJsxSvc = join(remoteProject, 'services', 'r21-semi-jsx');
        await Deno.mkdir(join(semiJsxSvc, 'src'), { recursive: true });
        await Deno.mkdir(join(semiJsxSvc, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(semiJsxSvc, 'lib', 'real-leaf.ts'),
          leafWorkerSource('real-leaf'),
        );
        await Deno.writeTextFile(
          join(semiJsxSvc, 'lib', 'decoy-leaf.ts'),
          leafWorkerSource('decoy-leaf'),
        );
        await Deno.writeTextFile(
          join(semiJsxSvc, 'lib', 'worker.tsx'),
          `;
self.onmessage = async () => {
  ;
  const w = new Worker(new URL('./real-leaf.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise<string>((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  const val = await (
    <span>
      It's https://example.org/ new Worker(new URL('./decoy-leaf.ts', import.meta.url))
    </span>
  );
  self.postMessage(\`\${val}:\${leaf}\`);
};
`,
        );
        await Deno.writeTextFile(
          join(semiJsxSvc, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.tsx', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
        const semiCached = await compileTarget(
          {
            name: 'r21-semi-jsx-cached',
            type: 'service',
            entrypoint: 'services/r21-semi-jsx/src/main.ts',
            workdir: 'services/r21-semi-jsx',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(semiCached.success, true, semiCached.error);
        assertEquals(semiCached.bundled, false);
        assertEquals(npmRegistryHits, 0);
        assertEquals(
          semiCached.includedPaths?.includes('services/r21-semi-jsx/lib/real-leaf.ts'),
          true,
        );
        assertEquals(
          semiCached.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        assertEquals(
          semiCached.includedPaths?.includes('services/r21-semi-jsx/lib/decoy-leaf.ts'),
          false,
        );
        semiJsxCachedBinPath = semiCached.outputPath;

        for (
          const [svcName, workerExt, extraName] of [
            ['r21-semi-auto-tsx', 'tsx', 'extra.ts'],
            ['r21-semi-auto-jsx', 'jsx', 'extra.js'],
          ] as const
        ) {
          const autoSvc = join(remoteProject, 'services', svcName);
          await Deno.mkdir(join(autoSvc, 'src'), { recursive: true });
          await Deno.mkdir(join(autoSvc, 'lib'), { recursive: true });
          await Deno.writeTextFile(join(autoSvc, 'lib', extraName), leafWorkerSource('extra'));
          await Deno.writeTextFile(
            join(autoSvc, 'lib', `worker.${workerExt}`),
            `;
self.onmessage = async () => {
  ;
  const w = new Worker(new URL('./${extraName}', import.meta.url).href, { type: 'module' });
  const extra = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  const val = await (<span />);
  self.postMessage(\`\${val}:\${extra}\`);
};
`,
          );
          await Deno.writeTextFile(
            join(autoSvc, 'src', 'main.ts'),
            `const w = new Worker(new URL('../lib/worker.${workerExt}', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
          );
          const compiled = await compileTarget(
            {
              name: svcName,
              type: 'service',
              entrypoint: `services/${svcName}/src/main.ts`,
              workdir: `services/${svcName}`,
              permissions: ['--allow-all'],
            },
            {
              projectRoot: remoteProject,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(compiled.success, true, compiled.error);
          assertEquals(compiled.bundled, false);
          assertEquals(npmRegistryHits, 0);
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/${extraName}`),
            true,
          );
          assertEquals(
            compiled.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
            true,
          );
          if (svcName === 'r21-semi-auto-tsx') {
            semiAutoTsxBinPath = compiled.outputPath;
          } else {
            semiAutoJsxBinPath = compiled.outputPath;
          }
        }

        // Dual `text` + ESM of same URL inside fragmented `data:` module (both orders) + local->data.
        const dualDataCases = [
          {
            svcName: 'r21-data-dual-text-first',
            remotePath: 'data-dual-text-first-mid.ts',
            hitsBefore: dataDualTextFirstHits,
            hitsAfterFn: () => dataDualTextFirstHits,
          },
          {
            svcName: 'r21-data-dual-esm-first',
            remotePath: 'data-dual-esm-first-mid.ts',
            hitsBefore: dataDualEsmFirstHits,
            hitsAfterFn: () => dataDualEsmFirstHits,
          },
        ] as const;
        for (const dualCase of dualDataCases) {
          const svcDir = join(remoteProject, 'services', dualCase.svcName);
          await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
          await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
          await Deno.writeTextFile(
            join(svcDir, 'lib', 'worker.ts'),
            relayWorkerSource(
              `import { spawnChild } from '${remoteOrigin}/${dualCase.remotePath}';`,
            ),
          );
          await Deno.writeTextFile(
            join(svcDir, 'src', 'main.ts'),
            `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
          );
          const warmDual = await new Deno.Command('deno', {
            args: [
              'cache',
              '--no-lock',
              '--allow-import',
              '--unstable-raw-imports',
              `--config=${join(remoteProject, 'deno.json')}`,
              `http://127.0.0.1:${port}/${dualCase.remotePath}`,
            ],
            stdin: 'null',
            stdout: 'piped',
            stderr: 'piped',
          }).output();
          assertEquals(warmDual.success, true, new TextDecoder().decode(warmDual.stderr));
          assertEquals(dualCase.hitsAfterFn(), dualCase.hitsBefore + 1);
          const dualSharedHitsBefore = dualTextEsmHits;

          const compiled = await compileTarget(
            {
              name: dualCase.svcName,
              type: 'service',
              entrypoint: `services/${dualCase.svcName}/src/main.ts`,
              workdir: `services/${dualCase.svcName}`,
              permissions: ['--allow-all'],
            },
            {
              projectRoot: remoteProject,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(compiled.success, true, compiled.error);
          assertEquals(compiled.bundled, false);
          assertEquals(dualCase.hitsAfterFn(), dualCase.hitsBefore + 1);
          assertEquals(dualTextEsmHits, dualSharedHitsBefore);
          assertEquals(npmRegistryHits, 0);
          assertEquals(
            compiled.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
            true,
          );
          if (dualCase.svcName === 'r21-data-dual-text-first') {
            dataDualTextFirstBinPath = compiled.outputPath;
          } else {
            dataDualEsmFirstBinPath = compiled.outputPath;
          }
        }

        const localDataDualSvc = join(remoteProject, 'services', 'r21-local-data-dual');
        await Deno.mkdir(join(localDataDualSvc, 'src'), { recursive: true });
        await Deno.mkdir(join(localDataDualSvc, 'lib'), { recursive: true });
        const localDataDualUrl = `data:application/typescript;base64,${
          btoa(
            `import rawSrc from "${remoteOrigin}/dual-text-esm.ts" with { type: "text" };\nimport { spawnChild as baseSpawn } from "${remoteOrigin}/dual-text-esm.ts";\nexport function spawnChild() {\n  if (!rawSrc.includes("spawnChild")) throw new Error("missing text");\n  return baseSpawn();\n}\n`,
          )
        }#v1`;
        await Deno.writeTextFile(
          join(localDataDualSvc, 'lib', 'worker.ts'),
          relayWorkerSource(`import { spawnChild } from ${JSON.stringify(localDataDualUrl)};`),
        );
        await Deno.writeTextFile(
          join(localDataDualSvc, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
        const dualSharedHitsBeforeLocal = dualTextEsmHits;
        const localDataDualCompiled = await compileTarget(
          {
            name: 'r21-local-data-dual',
            type: 'service',
            entrypoint: 'services/r21-local-data-dual/src/main.ts',
            workdir: 'services/r21-local-data-dual',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: remoteProject,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(localDataDualCompiled.success, true, localDataDualCompiled.error);
        assertEquals(localDataDualCompiled.bundled, false);
        assertEquals(dualTextEsmHits, dualSharedHitsBeforeLocal);
        assertEquals(npmRegistryHits, 0);
        assertEquals(
          localDataDualCompiled.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
          true,
        );
        localDataDualBinPath = localDataDualCompiled.outputPath;

        // Unicode leading whitespace (`U+00A0` NBSP / `U+000C` FF) before `// deno-lint-ignore-file`.
        for (
          const [svcName, workerExt, leadingWs] of [
            ['r21-nbsp-ignore-tsx', 'tsx', '\u00a0'],
            ['r21-ff-ignore-jsx', 'jsx', '\u000c'],
          ] as const
        ) {
          const svcDir = join(remoteProject, 'services', svcName);
          await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
          await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
          await Deno.writeTextFile(join(svcDir, 'lib', 'real-leaf.ts'), leafWorkerSource('real'));
          await Deno.writeTextFile(
            join(svcDir, 'lib', 'decoy-leaf.ts'),
            leafWorkerSource('decoy'),
          );
          await Deno.writeTextFile(
            join(svcDir, 'lib', `worker.${workerExt}`),
            `${leadingWs}// deno-lint-ignore-file
;
self.onmessage = async () => {
  const w = new Worker(new URL('./real-leaf.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  const val = await (
    <div>
      <code>new Worker(new URL('./decoy-leaf.ts', import.meta.url))</code>
    </div>
  );
  self.postMessage(\`\${val}:\${leaf}\`);
};
`,
          );
          await Deno.writeTextFile(
            join(svcDir, 'src', 'main.ts'),
            `const w = new Worker(new URL('../lib/worker.${workerExt}', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
          );
          const compiled = await compileTarget(
            {
              name: svcName,
              type: 'service',
              entrypoint: `services/${svcName}/src/main.ts`,
              workdir: `services/${svcName}`,
              permissions: ['--allow-all'],
            },
            {
              projectRoot: remoteProject,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(compiled.success, true, compiled.error);
          assertEquals(compiled.bundled, false);
          assertEquals(npmRegistryHits, 0);
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/real-leaf.ts`),
            true,
          );
          assertEquals(
            compiled.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
            true,
          );
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/decoy-leaf.ts`),
            false,
          );
          if (svcName === 'r21-nbsp-ignore-tsx') {
            nbspIgnoreTsxBinPath = compiled.outputPath;
          } else {
            ffIgnoreJsxBinPath = compiled.outputPath;
          }
        }
      } finally {
        Deno.env.set('DENO_DIR', cacheDir);
        if (prevNpmRegistry === undefined) {
          Deno.env.delete('NPM_CONFIG_REGISTRY');
        } else {
          Deno.env.set('NPM_CONFIG_REGISTRY', prevNpmRegistry);
        }
      }

      const semiReqBundle = await compileTarget(
        {
          name: 'r21-semi-jsx-reqbundle',
          type: 'service',
          entrypoint: 'services/r21-semi-jsx/src/main.ts',
          workdir: 'services/r21-semi-jsx',
          permissions: ['--allow-all'],
        },
        {
          projectRoot: remoteProject,
          binDir,
          requireBundle: true,
          bundleExternal: [],
          bundleExternalImports: {},
        },
      );
      assertEquals(semiReqBundle.success, true, semiReqBundle.error);
      assertEquals(semiReqBundle.bundled, true);
      assertEquals(
        semiReqBundle.includedPaths?.includes('services/r21-semi-jsx/lib/real-leaf.ts'),
        true,
      );
      assertEquals(
        semiReqBundle.includedPaths?.includes('services/remote-mid-worker/lib/leaf.ts'),
        true,
      );
      assertEquals(
        semiReqBundle.includedPaths?.includes('services/r21-semi-jsx/lib/decoy-leaf.ts'),
        false,
      );
      semiJsxReqBundleBinPath = semiReqBundle.outputPath;

      // 1r. Workspace-local TMPDIR with `catalog:` members must not break JSX SWC emission, and JSX emit failures must fail closed.
      await Deno.mkdir(join(wsTmpRoot, 'tmp'), { recursive: true });
      await Deno.mkdir(join(wsTmpRoot, 'lib'), { recursive: true });
      await Deno.mkdir(join(wsTmpRoot, 'packages', 'member'), { recursive: true });
      await Deno.writeTextFile(
        join(wsTmpRoot, 'deno.json'),
        JSON.stringify(
          {
            workspace: ['./packages/member'],
            catalog: { demo: 'npm:chalk@^5.4.1' },
            nodeModulesDir: 'none',
            compilerOptions: {
              jsx: 'react-jsx',
              jsxImportSource: '@fixture/view',
            },
            imports: {
              'https://example.test/remote-spawn-leaf.ts': './lib/spawn-leaf.ts',
              '@fixture/view/jsx-runtime': './lib/jsx-runtime.ts',
            },
          },
          null,
          2,
        ),
      );
      await Deno.writeTextFile(
        join(wsTmpRoot, 'packages', 'member', 'deno.json'),
        JSON.stringify(
          {
            name: '@ws/member',
            exports: './mod.ts',
            imports: { demo: 'catalog:' },
          },
          null,
          2,
        ),
      );
      await Deno.writeTextFile(
        join(wsTmpRoot, 'packages', 'member', 'mod.ts'),
        `export const member = 'ok';\n`,
      );
      await Deno.writeTextFile(join(wsTmpRoot, 'lib', 'leaf.ts'), leafWorkerSource('leaf'));
      await Deno.writeTextFile(
        join(wsTmpRoot, 'lib', 'spawn-leaf.ts'),
        `export async function spawnChild() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  return \`mixed:\${leaf}\`;
}
`,
      );
      await Deno.writeTextFile(
        join(wsTmpRoot, 'lib', 'jsx-runtime.ts'),
        `import { spawnChild as baseSpawn } from './spawn-leaf.ts';
export function jsx(_type: unknown, _props: unknown): Promise<string> {
  return baseSpawn();
}
export const jsxs = jsx;
export const jsxDEV = jsx;
export namespace JSX {
  export type Element = Promise<string>;
  export interface IntrinsicElements {
    [elemName: string]: Record<string, unknown>;
  }
}
`,
      );

      for (
        const [svcName, workerExt, helperName, extraName] of [
          ['ws-tsx', 'tsx', 'helper.ts', 'extra.ts'],
          ['ws-jsx', 'jsx', 'helper.js', 'extra.js'],
        ] as const
      ) {
        const svcDir = join(wsTmpRoot, 'services', svcName);
        await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
        await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(svcDir, 'lib', helperName),
          `export const tag = 'ok';\n`,
        );
        await Deno.writeTextFile(
          join(svcDir, 'lib', extraName),
          leafWorkerSource('extra'),
        );
        await Deno.writeTextFile(
          join(svcDir, 'lib', 'decoy.ts'),
          leafWorkerSource('decoy'),
        );
        await Deno.writeTextFile(
          join(svcDir, 'lib', `worker.${workerExt}`),
          `import { tag } from './${helperName}';
self.onmessage = async () => {
  let extraPromise;
  const val = await (
    <div>
      <span>It's ready {(extraPromise = new Promise((resolve, reject) => {
        const w = new Worker(new URL('./${extraName}', import.meta.url).href, { type: 'module' });
        w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
        w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
        w.postMessage('go');
      }))}</span>
      <code>new Worker(new URL('./decoy.ts', import.meta.url))</code>
    </div>
  );
  const extra = await extraPromise;
  self.postMessage(\`\${val}:\${tag}:\${extra}\`);
};
`,
        );
        await Deno.writeTextFile(
          join(svcDir, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.${workerExt}', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
      }

      const wsRemoteSvc = join(wsTmpRoot, 'services', 'ws-remote');
      await Deno.mkdir(join(wsRemoteSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(wsRemoteSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(wsRemoteSvc, 'lib', 'worker.ts'),
        relayWorkerSource(`import { spawnChild } from '${remoteOrigin}/mid.ts';`),
      );
      await Deno.writeTextFile(
        join(wsRemoteSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
      );

      const wsBrokenSvc = join(wsTmpRoot, 'services', 'ws-broken-jsx');
      await Deno.mkdir(join(wsBrokenSvc, 'src'), { recursive: true });
      await Deno.mkdir(join(wsBrokenSvc, 'lib'), { recursive: true });
      await Deno.writeTextFile(
        join(wsBrokenSvc, 'lib', 'worker.tsx'),
        `export const broken = <div>;\n`,
      );
      await Deno.writeTextFile(
        join(wsBrokenSvc, 'src', 'main.ts'),
        `const w = new Worker(new URL('../lib/worker.tsx', import.meta.url).href, { type: 'module' });
console.log(String(Boolean(w)));
`,
      );

      Deno.env.set('TMPDIR', join(wsTmpRoot, 'tmp'));
      try {
        Deno.env.set('DENO_DIR', noEsbuildCacheDir);
        Deno.env.set('NPM_CONFIG_REGISTRY', `http://127.0.0.1:${port}/npm-registry`);
        try {
          const cacheWsMid = await new Deno.Command('deno', {
            args: [
              'cache',
              '--no-lock',
              '--allow-import',
              `--config=${join(wsTmpRoot, 'deno.json')}`,
              `http://127.0.0.1:${port}/mid.ts`,
            ],
            stdin: 'null',
            stdout: 'piped',
            stderr: 'piped',
          }).output();
          assertEquals(cacheWsMid.success, true, new TextDecoder().decode(cacheWsMid.stderr));

          for (
            const [svcName, extraName] of [
              ['ws-tsx', 'extra.ts'],
              ['ws-jsx', 'extra.js'],
            ] as const
          ) {
            const compiled = await compileTarget(
              {
                name: `${svcName}-cached`,
                type: 'service',
                entrypoint: `services/${svcName}/src/main.ts`,
                workdir: `services/${svcName}`,
                permissions: ['--allow-all'],
              },
              {
                projectRoot: wsTmpRoot,
                binDir,
                cachedOnly: true,
                bundleExternal: [],
                bundleExternalImports: {},
              },
            );
            assertEquals(compiled.success, true, compiled.error);
            assertEquals(compiled.bundled, false);
            assertEquals(npmRegistryHits, 0);
            assertEquals(
              compiled.includedPaths?.includes(`services/${svcName}/lib/${extraName}`),
              true,
            );
            assertEquals(compiled.includedPaths?.includes('lib/leaf.ts'), true);
            assertEquals(
              compiled.includedPaths?.includes(`services/${svcName}/lib/decoy.ts`),
              false,
            );
            if (svcName === 'ws-tsx') {
              wsTsxCachedBinPath = compiled.outputPath;
            } else {
              wsJsxCachedBinPath = compiled.outputPath;
            }
          }

          const wsRemoteCompiled = await compileTarget(
            {
              name: 'ws-remote-cached',
              type: 'service',
              entrypoint: 'services/ws-remote/src/main.ts',
              workdir: 'services/ws-remote',
              permissions: ['--allow-all'],
            },
            {
              projectRoot: wsTmpRoot,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(wsRemoteCompiled.success, true, wsRemoteCompiled.error);
          assertEquals(wsRemoteCompiled.bundled, false);
          assertEquals(npmRegistryHits, 0);
          assertEquals(wsRemoteCompiled.includedPaths?.includes('lib/leaf.ts'), true);
          wsRemoteCachedBinPath = wsRemoteCompiled.outputPath;

          const brokenCachedFail = await compileTarget(
            {
              name: 'ws-broken-jsx-cached',
              type: 'service',
              entrypoint: 'services/ws-broken-jsx/src/main.ts',
              workdir: 'services/ws-broken-jsx',
              permissions: ['--allow-all'],
            },
            {
              projectRoot: wsTmpRoot,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(brokenCachedFail.success, false);
          assertEquals(brokenCachedFail.bundled, false);
          assertStringIncludes(brokenCachedFail.error ?? '', 'Failed to transpile JSX module');
          assertEquals(
            await Deno.stat(brokenCachedFail.outputPath).then(() => true, () => false),
            false,
          );
          assertEquals(
            await Deno.stat(join(wsTmpRoot, '.compile-ws-broken-jsx-cached.json'))
              .then(() => true, () => false),
            false,
          );
        } finally {
          Deno.env.set('DENO_DIR', cacheDir);
          if (prevNpmRegistry === undefined) {
            Deno.env.delete('NPM_CONFIG_REGISTRY');
          } else {
            Deno.env.set('NPM_CONFIG_REGISTRY', prevNpmRegistry);
          }
        }

        for (
          const [svcName, extraName] of [
            ['ws-tsx', 'extra.ts'],
            ['ws-jsx', 'extra.js'],
          ] as const
        ) {
          const compiled = await compileTarget(
            {
              name: `${svcName}-reqbundle`,
              type: 'service',
              entrypoint: `services/${svcName}/src/main.ts`,
              workdir: `services/${svcName}`,
              permissions: ['--allow-all'],
            },
            {
              projectRoot: wsTmpRoot,
              binDir,
              requireBundle: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(compiled.success, true, compiled.error);
          assertEquals(compiled.bundled, true);
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/${extraName}`),
            true,
          );
          assertEquals(compiled.includedPaths?.includes('lib/leaf.ts'), true);
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/decoy.ts`),
            false,
          );
          if (svcName === 'ws-tsx') {
            wsTsxReqBundleBinPath = compiled.outputPath;
          } else {
            wsJsxReqBundleBinPath = compiled.outputPath;
          }
        }

        const brokenReqBundleFail = await compileTarget(
          {
            name: 'ws-broken-jsx-reqbundle',
            type: 'service',
            entrypoint: 'services/ws-broken-jsx/src/main.ts',
            workdir: 'services/ws-broken-jsx',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: wsTmpRoot,
            binDir,
            requireBundle: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(brokenReqBundleFail.success, false);
        assertEquals(brokenReqBundleFail.bundled, false);
        assertStringIncludes(brokenReqBundleFail.error ?? '', 'Failed to transpile JSX module');
        assertEquals(
          await Deno.stat(brokenReqBundleFail.outputPath).then(() => true, () => false),
          false,
        );
        assertEquals(
          await Deno.stat(join(wsTmpRoot, '.compile-ws-broken-jsx-reqbundle.json'))
            .then(() => true, () => false),
          false,
        );
      } finally {
        if (prevTmpDir === undefined) {
          Deno.env.delete('TMPDIR');
        } else {
          Deno.env.set('TMPDIR', prevTmpDir);
        }
      }

      // 1s. `Object.prototype` import-map aliases (`constructor`, `toString`, `__proto__`), trailing-slash/type refs,
      // and offline `data:text/tsx` dual-import JSX emit failure propagation.
      await Deno.mkdir(join(protoAliasRoot, 'lib'), { recursive: true });
      const protoImports: Record<string, string> = Object.create(null);
      protoImports['constructor'] = './lib/label.ts';
      protoImports['toString'] = './lib/label.ts';
      protoImports['__proto__'] = './lib/label.ts';
      protoImports['https://example.test/remote-spawn-leaf.ts'] = './lib/spawn-leaf.ts';
      await Deno.writeTextFile(
        join(protoAliasRoot, 'deno.json'),
        JSON.stringify(
          {
            nodeModulesDir: 'none',
            compilerOptions: {
              jsx: 'react',
              jsxFactory: 'h',
            },
            imports: protoImports,
          },
          null,
          2,
        ),
      );
      await Deno.writeTextFile(
        join(protoAliasRoot, 'lib', 'label.ts'),
        `export const label = 'ok';\n`,
      );
      await Deno.writeTextFile(join(protoAliasRoot, 'lib', 'leaf.ts'), leafWorkerSource('leaf'));
      await Deno.writeTextFile(
        join(protoAliasRoot, 'lib', 'spawn-leaf.ts'),
        `export async function spawnChild() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  const leaf = await new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
  return \`mixed:\${leaf}\`;
}
`,
      );

      for (
        const [svcName, workerExt, extraName, includeSlashAndTypeRef] of [
          ['proto-tsx', 'tsx', 'extra.ts', true],
          ['proto-jsx', 'jsx', 'extra.js', false],
        ] as const
      ) {
        const svcDir = join(protoAliasRoot, 'services', svcName);
        await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
        await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
        await Deno.writeTextFile(join(svcDir, 'lib', extraName), leafWorkerSource('extra'));
        await Deno.writeTextFile(join(svcDir, 'lib', 'decoy.ts'), leafWorkerSource('decoy'));
        await Deno.writeTextFile(
          join(svcDir, 'lib', `worker.${workerExt}`),
          `/// <reference types="npm:@types/node" />\nimport { label as ctorLabel } from 'constructor';
import { label as toStrLabel } from 'toString';
import { label as protoLabel } from '__proto__';
import { spawnChild } from 'https://example.test/remote-spawn-leaf.ts';
${
            includeSlashAndTypeRef
              ? `import { slashTag } from '${remoteOrigin}/trailing-slash-helper/';\n`
              : ''
          }const h = (_tag${workerExt === 'tsx' ? ': unknown' : ''}, _props${
            workerExt === 'tsx' ? ': Record<string, unknown> | null' : ''
          }) => spawnChild();
self.onmessage = async () => {
  let extraPromise;
  const val = await (
    <div>
      It's ready {(extraPromise = new Promise((resolve, reject) => {
        const w = new Worker(new URL('./${extraName}', import.meta.url).href, { type: 'module' });
        w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
        w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
        w.postMessage('go');
      }))}
      <code>new Worker(new URL('./decoy.ts', import.meta.url))</code>
    </div>
  );
  const extra = await extraPromise;
  self.postMessage(\`\${val}:\${ctorLabel}:\${toStrLabel}:\${protoLabel}:${
            includeSlashAndTypeRef ? '${slashTag}:' : ''
          }\${extra}\`);
};
`,
        );
        await Deno.writeTextFile(
          join(svcDir, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.${workerExt}', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
      }

      const dataTsxValidUrl = `data:text/tsx;base64,${
        btoa(
          `/** @jsx h */\nimport { label as ctorLabel } from 'constructor';\nimport rawSrc from '${remoteOrigin}/dual-shared.ts' with { type: 'text' };\nimport { spawnChild as baseSpawn } from '${remoteOrigin}/dual-shared.ts';\nconst h = (_tag: unknown, _props: Record<string, unknown> | null) => ({ ok: true });\nexport async function spawnChild() {\n  const node = <span />;\n  if (!node.ok || !rawSrc.includes('spawnChild')) throw new Error('missing text');\n  const base = await baseSpawn();\n  return \`\${base}:\${ctorLabel}\`;\n}\n`,
        )
      }#v1`;
      const dataTsxFailUrl = `data:text/tsx;base64,${
        btoa(
          `/** @jsxRuntime precompile */\nimport rawSrc from '${remoteOrigin}/dual-shared.ts' with { type: 'text' };\nimport { spawnChild as baseSpawn } from '${remoteOrigin}/dual-shared.ts';\nexport async function spawnChild() {\n  const node = <span />;\n  if (!node || !rawSrc.includes('spawnChild')) throw new Error('missing text');\n  return baseSpawn();\n}\n`,
        )
      }#v1`;

      for (
        const [svcName, targetDataUrl] of [
          ['data-tsx-dual-ok', dataTsxValidUrl],
          ['data-tsx-dual-fail', dataTsxFailUrl],
        ] as const
      ) {
        const svcDir = join(protoAliasRoot, 'services', svcName);
        await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
        await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(svcDir, 'lib', 'worker.ts'),
          relayWorkerSource(`import { spawnChild } from ${JSON.stringify(targetDataUrl)};`),
        );
        await Deno.writeTextFile(
          join(svcDir, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
      }

      const badRemoteFailSpecs = [
        ['bad-data-tsx-dual', `http://127.0.0.1:${port}/bad-data-tsx-dual-mid.ts`],
        ['bad-data-jsx-esm', `http://127.0.0.1:${port}/bad-data-jsx-esm-mid.ts`],
        ['bad-remote-jsx', `http://127.0.0.1:${port}/bad-remote-jsx-mid.tsx`],
      ] as const;
      for (const [svcName, midUrl] of badRemoteFailSpecs) {
        const svcDir = join(protoAliasRoot, 'services', svcName);
        await Deno.mkdir(join(svcDir, 'src'), { recursive: true });
        await Deno.mkdir(join(svcDir, 'lib'), { recursive: true });
        await Deno.writeTextFile(
          join(svcDir, 'lib', 'worker.ts'),
          relayWorkerSource(`import { spawnChild } from ${JSON.stringify(midUrl)};`),
        );
        await Deno.writeTextFile(
          join(svcDir, 'src', 'main.ts'),
          `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
        );
      }

      Deno.env.set('DENO_DIR', noEsbuildCacheDir);
      Deno.env.set('NPM_CONFIG_REGISTRY', `http://127.0.0.1:${port}/npm-registry`);
      try {
        for (
          const cacheTarget of [
            `http://127.0.0.1:${port}/trailing-slash-helper/`,
            `http://127.0.0.1:${port}/dual-shared.ts`,
          ]
        ) {
          const cacheOut = await new Deno.Command('deno', {
            args: [
              'cache',
              '--no-lock',
              '--allow-import',
              `--config=${join(protoAliasRoot, 'deno.json')}`,
              cacheTarget,
            ],
            stdin: 'null',
            stdout: 'piped',
            stderr: 'piped',
          }).output();
          assertEquals(cacheOut.success, true, new TextDecoder().decode(cacheOut.stderr));
        }
        assertEquals(trailingSlashHits, 1);
        assertEquals(dualSharedHits, 1);

        // Pre-populate DENO_DIR/remote for the broken JSX HTTP intermediaries via `deno test --no-run`
        // (which caches the remote files without invoking JSX SWC emit).
        for (const [svcName] of badRemoteFailSpecs) {
          const primeOut = await new Deno.Command('deno', {
            args: [
              'test',
              '--no-run',
              '--no-check',
              '--no-lock',
              '--allow-import',
              `--config=${join(protoAliasRoot, 'deno.json')}`,
              join(protoAliasRoot, 'services', svcName, 'lib', 'worker.ts'),
            ],
            stdin: 'null',
            stdout: 'piped',
            stderr: 'piped',
          }).output();
          assertEquals(primeOut.success, true, new TextDecoder().decode(primeOut.stderr));
        }

        for (
          const [svcName, extraName] of [
            ['proto-tsx', 'extra.ts'],
            ['proto-jsx', 'extra.js'],
          ] as const
        ) {
          const compiled = await compileTarget(
            {
              name: `${svcName}-cached`,
              type: 'service',
              entrypoint: `services/${svcName}/src/main.ts`,
              workdir: `services/${svcName}`,
              permissions: ['--allow-all'],
            },
            {
              projectRoot: protoAliasRoot,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(compiled.success, true, compiled.error);
          assertEquals(compiled.bundled, false);
          assertEquals(npmRegistryHits, 0);
          assertEquals(trailingSlashHits, 1);
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/${extraName}`),
            true,
          );
          assertEquals(compiled.includedPaths?.includes('lib/leaf.ts'), true);
          assertEquals(
            compiled.includedPaths?.includes(`services/${svcName}/lib/decoy.ts`),
            false,
          );
          if (svcName === 'proto-tsx') {
            protoTsxCachedBinPath = compiled.outputPath;
          } else {
            protoJsxCachedBinPath = compiled.outputPath;
          }
        }

        const dataTsxDualOk = await compileTarget(
          {
            name: 'data-tsx-dual-ok',
            type: 'service',
            entrypoint: 'services/data-tsx-dual-ok/src/main.ts',
            workdir: 'services/data-tsx-dual-ok',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: protoAliasRoot,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(dataTsxDualOk.success, true, dataTsxDualOk.error);
        assertEquals(dataTsxDualOk.bundled, false);
        assertEquals(npmRegistryHits, 0);
        assertEquals(dualSharedHits, 1);
        assertEquals(dataTsxDualOk.includedPaths?.includes('lib/leaf.ts'), true);
        dataTsxDualOkBinPath = dataTsxDualOk.outputPath;

        const dataTsxDualFail = await compileTarget(
          {
            name: 'data-tsx-dual-fail',
            type: 'service',
            entrypoint: 'services/data-tsx-dual-fail/src/main.ts',
            workdir: 'services/data-tsx-dual-fail',
            permissions: ['--allow-all'],
          },
          {
            projectRoot: protoAliasRoot,
            binDir,
            cachedOnly: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(dataTsxDualFail.success, false);
        assertEquals(dataTsxDualFail.bundled, false);
        assertStringIncludes(
          dataTsxDualFail.error ?? '',
          'Failed to transpile JSX module for dual-import discovery',
        );
        assertEquals(
          await Deno.stat(dataTsxDualFail.outputPath).then(() => true, () => false),
          false,
        );
        assertEquals(
          await Deno.stat(join(protoAliasRoot, '.compile-data-tsx-dual-fail.json'))
            .then(() => true, () => false),
          false,
        );

        for (const [svcName] of badRemoteFailSpecs) {
          const failCached = await compileTarget(
            {
              name: `${svcName}-cached`,
              type: 'service',
              entrypoint: `services/${svcName}/src/main.ts`,
              workdir: `services/${svcName}`,
              permissions: ['--allow-all'],
            },
            {
              projectRoot: protoAliasRoot,
              binDir,
              cachedOnly: true,
              bundleExternal: [],
              bundleExternalImports: {},
            },
          );
          assertEquals(failCached.success, false, `${svcName}-cached unexpectedly succeeded`);
          assertEquals(failCached.bundled, false);
          assertEquals(npmRegistryHits, 0);
          assertStringIncludes((failCached.error ?? '').toLowerCase(), 'transpile');
          assertEquals(
            await Deno.stat(failCached.outputPath).then(() => true, () => false),
            false,
          );
          assertEquals(
            await Deno.stat(join(protoAliasRoot, `.compile-${svcName}-cached.json`))
              .then(() => true, () => false),
            false,
          );
        }
      } finally {
        Deno.env.set('DENO_DIR', cacheDir);
        if (prevNpmRegistry === undefined) {
          Deno.env.delete('NPM_CONFIG_REGISTRY');
        } else {
          Deno.env.set('NPM_CONFIG_REGISTRY', prevNpmRegistry);
        }
      }

      for (const [svcName] of badRemoteFailSpecs) {
        const failReqBundle = await compileTarget(
          {
            name: `${svcName}-reqbundle`,
            type: 'service',
            entrypoint: `services/${svcName}/src/main.ts`,
            workdir: `services/${svcName}`,
            permissions: ['--allow-all'],
          },
          {
            projectRoot: protoAliasRoot,
            binDir,
            requireBundle: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(failReqBundle.success, false, `${svcName}-reqbundle unexpectedly succeeded`);
        assertEquals(failReqBundle.bundled, false);
        assertStringIncludes((failReqBundle.error ?? '').toLowerCase(), 'transpile');
        assertEquals(
          await Deno.stat(failReqBundle.outputPath).then(() => true, () => false),
          false,
        );
        assertEquals(
          await Deno.stat(join(protoAliasRoot, `.compile-${svcName}-reqbundle.json`))
            .then(() => true, () => false),
          false,
        );
      }

      for (
        const [svcName, extraName] of [
          ['proto-tsx', 'extra.ts'],
          ['proto-jsx', 'extra.js'],
        ] as const
      ) {
        const compiled = await compileTarget(
          {
            name: `${svcName}-reqbundle`,
            type: 'service',
            entrypoint: `services/${svcName}/src/main.ts`,
            workdir: `services/${svcName}`,
            permissions: ['--allow-all'],
          },
          {
            projectRoot: protoAliasRoot,
            binDir,
            requireBundle: true,
            bundleExternal: [],
            bundleExternalImports: {},
          },
        );
        assertEquals(compiled.success, true, compiled.error);
        assertEquals(compiled.bundled, true);
        assertEquals(
          compiled.includedPaths?.includes(`services/${svcName}/lib/${extraName}`),
          true,
        );
        assertEquals(compiled.includedPaths?.includes('lib/leaf.ts'), true);
        assertEquals(
          compiled.includedPaths?.includes(`services/${svcName}/lib/decoy.ts`),
          false,
        );
        if (svcName === 'proto-tsx') {
          protoTsxReqBundleBinPath = compiled.outputPath;
        } else {
          protoJsxReqBundleBinPath = compiled.outputPath;
        }
      }
    } finally {
      await server.shutdown();
    }

    assertEquals(
      await runDetached(bundledBinPath, remoteProject, 'remote-mid-worker-bundled'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(cachedBinPath, remoteProject, 'remote-mid-worker-cached'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(dynCachedBinPath, remoteProject, 'remote-dyn-mid-cached'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(scopedDecoyBinPath, remoteProject, 'remote-scoped-worker-decoy'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(scopedOnlyBinPath, remoteProject, 'remote-scoped-worker-only'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(dynMixJsrWarmBinPath, remoteProject, 'remote-mix-jsr-warm'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(jsonStaticBinPath, remoteProject, 'remote-json-static'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(jsonDynWarmBinPath, remoteProject, 'remote-json-dyn'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(bridgeBinPath, remoteProject, 'remote-bridge-worker'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(doubleMapWarmBinPath, remoteProject, 'remote-double-map'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(dataMidBinPath, remoteProject, 'remote-data-mid'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(dataLocalBinPath, remoteProject, 'local-data-mid'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(importTypeMidBinPath, remoteProject, 'remote-import-type'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(localImportTypeBinPath, remoteProject, 'local-import-type'),
      '"local-leaf"',
    );
    assertEquals(
      await runDetached(dataFragBinPath, remoteProject, 'remote-data-frag'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(viewGenericTsxBinPath, remoteProject, 'remote-view-generic-tsx'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(viewGenericJsxBinPath, remoteProject, 'remote-view-generic-jsx'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(autoJsxRemoteBinPath, remoteProject, 'remote-auto-jsx'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(autoJsxLocalBinPath, remoteProject, 'local-auto-jsx'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(noextGoodJsxBinPath, remoteProject, 'remote-noext-good-jsx'),
      '"mixed:leaf"',
    );
    for (const rawBin of rawAssetReqBundleBinPaths) {
      assertEquals(
        await runDetached(rawBin.path, remoteProject, rawBin.label),
        '"mixed:leaf"',
      );
    }
    assertEquals(
      await runDetached(dualTextEsmOnlineBinPath, remoteProject, 'remote-dual-text-esm-online'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(dualTextEsmCachedBinPath, remoteProject, 'remote-dual-text-esm-cached'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(noEsbuildAutoRemoteBinPath, remoteProject, 'remote-auto-jsx-no-esbuild'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(noEsbuildAutoLocalBinPath, remoteProject, 'local-auto-jsx-no-esbuild'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(noEsbuildIgnoreLocalBinPath, remoteProject, 'local-jsx-ignore-no-esbuild'),
      '"mixed:leaf:real-leaf"',
    );
    assertEquals(
      await runDetached(semiJsxReqBundleBinPath, remoteProject, 'r21-semi-jsx-reqbundle'),
      '"mixed:leaf:real-leaf"',
    );
    assertEquals(
      await runDetached(semiJsxCachedBinPath, remoteProject, 'r21-semi-jsx-cached'),
      '"mixed:leaf:real-leaf"',
    );
    assertEquals(
      await runDetached(semiAutoTsxBinPath, remoteProject, 'r21-semi-auto-tsx'),
      '"mixed:leaf:extra"',
    );
    assertEquals(
      await runDetached(semiAutoJsxBinPath, remoteProject, 'r21-semi-auto-jsx'),
      '"mixed:leaf:extra"',
    );
    assertEquals(
      await runDetached(dataDualTextFirstBinPath, remoteProject, 'r21-data-dual-text-first'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(dataDualEsmFirstBinPath, remoteProject, 'r21-data-dual-esm-first'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(localDataDualBinPath, remoteProject, 'r21-local-data-dual'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(nbspIgnoreTsxBinPath, remoteProject, 'r21-nbsp-ignore-tsx'),
      '"mixed:leaf:real"',
    );
    assertEquals(
      await runDetached(ffIgnoreJsxBinPath, remoteProject, 'r21-ff-ignore-jsx'),
      '"mixed:leaf:real"',
    );
    assertEquals(
      await runDetached(wsTsxCachedBinPath, wsTmpRoot, 'ws-tsx-cached'),
      '"mixed:leaf:ok:extra"',
    );
    assertEquals(
      await runDetached(wsJsxCachedBinPath, wsTmpRoot, 'ws-jsx-cached'),
      '"mixed:leaf:ok:extra"',
    );
    assertEquals(
      await runDetached(wsRemoteCachedBinPath, wsTmpRoot, 'ws-remote-cached'),
      '"mixed:leaf"',
    );
    assertEquals(
      await runDetached(wsTsxReqBundleBinPath, wsTmpRoot, 'ws-tsx-reqbundle'),
      '"mixed:leaf:ok:extra"',
    );
    assertEquals(
      await runDetached(wsJsxReqBundleBinPath, wsTmpRoot, 'ws-jsx-reqbundle'),
      '"mixed:leaf:ok:extra"',
    );
    assertEquals(
      await runDetached(protoTsxCachedBinPath, protoAliasRoot, 'proto-tsx-cached'),
      '"mixed:leaf:ok:ok:ok:slash:extra"',
    );
    assertEquals(
      await runDetached(protoJsxCachedBinPath, protoAliasRoot, 'proto-jsx-cached'),
      '"mixed:leaf:ok:ok:ok:extra"',
    );
    assertEquals(
      await runDetached(protoTsxReqBundleBinPath, protoAliasRoot, 'proto-tsx-reqbundle'),
      '"mixed:leaf:ok:ok:ok:slash:extra"',
    );
    assertEquals(
      await runDetached(protoJsxReqBundleBinPath, protoAliasRoot, 'proto-jsx-reqbundle'),
      '"mixed:leaf:ok:ok:ok:extra"',
    );
    assertEquals(
      await runDetached(dataTsxDualOkBinPath, protoAliasRoot, 'data-tsx-dual-ok'),
      '"mixed:leaf:ok"',
    );

    // 2. External import map with relative keys rebases both key and value cleanly.
    const extMapProject = join(outer, 'ext-map-project');
    await Deno.mkdir(join(extMapProject, 'maps'), { recursive: true });
    await Deno.mkdir(join(extMapProject, 'src'), { recursive: true });
    await Deno.mkdir(join(extMapProject, 'lib'), { recursive: true });
    await Deno.writeTextFile(
      join(extMapProject, 'deno.json'),
      JSON.stringify({ nodeModulesDir: 'none', importMap: './maps/imports.json' }, null, 2),
    );
    await Deno.writeTextFile(
      join(extMapProject, 'maps', 'imports.json'),
      JSON.stringify({ imports: { '../lib/default.ts': '../lib/spawn.ts' } }, null, 2),
    );
    await Deno.writeTextFile(join(extMapProject, 'lib', 'decoy.ts'), leafWorkerSource('decoy'));
    await Deno.writeTextFile(join(extMapProject, 'lib', 'leaf.ts'), leafWorkerSource('leaf'));
    await Deno.writeTextFile(
      join(extMapProject, 'lib', 'default.ts'),
      `export function spawnChild() {
  const w = new Worker(new URL('./decoy.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(extMapProject, 'lib', 'spawn.ts'),
      `export function spawnChild() {
  const w = new Worker(new URL('./leaf.ts', import.meta.url).href, { type: 'module' });
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
    w.postMessage('go');
  });
}
`,
    );
    await Deno.writeTextFile(
      join(extMapProject, 'lib', 'worker.ts'),
      relayWorkerSource(`import { spawnChild } from './default.ts';`),
    );
    await Deno.writeTextFile(
      join(extMapProject, 'src', 'main.ts'),
      `const w = new Worker(new URL('../lib/worker.ts', import.meta.url).href, { type: 'module' });
const result = await new Promise((resolve, reject) => {
  w.onmessage = (e) => { w.terminate(); resolve(e.data); };
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message)); };
  w.postMessage('go');
});
console.log(JSON.stringify(result));
`,
    );

    const extMapCompiled = await compileTarget(
      {
        name: 'ext-map-worker',
        type: 'service',
        entrypoint: 'src/main.ts',
        workdir: '.',
        permissions: ['--allow-all'],
      },
      {
        projectRoot: extMapProject,
        binDir,
        bundleExternal: [],
        bundleExternalImports: {},
        requireBundle: true,
      },
    );
    assertEquals(extMapCompiled.success, true, extMapCompiled.error);
    assertEquals(extMapCompiled.bundled, true);
    assertEquals(extMapCompiled.includedPaths?.includes('lib/worker.ts'), true);
    assertEquals(extMapCompiled.includedPaths?.includes('lib/leaf.ts'), true);
    assertEquals(extMapCompiled.includedPaths?.includes('lib/decoy.ts'), false);
    assertEquals(
      await runDetached(extMapCompiled.outputPath, extMapProject, 'ext-map-worker'),
      '"leaf"',
    );
  } finally {
    if (prevDenoDir === undefined) {
      Deno.env.delete('DENO_DIR');
    } else {
      Deno.env.set('DENO_DIR', prevDenoDir);
    }
    if (prevJsrUrl === undefined) {
      Deno.env.delete('JSR_URL');
    } else {
      Deno.env.set('JSR_URL', prevJsrUrl);
    }
    if (prevNpmRegistry === undefined) {
      Deno.env.delete('NPM_CONFIG_REGISTRY');
    } else {
      Deno.env.set('NPM_CONFIG_REGISTRY', prevNpmRegistry);
    }
    if (prevTmpDir === undefined) {
      Deno.env.delete('TMPDIR');
    } else {
      Deno.env.set('TMPDIR', prevTmpDir);
    }
    await Deno.remove(outer, { recursive: true }).catch(() => {});
  }
});
