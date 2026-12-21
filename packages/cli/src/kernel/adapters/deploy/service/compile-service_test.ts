import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@^1';
import { dirname, join } from '@std/path';
import type { ServiceCompileInput } from '../../../ports/service-compiler-port.ts';
import { compileService, serviceProfile } from './compile-service.ts';
import { stageServiceGraph } from './service-graph.ts';
import { prepareServiceLock } from './service-lock.ts';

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

// Use the repo's actual peer graph instead of fabricating a flat npm lock.
async function workspaceFixture(root: string, names: string[], source: string): Promise<string> {
  const repo = new URL('../../../../../../../', import.meta.url);
  const { catalog } = JSON.parse(await Deno.readTextFile(new URL('deno.json', repo)));
  const lock = JSON.parse(await Deno.readTextFile(new URL('deno.lock', repo)));
  const imports = Object.fromEntries(names.map((name) => [name, `npm:${name}@${catalog[name]}`]));
  lock.workspace = { dependencies: Object.values(imports).sort() };
  await Deno.writeTextFile(join(root, 'deno.json'), JSON.stringify({ imports }));
  const text = JSON.stringify(lock);
  await Deno.writeTextFile(join(root, 'deno.lock'), text);
  await Deno.writeTextFile(join(root, 'main.ts'), source);
  return text;
}

Deno.test('frozen bundle runs when only the Prisma adapter imports pg', () =>
  fixture(async (input) => {
    const lock = await workspaceFixture(
      input.root,
      ['@prisma/adapter-pg'],
      'import { PrismaPg } from "@prisma/adapter-pg"; console.log(typeof PrismaPg)',
    );
    const artifact = await compileService({ ...input, permissions: ['--allow-env'] });
    assertEquals(await run(artifact.path), 'function');
    assertEquals(await Deno.readTextFile(join(input.root, 'deno.lock')), lock);
  }));

async function stagedLock(input: ServiceCompileInput, source: string) {
  const stage = await Deno.makeTempDir();
  try {
    const graph = await stageServiceGraph(
      input.root,
      stage,
      input.entry,
      [],
      'deno.json',
      'deno.lock',
      false,
      Deno.build.target,
    );
    const { runtimeConfig } = await prepareServiceLock(stage, input.entry, {}, source, graph);
    const runtime = JSON.parse(await Deno.readTextFile(runtimeConfig));
    assertEquals(runtime.scopes, undefined);
    assertEquals(runtime.lock.frozen, true);
    const staged = JSON.parse(await Deno.readTextFile(join(stage, 'deno.lock')));
    const bundled = JSON.parse(await Deno.readTextFile(runtime.lock.path));
    for (const key of ['npm', 'jsr', 'remote', 'specifiers']) {
      assertEquals(bundled[key], staged[key]);
    }
    return staged;
  } finally {
    await Deno.remove(stage, { recursive: true });
  }
}

Deno.test('isolated service keeps workspace peers and both same-major Prisma dependencies', () =>
  fixture(async (input) => {
    const source = await workspaceFixture(
      input.root,
      ['@prisma/client', '@orpc/contract', '@orpc/opentelemetry'],
      'import "@prisma/client"; import "@orpc/contract"; import "@orpc/opentelemetry";',
    );
    const staged = await stagedLock(input, source);
    const ids = Object.keys(staged.npm);
    assert(ids.some((id) => id.startsWith('@orpc/client@')));
    assert(
      ids.some((id) =>
        id.startsWith('@orpc/opentelemetry@') && id.includes('_@opentelemetry+api@')
      ),
    );
    assert(ids.some((id) => id.startsWith('@prisma/client@') && id.includes('_prisma@')));
    assert(ids.filter((id) => id.startsWith('@prisma/get-platform@7.')).length >= 2);
    assert(!ids.some((id) => id.startsWith('@prisma/adapter-pg@')));
  }));

Deno.test('a transitive native external receives its own exact frozen specifier', () =>
  fixture(async (input) => {
    const source = await workspaceFixture(
      input.root,
      ['@durable-streams/server'],
      'import "@durable-streams/server";',
    );
    const staged = await stagedLock(input, source);
    const lmdb = Object.keys(staged.npm).find((id) => id.startsWith('lmdb@'));
    assert(lmdb);
    const key = 'npm:' + lmdb;
    assert(!Object.hasOwn(JSON.parse(source).specifiers, key));
    assertEquals(staged.specifiers[key], lmdb.slice('lmdb@'.length));
  }));

Deno.test('a transitive JSR range keeps its older locked version during staging', () =>
  fixture(async (input) => {
    const key = 'jsr:@std/encoding@^1.0.10';
    const build = 'jsr:@fresh/build-id@1.0.1';
    const source = JSON.stringify({
      version: '5',
      specifiers: { [build]: '1.0.1', [key]: '1.0.10' },
      jsr: {
        '@fresh/build-id@1.0.1': {
          integrity: '12a2ec25fd52ae9ec68c26848a5696cd1c9b537f7c983c7e56e4fb1e7e816c20',
          dependencies: [key],
        },
        '@std/encoding@1.0.10': {
          integrity: '8783c6384a2d13abd5e9e87a7ae0520a30e9f56aeeaa3bdf910a3eaaf5c811a1',
        },
      },
      workspace: { dependencies: [build] },
    });
    await Deno.writeTextFile(
      join(input.root, 'deno.json'),
      JSON.stringify({ imports: { 'build-id': build } }),
    );
    await Deno.writeTextFile(join(input.root, 'deno.lock'), source);
    await Deno.writeTextFile(join(input.root, input.entry), 'import "build-id";');
    const staged = await stagedLock(input, source);
    assertEquals(staged.specifiers[key], '1.0.10');
    assert(!staged.jsr['@std/encoding@1.0.11']);
    const corrupt = source.replace('8783c638', '9783c638');
    await Deno.writeTextFile(join(input.root, 'deno.lock'), corrupt);
    await assertRejects(() => stagedLock(input, corrupt), Error, 'Integrity check failed');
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
    const direct = await compileService({ ...input, bundle: false });
    assertEquals(await run(direct.path), 'member');
    assertEquals(await Deno.readTextFile(join(root, 'custom.lock')), '{"version":"5"}');
  }));
