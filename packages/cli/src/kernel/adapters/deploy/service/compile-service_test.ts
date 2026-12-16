import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@^1';
import { dirname, join } from '@std/path';
import type { ServiceCompileInput } from '../../../ports/service-compiler-port.ts';
import { compileService, serviceProfile } from './compile-service.ts';

const linux = 'x86_64-unknown-linux-gnu';
const windows = 'x86_64-pc-windows-msvc';

Deno.test('service profiles use deterministic per-isolate caps and reject target conflicts', () => {
  assertEquals(serviceProfile(linux, 'auto').flagsArray, ['--max-old-space-size=1024']);
  assertEquals(serviceProfile(linux, 'auto').containerMemoryMb, undefined);
  assertEquals(serviceProfile(linux, 'linux-container', 333).flagsArray, [
    '--max-old-space-size=333',
  ]);
  assertEquals(serviceProfile(windows, 'auto', 333).flagsArray, [
    '--single-threaded',
    '--optimize-for-size',
    '--max-old-space-size=333',
    '--no-sparkplug',
  ]);
  assertThrows(() => serviceProfile(windows, 'linux-container'), Error, 'incompatible');
  assertThrows(() => serviceProfile(linux, 'windows-service'), Error, 'incompatible');
  for (const invalid of [0, -1, 2.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assertThrows(() => serviceProfile(linux, 'auto', invalid), Error, 'positive integer');
  }
});

async function fixture(test: (input: ServiceCompileInput) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'service-compile-test-' });
  try {
    await Deno.writeTextFile(join(root, 'deno.json'), '{}');
    await Deno.writeTextFile(join(root, 'deno.lock'), '{"version":"5"}');
    await test({
      root,
      entry: 'main.ts',
      out: 'dist/app',
      profile: 'auto',
      bundle: true,
      otel: false,
      unstableNet: false,
      permissions: [],
      workers: [],
      assets: [],
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function run(binary: string, ...args: string[]): Promise<string> {
  const result = await new Deno.Command(binary, {
    args,
    cwd: dirname(binary),
    signal: AbortSignal.timeout(10_000),
    env: { OTEL_DENO: 'true', OTEL_TRACES_EXPORTER: 'none' },
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  return new TextDecoder().decode(result.stdout).trim();
}

Deno.test('bundled service runs a worker and reads its asset without the source tree', () =>
  fixture(async (input) => {
    const { root } = input;
    await Deno.mkdir(join(root, 'src'));
    await Deno.writeTextFile(join(root, 'netscript.config.ts'), "throw Error('must not execute');");
    await Deno.writeTextFile(
      join(root, 'src', 'main.ts'),
      `
const w = new Worker(new URL("./sibling.ts", import.meta.url).href, {type:"module"});
w.onmessage = e => {
  console.log(JSON.stringify([
    e.data, Deno.args[0], Symbol.for('opentelemetry.js.api.1') in globalThis,
    ...["FIRST","SECOND","OTHER"].map(variable =>
      Deno.permissions.querySync({ name:"env", variable }).state === "granted"),
    Deno.permissions.querySync({name:"read",path:"/proc/self/limits"}).state === "granted"
  ]));
  w.terminate();
};`,
    );
    await Deno.writeTextFile(
      join(root, 'src', 'sibling.ts'),
      'postMessage(await Deno.readTextFile(new URL("./data.txt", import.meta.url)))',
    );
    await Deno.writeTextFile(join(root, 'src', 'data.txt'), 'from VFS');
    const build = await compileService({
      ...input,
      entry: 'src/main.ts',
      target: Deno.build.target,
      assets: ['src/data.txt'],
      permissions: ['--allow-env=FIRST', '--allow-env=SECOND'],
    });
    assertEquals(build.workers, ['src/sibling.ts']);
    assertEquals(build.sizeBytes, (await Deno.stat(build.path)).size);
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), '{"version":"5"}');
    await Deno.rename(join(root, 'src'), join(root, 'unavailable'));
    assertEquals(JSON.parse(await run(build.path, 'relay')), [
      'from VFS',
      'relay',
      false,
      true,
      true,
      false,
      false,
    ]);
  }));

Deno.test('bundle failure preserves the last artifact, and explicit no-bundle embeds tracing', () =>
  fixture(async (input) => {
    await Deno.writeTextFile(
      join(input.root, 'main.js'),
      'console.log(import.meta.url.endsWith("/main.js"),Symbol.for("opentelemetry.js.api.1") in globalThis)',
    );
    const direct = await compileService({ ...input, entry: 'main.js', bundle: false, otel: true });
    await assertRejects(
      () => compileService({ ...input, entry: 'main.js' }),
      Error,
      'Bundle required',
    );
    assertEquals(await run(direct.path), 'true true');
    assertEquals(Array.from(Deno.readDirSync(dirname(direct.path))).length, 1);
  }));

Deno.test('explicit dynamic workers are bundled and an unverified worker stops publication', () =>
  fixture(async (input) => {
    await Deno.writeTextFile(
      join(input.root, input.entry),
      `
const path = Deno.args[0];
const w = new Worker(new URL(path, import.meta.url).href, {type:"module"});
w.onmessage = e => { console.log(e.data); w.terminate(); };`,
    );
    await assertRejects(() => compileService(input), Error, '--worker');
    const worker = join(input.root, 'w.ts');
    await Deno.writeTextFile(worker, 'postMessage(import.meta.url)');
    const declared = { ...input, workers: ['w.ts'] };
    await assertRejects(() => compileService(declared), Error, 'Worker bundle failed for w.ts');
    await Deno.writeTextFile(worker, 'postMessage("ready")');
    const build = await compileService(declared);
    await Deno.rename(worker, join(input.root, 'gone.ts'));
    assertEquals(await run(build.path, './w.ts'), 'ready');
  }));

Deno.test('refuse missing inputs, cluster platform mismatch and output collisions', () =>
  fixture(async (input) => {
    const main = join(input.root, input.entry);
    await Deno.writeTextFile(main, 'console.log({workerUrl:new URL("./w.ts",import.meta.url)})');
    await assertRejects(() => compileService(input), Error, '--unstable-net');
    await assertRejects(
      () => compileService({ ...input, unstableNet: true, target: windows }),
      Error,
      'POSIX',
    );
    await assertRejects(
      () => compileService({ ...input, assets: ['data.txt'] }),
      Error,
      'data.txt',
    );
    await Deno.writeTextFile(main, 'console.log(new URL("./missing.txt",import.meta.url))');
    await assertRejects(() => compileService(input), Error, 'missing.txt');
    await assertRejects(
      () => compileService({ ...input, out: input.entry, target: linux }),
      Error,
      'overwrite',
    );
    await Deno.writeTextFile(join(input.root, 'deno.json'), '{"lock":{"path":"custom.lock"}}');
    await assertRejects(() => compileService(input), Error, 'custom.lock');
  }));

Deno.test('locked npm range stays at 2.8.1, rejects changed integrity and keeps the input intact', () =>
  fixture(async (input) => {
    const { root } = input;
    const integrity =
      'sha512-oJFu94HQb+KVduSUQL7wnpmqnfmLsOA/nAh6b6EH0wCEoK0/mPeXU6c3wKDV83MkOuHPRHtSXKKU99IBazS/2w==';
    const lock = JSON.stringify({
      version: '5',
      specifiers: { 'npm:tslib@2': '2.8.1' },
      npm: { 'tslib@2.8.1': { integrity } },
      workspace: { dependencies: ['npm:tslib@2'] },
    });
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      '{"imports":{"tslib":"npm:tslib@^2"},"minimumDependencyAge":1440}',
    );
    await Deno.writeTextFile(join(root, 'deno.lock'), lock);
    await Deno.writeTextFile(
      join(root, input.entry),
      'import pkg from "tslib/package.json" with {type:"json"}; console.log(pkg.version)',
    );
    const artifact = await compileService(input);
    assertEquals(await run(artifact.path), '2.8.1');
    assertEquals(await Deno.readTextFile(join(root, 'deno.lock')), lock);
    await Deno.writeTextFile(join(root, 'deno.lock'), lock.replace('oJFu', 'pJFu'));
    await assertRejects(() => compileService(input), Error, 'integrity');
    assertEquals(await run(artifact.path), '2.8.1');
  }));

Deno.test('generated Prisma directory and server import are adapted only in staging', () =>
  fixture(async (input) => {
    const generated = join(input.root, 'generated');
    await Deno.mkdir(generated);
    const source = `// Code generated by Prisma
import * as path from "node:path";
import {fileURLToPath} from "node:url";
globalThis['__dirname'] = path.dirname(fileURLToPath(import.meta.url))
export class PrismaClient { static dir = path.basename(globalThis.__dirname) }`;
    await Deno.writeTextFile(join(generated, 'client.ts'), source);
    await Deno.writeTextFile(
      join(input.root, input.entry),
      'import {PrismaClient} from "./generated/client.server.ts"; console.log(PrismaClient.dir)',
    );
    const build = await compileService(input);
    assertEquals(await Deno.readTextFile(join(generated, 'client.ts')), source);
    assertEquals(Array.from(Deno.readDirSync(generated)).map((file) => file.name), ['client.ts']);
    assert((await run(build.path)).endsWith('generated'));
  }));

Deno.test('JSONC workspace members keep local aliases and custom frozen lock paths', () =>
  fixture(async (input) => {
    const { root } = input;
    await Deno.rename(join(root, 'deno.lock'), join(root, 'custom.lock'));
    await Deno.rename(join(root, 'deno.json'), join(root, 'deno.jsonc'));
    await Deno.writeTextFile(
      join(root, 'deno.jsonc'),
      '{"workspace":["./lib"],"lock":{"path":"custom.lock"},}',
    );
    await Deno.mkdir(join(root, 'lib'));
    await Deno.writeTextFile(
      join(root, 'lib/deno.json'),
      JSON.stringify({
        name: '@example/lib',
        version: '1.0.0',
        exports: './mod.ts',
        imports: { value: './value.ts' },
      }),
    );
    await Deno.writeTextFile(join(root, 'lib/mod.ts'), 'export { value } from "value";');
    await Deno.writeTextFile(join(root, 'lib/value.ts'), 'export const value = "member";');
    await Deno.writeTextFile(
      join(root, input.entry),
      'import {value} from "@example/lib"; console.log(value);',
    );
    const artifact = await compileService(input);
    assertEquals(await run(artifact.path), 'member');
    assertEquals(await Deno.readTextFile(join(root, 'custom.lock')), '{"version":"5"}');
  }));
