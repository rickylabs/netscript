import { assert, assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { dirname, fromFileUrl, join, toFileUrl } from '@std/path';
import type {
  JsdocExampleAnalysis,
  JsdocExampleBlock,
  JsdocExampleOwner,
} from './jsdoc-example-contract.ts';
import {
  classifyDenoCheckDiagnostics,
  compileJsdocExamples,
  exampleSymbolImport,
  unattributedDiagnostics,
} from './jsdoc-example-compiler.ts';
import { JSDOC_SCAFFOLD_ALIAS_RULES } from './snippet-supports.ts';
import { resolveWorkspaceSurface } from './snippet-workspace.ts';

const repositoryRoot = dirname(dirname(dirname(dirname(fromFileUrl(import.meta.url)))));

function owner(
  symbol: string,
  declarationKind: 'value' | 'type' | 'class',
  publicSpecifier: string,
): JsdocExampleOwner {
  return {
    memberName: publicSpecifier.split('/').slice(0, 2).join('/'),
    memberRoot: 'packages/test',
    sourcePath: 'packages/test/mod.ts',
    kind: 'symbol',
    symbol,
    declarationKind,
    publicSpecifier,
  };
}

function block(
  blockOwner: JsdocExampleOwner,
  body: string,
  fenceOrdinal = 1,
  exemptionReason?: string,
): JsdocExampleBlock {
  return {
    owner: blockOwner,
    exampleOrdinal: 1,
    fenceOrdinal,
    openingLine: 1,
    codeStartLine: 2,
    language: 'ts',
    checkedLanguage: 'ts',
    compilationExtension: 'ts',
    exemptionReason,
    body,
  };
}

function analysis(blocks: JsdocExampleBlock[]): JsdocExampleAnalysis {
  const exempt = blocks.filter((candidate) => candidate.exemptionReason !== undefined);
  return {
    blocks,
    exemptions: exempt,
    findings: blocks.map((candidate) => ({
      disposition: candidate.exemptionReason ? 'exempt' : 'checked',
      owner: candidate.owner,
      exampleOrdinal: candidate.exampleOrdinal,
      fenceOrdinal: candidate.fenceOrdinal,
      reason: candidate.exemptionReason,
    })),
    census: {
      members: blocks.length > 0 ? 1 : 0,
      files: blocks.length > 0 ? 1 : 0,
      examples: blocks.length,
      candidates: blocks.length,
      checked: blocks.length - exempt.length,
      exempt: exempt.length,
      nonTypeScript: 0,
      unfenced: 0,
      malformed: 0,
      failures: 0,
    },
  };
}

Deno.test('published-only workspace resolver excludes publish:false members', async () => {
  const surface = await resolveWorkspaceSurface(repositoryRoot, {}, { publishedOnly: true });
  assertEquals(surface.memberCount, 54);
  const packages = toFileUrl(join(repositoryRoot, 'packages')).href;
  assertEquals(
    surface.imports['@netscript/database-drizzle'],
    packages + '/database-drizzle/mod.ts',
  );
  assertEquals(
    surface.imports['@netscript/database-drizzle-postgres'],
    packages + '/database-drizzle-postgres/mod.ts',
  );
  assertEquals(surface.imports['@netscript/fresh-runtime'], packages + '/fresh-runtime/mod.ts');
  assertEquals(surface.scopes[packages + '/fresh-runtime/'].rou3, 'npm:rou3@^1.0.0');
  assertEquals(surface.scopes[packages + '/service/'].rou3, 'npm:rou3@^1.0.0');
  assertEquals(surface.imports.rou3, undefined);
  assertEquals(surface.imports['@netscript/cli-e2e'], undefined);
  assertEquals(surface.imports['@netscript/bench'], undefined);
});
Deno.test('zero candidates and zero checked modules refuse before spawning Deno', async () => {
  const zeroCandidates = await compileJsdocExamples(analysis([]), repositoryRoot);
  assertEquals(zeroCandidates.code, 1);
  assertEquals(zeroCandidates.denoCheckSpawned, false);
  assertStringIncludes(zeroCandidates.diagnostics, 'zero candidates');

  const exempt = block(
    owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
    'PaginationInputSchema.parse({ page: 1, limit: 20 });',
    1,
    'illustrative fragment',
  );
  const zeroChecked = await compileJsdocExamples(analysis([exempt]), repositoryRoot);
  assertEquals(zeroChecked.code, 1);
  assertEquals(zeroChecked.denoCheckSpawned, false);
  assertStringIncludes(zeroChecked.diagnostics, 'zero checked modules');
});

Deno.test('relative and undeclared NetScript subpath controls fail without execution', async () => {
  const moduleOwner: JsdocExampleOwner = {
    memberName: '@netscript/sdk',
    memberRoot: 'packages/sdk',
    sourcePath: 'packages/sdk/mod.ts',
    kind: 'module',
  };
  const result = await compileJsdocExamples(
    analysis([
      block(moduleOwner, 'import "../src/dead.ts";'),
      block(moduleOwner, 'import { nope } from "@netscript/sdk/not-shipped";\nvoid nope;', 2),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 1);
  assertEquals(result.denoCheckSpawned, false);
  assertEquals(result.failureCensus.badSpecifier, 2);
  assertStringIncludes(result.diagnostics, 'relative/absolute import');
  assertStringIncludes(result.diagnostics, 'undeclared NetScript subpath');
});

Deno.test('many example modules exceed Windows argv limits and retain tail diagnostics', async () => {
  const moduleOwner: JsdocExampleOwner = {
    memberName: '@netscript/test',
    memberRoot: 'packages/test',
    sourcePath: 'packages/test/mod.ts',
    kind: 'module',
  };
  // Even a short temporary root gives the former 1,500-path argv more than 32,767 characters.
  const blocks = Array.from(
    { length: 1500 },
    (_, index) => block(moduleOwner, 'const repeated: number = 1;\nvoid repeated;', index + 1),
  );
  const selected = analysis(blocks);
  assertEquals(selected.census.checked, blocks.length);
  assertEquals(selected.census.candidates, blocks.length);
  const valid = await compileJsdocExamples(selected, repositoryRoot);
  assertEquals(valid.code, 0, valid.diagnostics);
  assertEquals(valid.enforcedFailureCount, 0);
  assert(valid.denoCheckSpawned);
  assert(valid.rootLockUnchanged);

  const tail = blocks[blocks.length - 1]!;
  tail.body = 'const tail: string = 1;\nvoid tail;';
  const invalid = await compileJsdocExamples(analysis(blocks), repositoryRoot);
  assertEquals(invalid.code, 1, invalid.diagnostics);
  assert(invalid.denoCheckSpawned);
  assert(invalid.rootLockUnchanged);
  assertEquals(invalid.enforcedFailureCount, 1);
  assertEquals(invalid.failureCensus.typeError, 1);
  assertEquals(
    invalid.typeErrorExamples.map(({ fenceOrdinal, tsCodes }) => ({
      fenceOrdinal,
      tsCodes,
    })),
    [{ fenceOrdinal: blocks.length, tsCodes: [2322] }],
  );
  assertStringIncludes(invalid.diagnostics, `fence ${blocks.length}:1:7`);
  assertStringIncludes(invalid.diagnostics, 'TS2322');
});

// Match the documented task's permissions even when the full suite runs with --allow-all.
// Any attempt to change USERPROFILE, TEMP, TMP or DENO_DIR must fail during compilation.
Deno.test({
  name: 'private compiler files are removed on success, type failure, and root-lock refusal',
  permissions: { env: false, read: 'inherit', write: 'inherit', run: 'inherit' },
}, async () => {
  const originalMakeTempDir = Deno.makeTempDir;
  const originalReadTextFile = Deno.readTextFile;
  const rootLockPath = join(repositoryRoot, 'deno.lock');
  const rootLock = await originalReadTextFile(rootLockPath);
  const scratchRoot = join(repositoryRoot, '.llm', 'tmp');
  await Deno.mkdir(scratchRoot, { recursive: true });
  const temporaryRoots: string[] = [];
  Deno.makeTempDir = async (options) => {
    const path = await originalMakeTempDir({ ...options, dir: scratchRoot });
    temporaryRoots.push(path);
    return path;
  };
  const moduleOwner: JsdocExampleOwner = {
    memberName: '@netscript/test',
    memberRoot: 'packages/test',
    sourcePath: 'packages/test/mod.ts',
    kind: 'module',
  };
  try {
    const valid = await compileJsdocExamples(
      analysis([block(moduleOwner, 'const value: number = 1;\nvoid value;')]),
      repositoryRoot,
    );
    assertEquals(valid.code, 0, valid.diagnostics);
    const invalid = await compileJsdocExamples(
      analysis([block(moduleOwner, 'const value: string = 1;\nvoid value;')]),
      repositoryRoot,
    );
    assertEquals(invalid.code, 1, invalid.diagnostics);
    assertEquals(invalid.failureCensus.typeError, 1);
    let lockReads = 0;
    Deno.readTextFile = async (path, options) => {
      const text = await originalReadTextFile(path, options);
      return path === rootLockPath && ++lockReads === 2 ? `${text}\n` : text;
    };
    await assertRejects(
      () => compileJsdocExamples(analysis([block(moduleOwner, 'export {};')]), repositoryRoot),
      Error,
      'tracked root deno.lock changed during JSDoc check',
    );
  } finally {
    Deno.makeTempDir = originalMakeTempDir;
    Deno.readTextFile = originalReadTextFile;
  }
  assertEquals(temporaryRoots.length, 3);
  for (const path of temporaryRoots) {
    await assertRejects(() => Deno.stat(path), Deno.errors.NotFound);
  }
  assertEquals(await originalReadTextFile(rootLockPath), rootLock);
});

Deno.test('scaffold aliases align to app and service generators per documented owner', async () => {
  const generatorProbe = await new Deno.Command(Deno.execPath(), {
    cwd: repositoryRoot,
    args: [
      'eval',
      '--config',
      'packages/cli/deno.json',
      `import { generateAppDenoJson } from "./packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts";
import { generateServiceDenoJson } from "./packages/cli/src/kernel/templates/service/generate-service-deno-json.ts";
const app = JSON.parse(generateAppDenoJson({ projectName: "my-app", appName: "dashboard", importMode: "jsr" }));
const service = JSON.parse(generateServiceDenoJson({ projectName: "my-app", serviceName: "users", importMode: "jsr", hasDatabase: true }));
console.log(JSON.stringify({ app, service }));`,
    ],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(generatorProbe.code, 0, new TextDecoder().decode(generatorProbe.stderr));
  const { app: appConfig, service: serviceConfig } = JSON.parse(
    new TextDecoder().decode(generatorProbe.stdout),
  );
  assertEquals(appConfig.imports['@app/'], './');
  assertEquals(serviceConfig.imports['@app/'], undefined);
  assertEquals(typeof serviceConfig.imports['@database'], 'string');
  assertEquals(
    JSDOC_SCAFFOLD_ALIAS_RULES.map(({ prefix, scaffoldKind }) => ({ prefix, scaffoldKind })),
    [
      { prefix: '@app/', scaffoldKind: 'app' },
      { prefix: '@database', scaffoldKind: 'service' },
    ],
  );

  const serviceOwner = owner('defineService', 'value', '@netscript/service');
  const rejected = await compileJsdocExamples(
    analysis([
      block(
        serviceOwner,
        'import { definePage } from "@app/utils.ts";\nvoid definePage;',
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(rejected.code, 1);
  assertEquals(rejected.failureCensus.badSpecifier, 1);
  assertStringIncludes(rejected.diagnostics, 'app-generated alias');

  const appOwner: JsdocExampleOwner = {
    memberName: '@netscript/fresh',
    memberRoot: 'packages/fresh',
    sourcePath: 'packages/fresh/mod.ts',
    kind: 'module',
  };
  const accepted = await compileJsdocExamples(
    analysis([
      block(
        appOwner,
        'import { definePage } from "@app/utils.ts";\nvoid definePage;',
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(accepted.code, 0, accepted.diagnostics);
  assertEquals(accepted.failureCensus.badSpecifier, 0);
});

Deno.test('ambient documented-symbol injection covers const, type, and class shapes', async () => {
  const result = await compileJsdocExamples(
    analysis([
      block(
        owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
        'PaginationInputSchema.parse({ page: 1, limit: 20 });',
      ),
      block(
        owner('PaginationInput', 'type', '@netscript/contracts/query'),
        'const input: PaginationInput = { page: 1, limit: 20, sortOrder: "asc" };\nvoid input;',
        2,
      ),
      block(
        owner('MemoryKvAdapter', 'class', '@netscript/kv'),
        'const Adapter: typeof MemoryKvAdapter = MemoryKvAdapter;\nlet instance: MemoryKvAdapter | undefined;\nvoid Adapter;\nvoid instance;',
        3,
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 0, result.diagnostics);
  assert(result.denoCheckSpawned);
  assert(result.rootLockUnchanged);
});

Deno.test('an explicit documented-symbol import may shadow the ambient convention', async () => {
  const result = await compileJsdocExamples(
    analysis([
      block(
        owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
        'import { PaginationInputSchema } from "@netscript/contracts/query";\nPaginationInputSchema.parse({ page: 1, limit: 20 });',
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 0, result.diagnostics);
});

Deno.test('an unbound name in an example body fails the gate instead of being deferred', async () => {
  const result = await compileJsdocExamples(
    analysis([
      block(
        owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
        'PaginationInputSchema.parse(missingInput);',
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 1, result.diagnostics);
  assertEquals(result.enforcedFailureCount, 1);
  assertEquals(result.failureCensus.unboundName, 1);
  assertEquals(result.typeErrorExamples, []);
  assertStringIncludes(result.diagnostics, "Cannot find name 'missingInput'");
});

Deno.test('a declared stand-in binds an application-side name', async () => {
  const result = await compileJsdocExamples(
    analysis([
      block(
        owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
        'declare const missingInput: { page: number; limit: number };\nPaginationInputSchema.parse(missingInput);',
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 0, result.diagnostics);
  assertEquals(result.failureCensus.unboundName, 0);
});

Deno.test('an unclassified compiler abort fails closed alongside syntax findings', async () => {
  const result = await compileJsdocExamples(
    analysis([
      block(
        owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
        'const illustrative = { value: ... };',
      ),
      block(
        owner('PaginationInput', 'type', '@netscript/contracts/query'),
        'const rendered = <App />;\nvoid rendered;',
        2,
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 1);
  assertEquals(result.failureCensus.typeError, 1);
  assertStringIncludes(result.diagnostics, 'SyntaxError');
});

Deno.test('placeholder preclassification ignores comments and leaves diagnostics to Deno', async () => {
  const result = await compileJsdocExamples(
    analysis([
      block(
        owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
        '// ... { illustrative input }\nPaginationInputSchema.parse({ page: 1, limit: 20 });',
      ),
      block(
        owner('PaginationInput', 'type', '@netscript/contracts/query'),
        'const repeated = 1;\n// ... { repeated: 2 }\nconst repeated = 2;\nvoid repeated;',
        2,
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.code, 1, result.diagnostics);
  assertEquals(result.enforcedFailureCount, 1);
  assert(result.denoCheckSpawned);
  assertEquals(result.failureCensus.typeError, 1);
  assertEquals(
    result.typeErrorExamples.map(({ fenceOrdinal, tsCodes }) => ({ fenceOrdinal, tsCodes })),
    [{ fenceOrdinal: 2, tsCodes: [2451] }],
  );
});

Deno.test('an exempt bad specifier remains a policy failure', async () => {
  const bad = block(
    owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
    'import "./missing.ts";\nPaginationInputSchema.parse({ page: 1, limit: 20 });',
    1,
    'illustrative fragment',
  );
  const good = block(
    owner('PaginationInputSchema', 'value', '@netscript/contracts/query'),
    'PaginationInputSchema.parse({ page: 1, limit: 20 });',
    2,
  );
  const result = await compileJsdocExamples(analysis([bad, good]), repositoryRoot);
  assertEquals(result.code, 1);
  assertEquals(result.failureCensus.badSpecifier, 1);
  assertStringIncludes(result.diagnostics, 'relative/absolute import');
});

Deno.test('diagnostic classification is identical with compiler color on and off', () => {
  const moduleOwner: JsdocExampleOwner = {
    memberName: '@netscript/test',
    memberRoot: 'packages/test',
    sourcePath: 'packages/test/mod.ts',
    kind: 'module',
  };
  const modules = [
    {
      path: '/tmp/jsdoc-examples/bad-import.ts',
      block: block(moduleOwner, 'import "missing";', 1),
    },
    {
      path: '/tmp/jsdoc-examples/unbound-name.ts',
      block: block(moduleOwner, 'void missing;', 2),
    },
    {
      path: '/tmp/jsdoc-examples/type-error.ts',
      block: block(moduleOwner, 'const value: string = 1;', 3),
    },
  ];
  const plain = [
    'TS2307 [ERROR]: Cannot find module.',
    '    at file:///tmp/jsdoc-examples/bad-import.ts:3:1',
    'TS2304 [ERROR]: Cannot find name.',
    '    at file:///tmp/jsdoc-examples/unbound-name.ts:3:1',
    'TS2345 [ERROR]: Argument is not assignable.',
    '    at file:///tmp/jsdoc-examples/type-error.ts:3:1',
  ].join('\n');
  const colored = plain
    .replaceAll(/TS(\d+)/g, '\u001b[31mTS$1\u001b[0m')
    .replaceAll(
      /file:\/\/\/tmp\/jsdoc-examples\/[^:]+:\d+:\d+/g,
      '\u001b[36m$&\u001b[0m',
    );

  const withoutColor = classifyDenoCheckDiagnostics(plain, modules);
  const withColor = classifyDenoCheckDiagnostics(colored, modules);
  assertEquals(withColor, withoutColor);
  assertEquals(withColor.census, { badSpecifier: 1, typeError: 1, unboundName: 1 });
  assertEquals(
    withColor.typeErrorExamples.map((example) => ({
      failureClass: example.failureClass,
      fenceOrdinal: example.fenceOrdinal,
      tsCodes: example.tsCodes,
    })),
    [{ failureClass: 'typeError', fenceOrdinal: 3, tsCodes: [2345] }],
  );
});

Deno.test('a diagnostic no example owns is reported even when siblings are classified', () => {
  const owned = '/tmp/x/examples/1/example.ts';
  const raw = [
    "TS2304 [ERROR]: Cannot find name 'nope'.",
    'const a = nope;',
    `    at ${owned}:3:11`,
    '',
    "TS2451 [ERROR]: Cannot redeclare block-scoped variable 'dup'.",
    'declare const dup: number;',
    '    at /tmp/x/examples/1/preamble.ts:3:9',
  ].join('\n');

  // The owned diagnostic classifies, which is exactly the condition that used to suppress the
  // unowned one: `unclassifiedCompilerFailure` only fires when nothing at all classified.
  const unowned = unattributedDiagnostics(raw, [{ path: owned }]);
  assertEquals(unowned.length, 1);
  assert(unowned[0]?.startsWith('TS2451 at /tmp/x/examples/1/preamble.ts'));
});

Deno.test('every diagnostic an example owns is attributed, none reported as unowned', () => {
  const owned = '/tmp/x/examples/7/example.ts';
  const raw = [
    "TS2322 [ERROR]: Type 'number' is not assignable to type 'string'.",
    'const a: string = 1;',
    `    at file://${owned}:4:7`,
    '',
    "TS2304 [ERROR]: Cannot find name 'missing'.",
    'missing();',
    `    at ${owned}:5:1`,
  ].join('\n');
  assertEquals(unattributedDiagnostics(raw, [{ path: owned }]), []);
});

Deno.test('a documented value binds module-scoped, so it cannot leak into sibling examples', () => {
  const owner: JsdocExampleOwner = {
    memberName: '@netscript/plugin',
    memberRoot: 'packages/plugin',
    sourcePath: 'packages/plugin/src/adapter/item/substitute.ts',
    kind: 'symbol',
    symbol: 'substituteTokens',
    publicSpecifier: '@netscript/plugin/adapter',
    declarationKind: 'value',
  };
  const block = {
    owner,
    body: 'const source = substituteTokens(stub, { NAME: 1 });\n',
    exampleOrdinal: 1,
    fenceOrdinal: 1,
    compilationExtension: 'ts',
  } as unknown as JsdocExampleBlock;

  const binding = exampleSymbolImport(block);
  // A real import is scoped to the one example module. A `declare global` const would be visible to
  // every other example in the same `deno check` program, which is how examples used to resolve
  // symbols they never imported.
  assertEquals(binding, 'import { substituteTokens } from "@netscript/plugin/adapter";');
  assert(!binding?.includes('declare global'));
});

Deno.test('an example that already binds the symbol gets no second binding', () => {
  const owner: JsdocExampleOwner = {
    memberName: '@netscript/plugin',
    memberRoot: 'packages/plugin',
    sourcePath: 'packages/plugin/src/adapter/item/substitute.ts',
    kind: 'symbol',
    symbol: 'substituteTokens',
    publicSpecifier: '@netscript/plugin/adapter',
    declarationKind: 'value',
  };
  const imported = {
    owner,
    body: "import { substituteTokens } from '@netscript/plugin/adapter';\nsubstituteTokens();\n",
    exampleOrdinal: 1,
    fenceOrdinal: 1,
    compilationExtension: 'ts',
  } as unknown as JsdocExampleBlock;
  assertEquals(exampleSymbolImport(imported), undefined);

  const declared = {
    owner,
    body: 'const substituteTokens = () => 1;\n',
    exampleOrdinal: 1,
    fenceOrdinal: 1,
    compilationExtension: 'ts',
  } as unknown as JsdocExampleBlock;
  assertEquals(exampleSymbolImport(declared), undefined);
});

Deno.test('an example using a value documented elsewhere, without importing it, is not resolved by that other example', async () => {
  // The property, exercised through the real materialize + `deno check` path rather than through the
  // generated binding string: under the previous `declare global` preamble the second block below
  // compiled, because the first block's ambient const was visible program-wide. Asserting only the
  // binding string would pass even if the import stopped being injected into the example module.
  const documented = block(
    owner('substituteTokens', 'value', '@netscript/plugin/adapter'),
    "const stub = defineStub({ source: '%%N%%', tokens: ['N'] as const });\nvoid substituteTokens(stub, { N: 'x' });\n",
  );
  const borrower = block(
    owner('defineStub', 'value', '@netscript/plugin/adapter'),
    // References `substituteTokens` — documented by the block above — without importing it.
    "const stub = defineStub({ source: '%%N%%', tokens: ['N'] as const });\nvoid substituteTokens(stub, { N: 'x' });\n",
  );

  const result = await compileJsdocExamples(analysis([documented, borrower]), repositoryRoot);
  assertEquals(result.code, 1, 'the borrowing example must fail, not be silently resolved');
  assert(
    new RegExp(
      `TS2304 \\[ERROR\\]: Cannot find name 'substituteTokens'[\\s\\S]*?at [^\\n]*symbol defineStub`,
    ).test(result.diagnostics),
    'the borrowed symbol must be reported as an unbound name in the borrowing example',
  );
});

Deno.test('published API type errors reject the gate without a deferred allowance', async () => {
  const api = owner('buildPrismaWhere', 'value', '@netscript/contracts/query');
  const result = await compileJsdocExamples(
    analysis([
      block(
        api,
        `const filters = [{ field: 'status', operator: 'equals', value: 'active' }];
buildPrismaWhere(filters);`,
        1,
      ),
      block(
        api,
        `const info: { capabilities?: readonly string[] } = {};
console.log(info.capabilities.length);`,
        2,
      ),
      block(api, 'const repeated = 1;\nconst repeated = 2;', 3),
      block(api, 'const illustrative = { value: ... };', 4),
      block(
        api,
        `buildPrismaWhere([{ field: 'status', operator: 'equals', value: 'active' }]);`,
        5,
      ),
    ]),
    repositoryRoot,
  );
  assertEquals(result.failureCensus.typeError, 4, result.diagnostics);
  assertEquals(result.failureCensus.unboundName, 0);
  assertEquals(result.code, 1, result.diagnostics);
  assertEquals(result.enforcedFailureCount, 4);
  assert(result.rootLockUnchanged);
});
