import { join, toFileUrl } from '@std/path';
import type {
  JsdocExampleAnalysis,
  JsdocExampleBlock,
  JsdocExampleCompilationResult,
  JsdocFailureCensus,
  JsdocTypeErrorExample,
} from './jsdoc-example-contract.ts';
import {
  materializeSharedSupports,
  scaffoldAliasViolation,
  writeSnippetFile,
} from './snippet-supports.ts';
import { resolveWorkspaceSurface } from './snippet-workspace.ts';

interface SyntheticExampleModule {
  block: JsdocExampleBlock;
  path: string;
  headerLines: number;
}
interface PrecompileDiagnostic {
  message: string;
  failureClass: 'badSpecifier' | 'typeError';
  block: JsdocExampleBlock;
  tsCodes: number[];
}

interface DiagnosticClassification {
  census: Pick<JsdocFailureCensus, 'badSpecifier' | 'typeError' | 'unboundName'>;
  typeErrorExamples: JsdocTypeErrorExample[];
}

const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(|\bimport\s*)['"]([^'"]+)['"]/g;
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, 'g');

function stripAnsi(text: string): string {
  return text.replaceAll(ANSI_PATTERN, '');
}

function emptyFailureCensus(analysis: JsdocExampleAnalysis): JsdocFailureCensus {
  return {
    badSpecifier: 0,
    typeError: 0,
    unboundName: 0,
    unfenced: analysis.census.unfenced,
    malformed: analysis.census.malformed,
  };
}

/** Every classified example failure is enforced, including published-API type errors. */
function enforcedFailures(census: JsdocFailureCensus): number {
  return census.badSpecifier + census.typeError + census.unboundName + census.unfenced +
    census.malformed;
}

function ownerLabel(block: JsdocExampleBlock): string {
  return `${block.owner.sourcePath} · ${block.owner.kind}${
    block.owner.symbol ? ` ${block.owner.symbol}` : ''
  } · example ${block.exampleOrdinal} · fence ${block.fenceOrdinal}`;
}

function importsOwnSymbol(body: string, symbol: string): boolean {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`import[^;]*\\b${escaped}\\b[^;]*from\\s`, 's').test(body);
}

/** True when the example itself declares the symbol, which a second binding would collide with. */
function declaresOwnSymbol(body: string, symbol: string): boolean {
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `\\b(?:type|interface|class|const|let|var|function|enum)\\s+${escaped}\\b`,
  ).test(body);
}

/**
 * Bind the documented symbol in the example module with a real import.
 *
 * Every example is checked in one `deno check` program, so a `declare global` binding is visible to
 * every other example module. That leaked documented symbols across examples, and any symbol
 * documented more than once — two packages exporting the same name, or one symbol carrying several
 * `@example` blocks — collided as TS2451 inside `preamble.ts`, a module no example owns, whose
 * diagnostics were then dropped entirely. A real import is scoped to its module, carries the
 * declaration's genuine type parameters and constraints, and cannot collide.
 *
 * Skipped when the example already imports or declares the symbol itself.
 */
export function exampleSymbolImport(block: JsdocExampleBlock): string | undefined {
  const owner = block.owner;
  if (owner.kind !== 'symbol' || !owner.symbol || !owner.publicSpecifier) return undefined;
  if (importsOwnSymbol(block.body, owner.symbol)) return undefined;
  if (declaresOwnSymbol(block.body, owner.symbol)) return undefined;
  const keyword = owner.declarationKind === 'type' ? 'import type' : 'import';
  return `${keyword} { ${owner.symbol} } from ${JSON.stringify(owner.publicSpecifier)};`;
}

/** The example module binds its own symbol; the preamble only makes the module a module. */
function preamble(): string {
  return 'export {};\n';
}

function forbiddenSpecifier(
  block: JsdocExampleBlock,
  publicImports: Record<string, string>,
): string | undefined {
  for (const match of block.body.matchAll(IMPORT_SPECIFIER)) {
    const specifier = match[1];
    if (!specifier) continue;
    if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:')) {
      return `relative/absolute import ${
        JSON.stringify(specifier)
      } is not a published consumer specifier`;
    }
    if (specifier.startsWith('@netscript/') && !(specifier in publicImports)) {
      return `undeclared NetScript subpath ${JSON.stringify(specifier)}`;
    }
    const scaffoldViolation = scaffoldAliasViolation(specifier, block.owner.memberName);
    if (scaffoldViolation) return scaffoldViolation;
  }
  return undefined;
}

