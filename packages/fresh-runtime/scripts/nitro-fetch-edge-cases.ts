import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from './graph-fixture.ts';
import { verifyPolyfillOrderWebsocketsAndNitroContracts } from './nitro-fetch-contracts.ts';
import { withBuiltApp, writeFixture } from './nitro-fetch-fixture.ts';

const decoder = new TextDecoder();
const packageRoot = new URL('../', import.meta.url);

async function listTree(root: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(root)) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory) out.push(...await listTree(join(root, entry.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

async function hasBinary(bin: string): Promise<boolean> {
  try {
    const out = await new Deno.Command(bin, {
      args: ['--version'],
      stdout: 'null',
      stderr: 'null',
    }).output();
    return out.success;
  } catch {
    return false;
  }
}

async function runBuildScript(
  code: string,
  args: string[],
): Promise<{ success: boolean; log: string }> {
  const child = await new Deno.Command(Deno.execPath(), {
    cwd: packageRoot,
    args: ['eval', '--frozen', code, ...args],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    success: child.success,
    log: decoder.decode(child.stderr) + decoder.decode(child.stdout),
  };
}

/** Verify default opt-out matches the `next` single-entry build and opt-in handles edge cases. */
async function verifyOptOutEqualityAndBuildRules(): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'fresh-nitro-optout-' });
  try {
    await writeFixture(dir, {
      'side.mjs': 'export const sideMarker = 42;\nconsole.log(sideMarker);',
      'fetch.mjs': 'export const userFetchEntry = 99;\nconsole.log(userFetchEntry);',
    });

    // 1. Default build (no fetchEntry) === fetchEntry: false === stock Nitro.nitro baseline.
    const baseline = await runBuildScript(
      `
      import { mkdir, readFile, writeFile } from "node:fs/promises";
      import { join } from "node:path";
      import { createBuilder } from "vite";
      import * as Nitro from "nitro/vite";
      import prefresh from "@prefresh/vite";
      import { fresh } from "./src/entrypoints/vite.ts";
      import { notices } from "./src/build/notices.generated.ts";
      const [root, outA, outB, outBase] = Deno.args;
      const run = (plugins) => createBuilder({ configFile: false, root, logLevel: "error", plugins }).then((b) => b.buildApp());
      await run(fresh({ preset: "deno-server", serverDir: "server", outputDir: outA }));
      await run(fresh({ preset: "deno-server", serverDir: "server", outputDir: outB, fetchEntry: false }));
      const basePlugins = [
        fresh({ preset: "deno-server", serverDir: "server", outputDir: outBase })[0],
        ...Nitro.nitro({
          preset: "deno-server",
          output: { dir: outBase },
          serverDir: "server",
          vite: { assetsImport: true },
          hooks: {
            async "vite:compile:before"({ options: { output } }) {
              await mkdir(output.publicDir, { recursive: true });
              const mf = join(output.publicDir, ".vite/manifest.json");
              const m = JSON.parse(await readFile(mf, "utf8"));
              const ext = /^(?:\\.\\.\\/|\\/|[A-Za-z]:\\/)/;
              const k = (id) => ext.test(id) ? "_external/" + m[id].file : id;
              const norm = {};
              for (const [id, c] of Object.entries(m)) {
                if (c.src && ext.test(c.src)) c.src = "_external/" + c.file;
                if (c.imports) c.imports = c.imports.map(k);
                if (c.dynamicImports) c.dynamicImports = c.dynamicImports.map(k);
                norm[k(id)] = c;
              }
              await Promise.all([
                writeFile(mf, JSON.stringify(norm, null, 2) + "\\n"),
                writeFile(join(output.dir, "THIRD_PARTY_NOTICES.md"), notices),
                writeFile(join(output.publicDir, "THIRD_PARTY_NOTICES.txt"), notices),
              ]);
            },
          },
        }),
        prefresh().then((p) => [p]),
      ];
      await run(basePlugins);
      `,
      [dir, join(dir, '.out-default'), join(dir, '.out-false'), join(dir, '.out-base')],
    );
    assert(baseline.success, baseline.log);

    const [filesDefault, filesFalse, filesBase] = await Promise.all([
      listTree(join(dir, '.out-default/server')),
      listTree(join(dir, '.out-false/server')),
      listTree(join(dir, '.out-base/server')),
    ]);
    assertEquals(filesDefault, filesBase, 'Default build file list must match next baseline');
    assertEquals(filesFalse, filesBase, 'fetchEntry: false file list must match next baseline');
    assert(!filesDefault.includes('fetch.mjs'));
    assert(!filesDefault.includes('fetch.d.mts'));
    const stripMtime = (s: string) =>
      s.replace(/"mtime":\s*"\d{4}-\d{2}-\d{2}T[^"]+"/g, '"mtime": "<ts>"');
    const [idxDefault, idxFalse, idxBase] = await Promise.all([
      Deno.readTextFile(join(dir, '.out-default/server/index.mjs')).then(stripMtime),
      Deno.readTextFile(join(dir, '.out-false/server/index.mjs')).then(stripMtime),
      Deno.readTextFile(join(dir, '.out-base/server/index.mjs')).then(stripMtime),
    ]);
    assertEquals(idxDefault, idxBase, 'Default index.mjs must match next baseline byte-for-byte');
    assertEquals(idxFalse, idxBase, 'fetchEntry: false index.mjs must match next baseline');

    // 2. Opt-out inlineDynamicImports succeeds; opt-in fails clearly on incompatible or colliding configs.
    const edgeScript = `
      import { createBuilder } from "vite";
      import { join } from "node:path";
      import { fresh } from "./src/entrypoints/vite.ts";
      const [root, mode] = Deno.args;
      const out = join(root, ".out-" + mode);
      let fetchEntry = true;
      let nitro = {};
      if (mode === "inline-off") {
        fetchEntry = false;
        nitro = { inlineDynamicImports: true };
      } else if (mode === "inline-on") {
        nitro = { inlineDynamicImports: true };
      } else if (mode === "static-on") {
        nitro = { static: true };
      } else if (mode === "output-file") {
        nitro = { rolldownConfig: { output: { file: join(out, "server/bundle.mjs") } } };
      } else if (mode === "two-entries") {
        nitro = {
          hooks: {
            "build:config"(_n, c) {
              c.rolldown.input = [c.rolldown.input, join(root, "side.mjs")];
              c.rolldown.output.entryFileNames = "[name].mjs";
            },
          },
        };
      } else if (mode === "collision-obj") {
        nitro = {
          hooks: {
            "build:config"(_n, c) {
              c.rolldown.input = { index: c.rolldown.input, fetch: join(root, "side.mjs") };
            },
          },
        };
      } else if (mode === "collision-arr") {
        nitro = {
          hooks: {
            "build:config"(_n, c) {
              c.rolldown.input = [c.rolldown.input, join(root, "fetch.mjs")];
              c.rolldown.output.entryFileNames = "[name].mjs";
            },
          },
        };
      } else if (mode === "fn-index") {
        nitro = { rolldownConfig: { output: { entryFileNames: () => "index.mjs" } } };
      } else if (mode === "fn-fetch") {
        nitro = { rolldownConfig: { output: { entryFileNames: () => "fetch.mjs" } } };
      }
      const builder = await createBuilder({
        configFile: false,
        root,
        logLevel: "error",
        plugins: fresh({ preset: "deno-server", outputDir: out, fetchEntry }),
        nitro,
      });
      await builder.buildApp();
    `;

    for (const okMode of ['inline-off', 'two-entries', 'fn-index']) {
      const res = await runBuildScript(edgeScript, [dir, okMode]);
      assert(res.success, `${okMode} failed:\n${res.log}`);
    }
    const twoEntryFiles = await listTree(join(dir, '.out-two-entries/server'));
    assert(twoEntryFiles.includes('side.mjs'), 'User entry side.mjs was dropped');
    assert(twoEntryFiles.includes('fetch.mjs'));
    assert(twoEntryFiles.includes('fetch.d.mts'));

    const fnIndexFiles = await listTree(join(dir, '.out-fn-index/server'));
    assert(fnIndexFiles.includes('index.mjs'));
    assert(fnIndexFiles.includes('fetch.mjs'));
    assert(fnIndexFiles.includes('fetch.d.mts'));
    assert(!fnIndexFiles.includes('index2.mjs'), 'fetch entry was misnamed to index2.mjs');

    const mustFail: readonly [string, string][] = [
      ['inline-on', 'inlineDynamicImports'],
      ['static-on', 'static'],
      ['output-file', 'output.file'],
      ['collision-obj', '"fetch"'],
      ['collision-arr', '"fetch"'],
      ['fn-fetch', '"fetch.mjs"'],
    ];
    for (const [mode, expectedText] of mustFail) {
      const res = await runBuildScript(edgeScript, [dir, mode]);
      assert(!res.success, `Expected ${mode} to fail`);
      assertStringIncludes(res.log, expectedText, `${mode} error message lacked ${expectedText}`);
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** Verify two built apps in one host never read each other's public files across runtimes. */
async function verifyTwoAppsIsolatedInOneHost(): Promise<void> {
  const dirA = await Deno.makeTempDir({ prefix: 'fresh-nitro-app-a-' });
  const dirB = await Deno.makeTempDir({ prefix: 'fresh-nitro-app-b-' });
  const harnessDir = await Deno.makeTempDir({ prefix: 'fresh-nitro-multi-' });
  try {
    await writeFixture(dirA, {
      'public/hello.txt': 'alpha-content-A',
      'routes/api/id.ts': "export const handlers = { GET: () => new Response('app-A') };",
    });
    await writeFixture(dirB, {
      'public/hello.txt': 'beta-content-longer-B',
      'routes/api/id.ts': "export const handlers = { GET: () => new Response('app-B') };",
    });

    const multiScript = join(harnessDir, 'multi-host.mjs');
    await Deno.writeTextFile(
      multiScript,
      `
      const args = typeof Deno !== 'undefined' ? Deno.args : process.argv.slice(2);
      const [firstUrl, secondUrl, firstExpected, secondExpected] = args;
      const first = (await import(firstUrl)).default;
      const second = (await import(secondUrl)).default;
      const mainAfterImport = globalThis.__nitro_main__ ?? null;
      // Poison globalThis.__nitro_main__ to prove asset reads use each bundle's own URL.
      globalThis.__nitro_main__ = 'file:///nonexistent/poison/server/index.mjs';
      const read = async (app, path) => {
        const res = await app.fetch(new Request('https://example.org' + path));
        return { status: res.status, text: await res.text(), etag: res.headers.get('etag') };
      };
      const turns = [
        await read(first, '/hello.txt'),
        await read(second, '/hello.txt'),
        await read(first, '/hello.txt'),
        await read(second, '/hello.txt'),
        await read(first, '/api/id'),
        await read(second, '/api/id'),
      ];
      await first.close();
      await second.close();
      console.log(JSON.stringify({ mainAfterImport, firstExpected, secondExpected, turns }));
      `,
    );

    const denoRun = [Deno.execPath(), ['run', '--no-lock', '--allow-read', '--allow-env']] as const;
    const bunInstalled = await hasBinary('bun');
    if (!bunInstalled) {
      console.warn('bun is not installed: the output of the bun preset runs under Deno instead.');
    }
    const targets: readonly ['deno-server' | 'node-server' | 'bun', string, readonly string[]][] = [
      ['deno-server', denoRun[0], denoRun[1]],
      ['node-server', 'node', []],
      bunInstalled ? ['bun', 'bun', ['run']] : ['bun', denoRun[0], denoRun[1]],
    ];
    for (const [preset, bin, prefixArgs] of targets) {
      const [builtA, builtB] = await Promise.all([
        build(dirA, preset, { fetchEntry: true }),
        build(dirB, preset, { fetchEntry: true }),
      ]);
      assert(builtA.success, builtA.log);
      assert(builtB.success, builtB.log);
      const urlA = pathToFileURL(join(dirA, '.output/server/fetch.mjs')).href;
      const urlB = pathToFileURL(join(dirB, '.output/server/fetch.mjs')).href;

      for (
        const [u1, u2, f1, f2, id1, id2] of [
          [urlA, urlB, 'alpha-content-A', 'beta-content-longer-B', 'app-A', 'app-B'],
          [urlB, urlA, 'beta-content-longer-B', 'alpha-content-A', 'app-B', 'app-A'],
        ] as const
      ) {
        const run = await new Deno.Command(bin, {
          args: [...prefixArgs, multiScript, u1, u2, f1, f2],
          stdout: 'piped',
          stderr: 'piped',
          signal: AbortSignal.timeout(15_000),
        }).output();
        assertEquals(run.code, 0, `${preset} failed: ${decoder.decode(run.stderr)}`);
        const outLines = decoder.decode(run.stdout).trim().split('\n');
        const data = JSON.parse(outLines.at(-1)!);
        assertEquals(data.mainAfterImport, null, `${preset} mutated __nitro_main__ on import`);
        assertEquals(data.turns[0].text, f1);
        assertEquals(data.turns[1].text, f2);
        assertEquals(data.turns[2].text, f1);
        assertEquals(data.turns[3].text, f2);
        assert(data.turns[0].etag && data.turns[0].etag !== data.turns[1].etag);
        assertEquals(data.turns[4].text, id1);
        assertEquals(data.turns[5].text, id2);
      }
    }
  } finally {
    await Promise.all([
      Deno.remove(dirA, { recursive: true }),
      Deno.remove(dirB, { recursive: true }),
      Deno.remove(harnessDir, { recursive: true }),
    ]);
  }
}

/** Verify sync and async plugin startup failures stay failed with one error and no unhandled rejection. */
async function verifyPluginStartupFailures(): Promise<void> {
  const cases: readonly [string, string, string][] = [
    [
      'sync',
      `export default () => { throw new Error('SYNC_PLUGIN_BOOM'); };`,
      'SYNC_PLUGIN_BOOM',
    ],
    [
      'async',
      `export default async () => {
        await new Promise((r) => setTimeout(r, 20));
        throw new Error('ASYNC_PLUGIN_BOOM');
      };`,
      'ASYNC_PLUGIN_BOOM',
    ],
  ];

  for (const [kind, pluginCode, expectedMsg] of cases) {
    await withBuiltApp(
      async ({ dir, out }) => {
        const probe = join(dir, `fail-${kind}.ts`);
        await Deno.writeTextFile(
          probe,
          `
          import app from ${JSON.stringify(pathToFileURL(join(out, 'server/fetch.mjs')).href)};
          const [r1, r2] = await Promise.allSettled([
            app.fetch(new Request('https://example.org/api/demo')),
            app.fetch(new Request('https://example.org/api/demo')),
          ]);
          const [r3] = await Promise.allSettled([
            app.fetch(new Request('https://example.org/api/demo')),
          ]);
          await app.close();
          const err = (r: PromiseSettledResult<Response>) =>
            r.status === 'rejected' ? r.reason : null;
          const e1 = err(r1);
          const e2 = err(r2);
          const e3 = err(r3);
          console.log(JSON.stringify({
            statuses: [r1.status, r2.status, r3.status],
            same12: e1 !== null && e1 === e2,
            same13: e1 !== null && e1 === e3,
            message: e1 instanceof Error ? e1.message : String(e1),
          }));
          `,
        );
        const run = await new Deno.Command(Deno.execPath(), {
          args: ['run', '--no-lock', '--allow-read', '--allow-env', probe],
          stdout: 'piped',
          stderr: 'piped',
          signal: AbortSignal.timeout(15_000),
        }).output();
        const stderr = decoder.decode(run.stderr);
        assertEquals(run.code, 0, `${kind} child failed (${run.code}): ${stderr}`);
        assert(
          !/unhandled|rejection/i.test(stderr),
          `${kind} emitted unhandled rejection: ${stderr}`,
        );
        const lines = decoder.decode(run.stdout).trim().split('\n');
        const summary = JSON.parse(lines.at(-1)!);
        assertEquals(summary.statuses, ['rejected', 'rejected', 'rejected']);
        assertEquals(summary.same12, true);
        assertEquals(summary.same13, true);
        assertEquals(summary.message, expectedMsg);
      },
      {
        extraFiles: {
          'server/plugins/01-fail.ts': pluginCode,
          'server/plugins/02-after.ts': `
            export default (nitro) => {
              nitro.hooks.hook('response', (res) => { res.headers.set('x-plugin-2', 'ran'); });
            };
          `,
        },
      },
    );
  }
}

/** Edge-case, isolation, startup-failure, polyfill, and Nitro-contract tests for `fetchEntry`. */
export const nitroFetchEdgeCaseTests: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  [
    'Nitro fetchEntry opt-out equals next baseline and opt-in enforces input/naming/single-file rules',
    verifyOptOutEqualityAndBuildRules,
  ],
  [
    'Two built apps in one host stay isolated on public assets across Deno, Node and Bun',
    verifyTwoAppsIsolatedInOneHost,
  ],
  [
    'Nitro server/fetch.mjs caches sync and async plugin startup failures without unhandled rejections',
    verifyPluginStartupFailures,
  ],
  [
    'Nitro fetchEntry preserves Node polyfill order, supports crossws WebSockets and guards Nitro internals',
    verifyPolyfillOrderWebsocketsAndNitroContracts,
  ],
];
