import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import { compileSnippetAnalysis } from './snippet-compiler.ts';
import { analyzeSnippetSite } from './snippet-policy.ts';
import { canonicalizePackageSpecifier, resolveWorkspaceSurface } from './snippet-workspace.ts';
import { checkReadmeFences } from './check-readme-fences.ts';
import { readmeFenceRatchetFailures } from './readme-fence-policy.ts';
import type { SnippetProcessResult } from './snippet-process.ts';

const repositoryRoot = dirname(dirname(dirname(dirname(fromFileUrl(import.meta.url)))));
const fixtureRoot = join(repositoryRoot, '.llm/tools/docs/fixtures');
const expectedCatalogCount = 63;

async function compileFixture(name: string) {
  const analysis = await analyzeSnippetSite(join(fixtureRoot, name, 'docs/site'), {
    enforceCoverage: false,
  });
  return await compileSnippetAnalysis(analysis, repositoryRoot);
}

Deno.test('workspace resolver exposes exact exports, catalog fallbacks, and canonical ranges', async () => {
  const surface = await resolveWorkspaceSurface(repositoryRoot);
  assertEquals(surface.memberCount, 57);
  assertEquals(Object.keys(surface.catalog).length, expectedCatalogCount);
  assertEquals(surface.imports['@babel/parser'], 'npm:@babel/parser@7.29.9');
  assertEquals(surface.imports['@effect/sql-pg'], 'npm:@effect/sql-pg@4.2.1');
  assertEquals(surface.imports['drizzle-kit'], 'npm:drizzle-kit@1.0.0-rc.6');
  assertEquals(surface.imports['drizzle-orm'], 'npm:drizzle-orm@1.0.0-rc.6');
  assertEquals(surface.imports['effect'], 'npm:effect@4.2.1');
  assert(
    surface.imports['@netscript/database-drizzle/dto'].endsWith('/database-drizzle/src/dto/mod.ts'),
  );
  assert(
    surface.imports['@netscript/database-drizzle-postgres/rls'].endsWith(
      '/database-drizzle-postgres/src/rls/mod.ts',
    ),
  );
  assertEquals(surface.imports['@orpc/mcp'], 'npm:@orpc/mcp@2.0.0-beta.55');
  assertEquals(
    surface.imports['@modelcontextprotocol/server'],
    'npm:@modelcontextprotocol/server@2.6.0',
  );
  assert(surface.imports['@netscript/service/mcp'].endsWith('/packages/service/src/mcp/mod.ts'));
  assertEquals(surface.imports['@orpc/shared'], 'npm:@orpc/shared@2.0.0-beta.55');
  assert(surface.imports['@netscript/sdk/client'].endsWith('/packages/sdk/src/client/mod.ts'));
  assertEquals(surface.imports['@netscript/sdk/src/client/mod.ts'], undefined);
  assertEquals(surface.imports['@opentelemetry/api'], 'npm:@opentelemetry/api@^1.10.0');
  assertEquals(canonicalizePackageSpecifier('jsr:@std/assert@1'), 'jsr:@std/assert@^1');
  assertEquals(
    canonicalizePackageSpecifier('jsr:@std/assert@^1'),
    canonicalizePackageSpecifier('jsr:@std/assert@1'),
  );
  assertEquals(surface.declaredConflictCount, 0);
  assertEquals(surface.catalogConflictCount, 0);
});

Deno.test('only rou3 is owner-scoped and Fresh consumers share the workspace Vite and Preact', async () => {
  const { scopes, imports } = await resolveWorkspaceSurface(repositoryRoot);
  const packages = toFileUrl(join(repositoryRoot, 'packages')).href;
  assertEquals(scopes, {
    [packages + '/service/']: { rou3: 'npm:rou3@^1.0.0' },
    [packages + '/fresh-runtime/']: { rou3: 'npm:rou3@^1.0.0' },
  });
  assertEquals(imports.rou3, undefined);
  assertEquals(imports.vite, 'npm:vite@8.4.4');
  assertEquals(imports.preact, 'npm:preact@^11.3.0');
  assertEquals(imports['preact-render-to-string'], 'npm:preact-render-to-string@^6.8.4');
  assertEquals(imports['preact/jsx-runtime'], 'npm:preact@^11.3.0/jsx-runtime');
  assertEquals(imports['preact/jsx-dev-runtime'], 'npm:preact@^11.3.0/jsx-dev-runtime');
});