function invalidPlaceholder(
  block: JsdocExampleBlock,
): { message: string; tsCodes: number[] } | undefined {
  const code = maskCommentsAndStrings(block.body);
  if (/\.\.\.\s*(?=[,)};\n])/.test(code)) {
    return {
      message:
        'standalone ellipsis is not valid TypeScript; narrow the example or provide a typed stand-in',
      tsCodes: [1109],
    };
  }
  if (/^\s*[A-Za-z_$][\w$]*\s*:/.test(code)) {
    return {
      message:
        'object-member fragment is not valid as a standalone module; narrow or wrap the example',
      tsCodes: [1005],
    };
  }
  return undefined;
}

function maskCommentsAndStrings(source: string): string {
  let result = '';
  let state: 'code' | 'lineComment' | 'blockComment' | 'single' | 'double' | 'template' = 'code';
  let escaped = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    const next = source[index + 1];
    if (state === 'code') {
      if (character === '/' && next === '/') {
        result += '  ';
        state = 'lineComment';
        index += 1;
      } else if (character === '/' && next === '*') {
        result += '  ';
        state = 'blockComment';
        index += 1;
      } else if (character === "'") {
        result += ' ';
        state = 'single';
      } else if (character === '"') {
        result += ' ';
        state = 'double';
      } else if (character === '`') {
        result += ' ';
        state = 'template';
      } else {
        result += character;
      }
      continue;
    }
    if (state === 'lineComment') {
      if (character === '\n') {
        result += '\n';
        state = 'code';
      } else result += ' ';
      continue;
    }
    if (state === 'blockComment') {
      if (character === '*' && next === '/') {
        result += '  ';
        state = 'code';
        index += 1;
      } else result += character === '\n' ? '\n' : ' ';
      continue;
    }
    result += character === '\n' ? '\n' : ' ';
    if (escaped) {
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (
      (state === 'single' && character === "'") ||
      (state === 'double' && character === '"') ||
      (state === 'template' && character === '`')
    ) {
      state = 'code';
    }
  }
  return result;
}

async function materializeModules(
  tempRoot: string,
  blocks: JsdocExampleBlock[],
  imports: Record<string, string>,
): Promise<{ modules: SyntheticExampleModule[]; policyDiagnostics: PrecompileDiagnostic[] }> {
  const modules: SyntheticExampleModule[] = [];
  const policyDiagnostics: PrecompileDiagnostic[] = [];
  for (const [index, block] of blocks.entries()) {
    if (!block.compilationExtension) continue;
    const forbidden = forbiddenSpecifier(block, imports);
    if (forbidden) {
      policyDiagnostics.push({
        message: `${ownerLabel(block)}: ${forbidden}`,
        failureClass: 'badSpecifier',
        block,
        tsCodes: [],
      });
      continue;
    }
    if (block.exemptionReason !== undefined) continue;
    const placeholder = invalidPlaceholder(block);
    if (placeholder) {
      policyDiagnostics.push({
        message: `${ownerLabel(block)}: ${placeholder.message}`,
        failureClass: 'typeError',
        block,
        tsCodes: placeholder.tsCodes,
      });
      continue;
    }
    const directory = join(tempRoot, 'examples', String(index + 1));
    const preamblePath = join(directory, 'preamble.ts');
    const modulePath = join(directory, `example.${block.compilationExtension}`);
    await writeSnippetFile(preamblePath, preamble());
    const symbolImport = exampleSymbolImport(block);
    const header = [`// ${ownerLabel(block)}`, `import './preamble.ts';`];
    if (symbolImport) header.push(symbolImport);
    await writeSnippetFile(modulePath, `${header.join('\n')}\n${block.body}\n`);
    modules.push({ block, path: modulePath, headerLines: header.length });
  }
  return { modules, policyDiagnostics };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mapDiagnostics(raw: string, modules: SyntheticExampleModule[]): string {
  let mapped = raw;
  for (const module of modules) {
    const label = ownerLabel(module.block);
    for (const generated of [module.path, toFileUrl(module.path).href]) {
      mapped = mapped.replace(
        new RegExp(`${escapeRegExp(generated)}:(\\d+):(\\d+)`, 'g'),
        (_match, line: string, column: string) =>
          `${label}:${Math.max(1, Number(line) - module.headerLines)}:${column}`,
      );
      mapped = mapped.replaceAll(generated, label);
    }
  }
  return mapped;
}

function classifyDiagnostics(
  raw: string,
  modules: SyntheticExampleModule[],
  policyDiagnostics: PrecompileDiagnostic[],
  analysis: JsdocExampleAnalysis,
): {
  failureCensus: JsdocFailureCensus;
  typeErrorExamples: JsdocTypeErrorExample[];
  classifiedCompilerFailureCount: number;
} {
  const census = emptyFailureCensus(analysis);
  const precompiledTypeErrors = policyDiagnostics
    .filter((finding) => finding.failureClass === 'typeError')
    .map((finding): JsdocTypeErrorExample => ({
      failureClass: 'typeError',
      owner: finding.block.owner,
      exampleOrdinal: finding.block.exampleOrdinal,
      fenceOrdinal: finding.block.fenceOrdinal,
      tsCodes: finding.tsCodes,
    }));
  census.badSpecifier =
    policyDiagnostics.filter((finding) => finding.failureClass === 'badSpecifier').length;
  census.typeError = precompiledTypeErrors.length;
  const compiler = classifyDenoCheckDiagnostics(raw, modules);
  census.badSpecifier += compiler.census.badSpecifier;
  census.typeError += compiler.census.typeError;
  census.unboundName += compiler.census.unboundName;
  return {
    failureCensus: census,
    typeErrorExamples: [...precompiledTypeErrors, ...compiler.typeErrorExamples],
    classifiedCompilerFailureCount: Object.values(compiler.census).reduce(
      (sum, count) => sum + count,
      0,
    ),
  };
}

/**
 * Count compiler diagnostics that no example module owns.
 *
 * `classifyDenoCheckDiagnostics` attributes a diagnostic by matching its `at <path>` against a
 * synthetic module. Anything it cannot match — a support file, or the preamble — was previously
 * invisible: `unclassifiedCompilerFailure` only fired when *zero* diagnostics were classified, which
 * is never true while the deferred corpus is non-empty. A whole class of error could therefore
 * vanish. These are counted and reported so the gate fails instead.
 */
export function unattributedDiagnostics(
  raw: string,
  modules: ReadonlyArray<{ path: string }>,
): string[] {
  const normalized = stripAnsi(raw);
  const owned = modules.flatMap((module) => [module.path, toFileUrl(module.path).href]);
  const unattributed: string[] = [];
  for (
    const match of normalized.matchAll(/TS(\d+) \[ERROR\]:[\s\S]*?\n\s+at ([^\n]+):(\d+):(\d+)/g)
  ) {
    const location = match[2] ?? '';
    if (owned.some((path) => location.startsWith(path))) continue;
    unattributed.push(`TS${match[1]} at ${location}:${match[3]}:${match[4]}`);
  }
  return unattributed;
}

/**
 * Classify each synthetic module from deterministic, ANSI-independent Deno diagnostics.
 *
 * All classes are enforced failures. Published-API type errors also retain their owner and
 * diagnostic codes for the attributable census.
 */
export function classifyDenoCheckDiagnostics(
  raw: string,
  modules: ReadonlyArray<{ path: string; block: JsdocExampleBlock }>,
): DiagnosticClassification {
  const census = { badSpecifier: 0, typeError: 0, unboundName: 0 };
  const typeErrorExamples: JsdocTypeErrorExample[] = [];
  const normalized = stripAnsi(raw);
  for (const module of modules) {
    const paths = [module.path, toFileUrl(module.path).href];
    const relatedCodes = [
      ...normalized.matchAll(/TS(\d+) \[ERROR\]:[\s\S]*?\n\s+at ([^\n]+):(\d+):(\d+)/g),
    ]
      .filter((match) => paths.some((path) => match[2]?.startsWith(path)))
      .map((match) => Number(match[1]));
    if (relatedCodes.length === 0) continue;
    const tsCodes = [...new Set(relatedCodes)].sort((a, b) => a - b);
    if (relatedCodes.some((code) => code === 2305 || code === 2307 || code === 2724)) {
      census.badSpecifier += 1;
    } else if (relatedCodes.some((code) => code === 2304 || code === 2552 || code === 18004)) {
      census.unboundName += 1;
    } else {
      census.typeError += 1;
      typeErrorExamples.push({
        failureClass: 'typeError',
        owner: module.block.owner,
        exampleOrdinal: module.block.exampleOrdinal,
        fenceOrdinal: module.block.fenceOrdinal,
        tsCodes,
      });
    }
  }
  return { census, typeErrorExamples };
}

/** Compile published JSDoc examples in isolated modules without importing or executing them. */
export async function compileJsdocExamples(
  analysis: JsdocExampleAnalysis,
  repositoryRoot: string,
): Promise<JsdocExampleCompilationResult> {
  const failureCensus = emptyFailureCensus(analysis);
  const policyErrors = analysis.findings.filter((finding) =>
    finding.disposition === 'unfenced' || finding.disposition === 'malformed'
  );
  if (analysis.census.candidates === 0 || analysis.census.checked === 0) {
    const condition = analysis.census.candidates === 0 ? 'zero candidates' : 'zero checked modules';
    return {
      code: 1,
      diagnostics: `empty selection refused: ${condition}; deno check was not spawned`,
      failureCensus,
      enforcedFailureCount: enforcedFailures(failureCensus),
      typeErrorExamples: [],
      rootLockUnchanged: true,
      temporaryLockRewritten: false,
      denoCheckSpawned: false,
    };
  }

  const tempRoot = await Deno.makeTempDir({ prefix: 'netscript-jsdoc-examples-' });
  const rootLockPath = join(repositoryRoot, 'deno.lock');
  const rootLockBefore = await Deno.readTextFile(rootLockPath);
  try {
    const supportImports = await materializeSharedSupports(tempRoot);
    const workspace = await resolveWorkspaceSurface(repositoryRoot, supportImports, {
      publishedOnly: true,
    });
    const { modules, policyDiagnostics } = await materializeModules(
      tempRoot,
      analysis.blocks,
      workspace.imports,
    );
    if (modules.length === 0) {
      const classified = classifyDiagnostics('', modules, policyDiagnostics, analysis);
      return {
        code: 1,
        diagnostics: [
          ...policyDiagnostics.map((finding) => finding.message),
          'empty selection refused: zero checked modules; deno check was not spawned',
        ].join('\n'),
        failureCensus: classified.failureCensus,
        enforcedFailureCount: enforcedFailures(classified.failureCensus),
        typeErrorExamples: classified.typeErrorExamples,
        rootLockUnchanged: true,
        temporaryLockRewritten: false,
        denoCheckSpawned: false,
      };
    }
    const configPath = join(tempRoot, 'deno.json');
    await Deno.writeTextFile(
      configPath,
      `${
        JSON.stringify(
          {
            compilerOptions: {
              strict: true,
              noImplicitAny: true,
              noImplicitReturns: true,
              isolatedDeclarations: false,
              jsx: 'precompile',
              jsxImportSource: 'preact',
              lib: ['dom', 'deno.ns', 'deno.unstable'],
            },
            imports: workspace.imports,
            scopes: workspace.scopes,
            catalog: workspace.catalog,
          },
          null,
          2,
        )
      }\n`,
    );
    const tempLockPath = join(tempRoot, 'deno.lock');
    await Deno.copyFile(rootLockPath, tempLockPath);
    // Keep the Windows command line bounded while checking every isolated example module.
    const entryPath = join(tempRoot, 'examples.ts');
    await Deno.writeTextFile(
      entryPath,
      `${
        modules.map((module) => `import ${JSON.stringify(toFileUrl(module.path).href)};`).join('\n')
      }\n`,
    );
    const output = await new Deno.Command(Deno.execPath(), {
      cwd: repositoryRoot,
      env: { FORCE_COLOR: '0', NO_COLOR: '1' },
      args: [
        'check',
        '--unstable-kv',
        '--lock',
        tempLockPath,
        '--config',
        configPath,
        entryPath,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const stderr = stripAnsi(new TextDecoder().decode(output.stderr));
    const rootLockAfter = await Deno.readTextFile(rootLockPath);
    const tempLockAfter = await Deno.readTextFile(tempLockPath);
    const rootLockUnchanged = rootLockBefore === rootLockAfter;
    if (!rootLockUnchanged) throw new Error('tracked root deno.lock changed during JSDoc check');
    const classified = classifyDiagnostics(
      stderr,
      modules,
      policyDiagnostics,
      analysis,
    );
    // A diagnostic no example owns must never be silently dropped, even when siblings classified.
    const unowned = unattributedDiagnostics(stderr, modules);
    const diagnostics = [
      ...policyErrors.map((finding) =>
        `${finding.owner.sourcePath} · ${finding.owner.kind}${
          finding.owner.symbol ? ` ${finding.owner.symbol}` : ''
        } · example ${finding.exampleOrdinal}: ${finding.reason}`
      ),
      ...policyDiagnostics.map((finding) => finding.message),
      mapDiagnostics(stderr, modules).trim(),
      unowned.length === 0 ? '' : [
        `unattributed compiler diagnostics: ${unowned.length}`,
        ...unowned.map((entry) => `  ${entry}`),
      ].join('\n'),
    ].filter(Boolean).join('\n');
    const enforcedFailureCount = enforcedFailures(classified.failureCensus);
    const unclassifiedCompilerFailure = output.code !== 0 &&
      classified.classifiedCompilerFailureCount === 0;
    const code = enforcedFailureCount === 0 && !unclassifiedCompilerFailure && unowned.length === 0
      ? 0
      : 1;
    return {
      code,
      diagnostics,
      failureCensus: classified.failureCensus,
      enforcedFailureCount,
      typeErrorExamples: classified.typeErrorExamples,
      rootLockUnchanged,
      temporaryLockRewritten: rootLockBefore !== tempLockAfter,
      denoCheckSpawned: true,
    };
  } finally {
    await Deno.remove(tempRoot, { recursive: true });
  }
}