Deno.test('split router versions compile through scopes without relaxing other conflicts', async () => {
  // Service already uses v1. Reproduce the original RFC 0017 split independently of its live pin.
  const root = await Deno.makeTempDir({ prefix: 'snippet scopes ' });
  try {
    const write = (path: string, config: object) =>
      Deno.writeTextFile(join(root, path), JSON.stringify(config));
    await write('deno.json', { workspace: ['packages/*'], catalog: { preact: '^10.29.8' } });
    for (const [owner, version] of [['service', '^0.7.12'], ['fresh-runtime', '^1.0.0']]) {
      const dir = join(root, 'packages', owner);
      await Deno.mkdir(dir, { recursive: true });
      await write(`packages/${owner}/deno.json`, {
        name: `@netscript/${owner}`,
        exports: './mod.ts',
        imports: { rou3: `npm:rou3@${version}` },
      });
      await Deno.writeTextFile(join(dir, 'mod.ts'), "export default import.meta.resolve('rou3');");
    }
    const { imports, scopes } = await resolveWorkspaceSurface(root);
    await write('synthetic.json', { imports, scopes });
    const result = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: [
        'eval',
        '--no-lock',
        '--config',
        'synthetic.json',
        "import s from '@netscript/service'; import r from '@netscript/fresh-runtime'; console.log(s, r);",
      ],
    }).output();
    const decoder = new TextDecoder();
    assertEquals(result.code, 0, decoder.decode(result.stderr));
    assertEquals(decoder.decode(result.stdout).trim(), 'npm:rou3@^0.7.12 npm:rou3@^1.0.0');
    await write('packages/service/deno.json', { imports: { preact: 'npm:preact@^11.2.0' } });
    await assertRejects(() => resolveWorkspaceSurface(root), Error, 'conflicting import preact');
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('copied-lock compiler is green with root catalog and leaves tracked lock unchanged', async () => {
  const lockBefore = await Deno.readTextFile(join(repositoryRoot, 'deno.lock'));
  const result = await compileFixture('dialect-a-positional');
  assertEquals(result.code, 0, result.diagnostics);
  assertEquals(result.catalogCount, expectedCatalogCount);
  assertEquals(result.memberCount, 57);
  assert(result.rootLockUnchanged);
  assert(result.temporaryLockRewritten);
  assertEquals(await Deno.readTextFile(join(repositoryRoot, 'deno.lock')), lockBefore);
});

Deno.test('actual compiler graph rejects a non-exported SDK symbol', async () => {
  const result = await compileFixture('non-exported-symbol');
  assertEquals(result.code, 1);
  assertStringIncludes(result.diagnostics, 'page.md:1');
  assertStringIncludes(result.diagnostics, 'DefinitelyNotExportedByNetScript');
});

Deno.test('compiler reports later fence errors after an earlier tolerated failure', async () => {
  const site = await Deno.makeTempDir({ prefix: 'snippet-all-failures-' });
  const forceColor = Deno.env.get('FORCE_COLOR');
  const noColor = Deno.env.get('NO_COLOR');
  try {
    // CI colorizes locations; exercise the same output even in a non-interactive local run.
    Deno.env.set('FORCE_COLOR', '1');
    Deno.env.delete('NO_COLOR');
    await Deno.writeTextFile(
      join(site, 'page.md'),
      '```ts\nconst firstFailure: string = 1;\n```\n\n' +
        '```ts\nconst laterFailure: number = "wrong";\n```\n',
    );
    const analysis = await analyzeSnippetSite(site, { enforceCoverage: false });
    const result = await compileSnippetAnalysis(analysis, repositoryRoot);
    assertEquals(result.code, 1);
    assertStringIncludes(result.diagnostics, 'firstFailure');
    assertStringIncludes(result.diagnostics, 'laterFailure');
    assertStringIncludes(result.diagnostics, 'page.md:6:');
  } finally {
    if (forceColor === undefined) Deno.env.delete('FORCE_COLOR');
    else Deno.env.set('FORCE_COLOR', forceColor);
    if (noColor === undefined) Deno.env.delete('NO_COLOR');
    else Deno.env.set('NO_COLOR', noColor);
    await Deno.remove(site, { recursive: true });
  }
});

Deno.test('README module-graph failures cannot borrow the known type-error allowance', async () => {
  const root = await Deno.makeTempDir({ prefix: 'readme-graph-failure-' });
  try {
    await Deno.mkdir(join(root, 'packages/example'), { recursive: true });
    await Deno.copyFile(
      join(fixtureRoot, 'unknown-export/README.md'),
      join(root, 'packages/example/README.md'),
    );
    await Deno.writeTextFile(
      join(root, 'deno.json'),
      JSON.stringify({ workspace: [], catalog: { preact: '^10.29.2' } }),
    );
    await Deno.copyFile(join(repositoryRoot, 'deno.lock'), join(root, 'deno.lock'));
    const result = await checkReadmeFences(root);
    assertStringIncludes(result.diagnostics, 'Unknown export');
    assertEquals(result.census.unattributedFailure, true, result.diagnostics);
    assert(
      readmeFenceRatchetFailures(result.census).includes(
        'compiler reported failure that no fence accounts for',
      ),
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

for (const outcome of ['success', 'type-error', 'timeout', 'interruption'] as const) {
  Deno.test(`corpus compiler uses one process, diagnostic fallback only on timeout: ${outcome}`, async () => {
    const site = await Deno.makeTempDir({ prefix: 'snippet-corpus-' });
    try {
      await Deno.writeTextFile(
        join(site, 'page.md'),
        '```ts\nexport {};\n```\n\n```ts\nexport {};\n```\n',
      );
      const analysis = await analyzeSnippetSite(site, { enforceCoverage: false });
      const calls: string[][] = [];
      const result = await compileSnippetAnalysis(analysis, repositoryRoot, {
        processRunner: (_command, args, options): Promise<SnippetProcessResult> => {
          calls.push(args);
          const timedOut = outcome === 'timeout' && calls.length !== 2;
          const interrupted = outcome === 'interruption';
          return Promise.resolve({
            code: outcome === 'success' || (outcome === 'timeout' && calls.length === 2) ? 0 : 1,
            timedOut,
            interrupted,
            stdout: '',
            stderr: timedOut ? `${options.source}: timed out` : 'compiler output\n',
          });
        },
      });
      const firstPaths = calls[0].filter((arg) => arg.endsWith('.ts'));
      assertEquals(firstPaths.length, 2, 'all corpus entrypoints belong to one check');
      assertEquals(calls.length, outcome === 'timeout' ? 3 : 1);
      assertEquals(result.code, outcome === 'success' ? 0 : 1);
      assertEquals(result.incomplete, outcome === 'timeout' || outcome === 'interruption');
      assertEquals(result.diagnostics.match(/source fences:/g)?.length, 1);
      if (outcome === 'timeout') {
        assertEquals(
          calls.slice(1).map((args) => args.filter((arg) => arg.endsWith('.ts')).length),
          [1, 1],
        );
        assertStringIncludes(result.diagnostics, 'page.md:5: timed out');
      }
    } finally {
      await Deno.remove(site, { recursive: true });
    }
  });
}

Deno.test('compiler deadline fails with the source fence and preserves the tracked lock', async () => {
  const lockBefore = await Deno.readTextFile(join(repositoryRoot, 'deno.lock'));
  const analysis = await analyzeSnippetSite(join(fixtureRoot, 'never-exits/docs/site'), {
    enforceCoverage: false,
  });
  const result = await compileSnippetAnalysis(analysis, repositoryRoot, { timeoutMs: 1 });
  assertEquals(result.code, 1);
  assertStringIncludes(result.diagnostics, 'page.md:3: snippet process timed out after 1ms');
  assert(result.incomplete);
  assert(result.rootLockUnchanged);
  assertEquals(await Deno.readTextFile(join(repositoryRoot, 'deno.lock')), lockBefore);
});

Deno.test('dialect controls discriminate typed APIs through the same docs fixture', async () => {
  const red = await compileFixture('dialect-a-object-input');
  assertEquals(red.code, 1);
  assertStringIncludes(red.diagnostics, 'page.md:1');
  assertStringIncludes(red.diagnostics, 'TS2353');

  const greenA = await compileFixture('dialect-a-positional');
  assertEquals(greenA.code, 0, greenA.diagnostics);
  const greenB = await compileFixture('dialect-b-object-input');
  assertEquals(greenB.code, 0, greenB.diagnostics);
});
