import { parse, tokTypes } from 'npm:@babel/parser@8.1.9';
import { z } from 'zod';
import { walk } from 'jsr:@std/fs@^1.0.0/walk';
import { globToRegExp, join, normalize, relative } from 'jsr:@std/path@^1.0.0';
import { discoverWorkspaceMembers, readJsonFile, type WorkspaceMember } from '../deps/workspace.ts';

interface ImportMetaPath {
  identifier: string;
  line: number;
}

export interface TextImportFinding {
  check: 'text-imports';
  path: string;
  line: number;
  read: 'Deno.readTextFile' | 'Deno.readFile';
  message: string;
  declarationLine?: number;
}

export interface FileUrlImportMetaFinding {
  check: 'file-url-import-meta';
  path: string;
  line: number;
  message: string;
  guardLine?: number;
}

export interface ImportAttributeFinding {
  check: 'import-attributes';
  path: string;
  line: number;
  message: string;
}

export interface SelfImportFinding {
  path: string;
  line: number;
  member: string;
  specifier: string;
  message: string;
}

type PreflightFinding = TextImportFinding | FileUrlImportMetaFinding | ImportAttributeFinding;

interface Options {
  root: string;
  files: string[];
}

interface PublishRules {
  include: readonly string[];
  exclude: readonly string[];
}

interface PublishConfig {
  include?: unknown;
  exclude?: unknown;
}

/** One TypeScript source file selected by a publishable NetScript member's publish rules. */
export interface PublishedSourceFile {
  member: WorkspaceMember;
  path: string;
  memberRelativePath: string;
}

const sourceExtensions = new Set(['.ts', '.tsx']);

/** Scan one source file for registry-unsafe asset loading. */
export async function scanFile(path: string): Promise<PreflightFinding[]> {
  const source = await Deno.readTextFile(path);
  return scanSource(source, normalize(path));
}

/** Scan source text for the narrow preflight read patterns. */
export function scanSource(source: string, path: string): PreflightFinding[] {
  return scanSourceWithParsed(source, path, parsePreflightSource(source, path));
}

function scanSourceWithParsed(
  source: string,
  path: string,
  parsed: ParsedPreflight | null,
): PreflightFinding[] {
  const dataRanges = parsed?.dataRanges ?? [];
  const importMetaPaths = collectImportMetaPathIdentifiers(source, dataRanges);
  return [
    ...findImportAttributes(source, path, parsed),
    ...findIdentifierReads(source, path, importMetaPaths, dataRanges),
    ...findInlineReads(source, path, dataRanges),
    ...findImportMetaFileUrlConversions(source, path, dataRanges),
  ];
}

interface SourceDataRange {
  start: number;
  end: number;
}

interface ParsedPreflight {
  readonly program: unknown;
  readonly dataRanges: readonly SourceDataRange[];
  readonly hasErrors: boolean;
}

const sourceTokenSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  type: z.union([z.string(), z.object({ label: z.string() })]),
});

const sourceDataTokenKinds: ReadonlySet<string> = new Set([
  tokTypes.string.label,
  tokTypes.templateTail.label,
  tokTypes.templateNonTail.label,
  tokTypes.regexp.label,
  tokTypes.jsxText.label,
  'CommentLine',
  'CommentBlock',
]);

const IMPORT_ATTRIBUTE_MESSAGE =
  'Import attributes are conditionally banned in publishable source; embed the asset as a generated TypeScript constant. Lift this ban only when https://github.com/denoland/deno/issues/35546 is fixed, merged, and released, and an authenticated canary publish of a text-import probe is green.';

/** Parse once with Babel 8 to extract both AST and inert token ranges; fail closed on parse errors. */
function parsePreflightSource(source: string, path: string): ParsedPreflight | null {
  try {
    const result = parse(source, {
      sourceType: 'unambiguous',
      plugins: path.endsWith('.tsx')
        ? ['typescript', 'jsx', 'decorators-legacy']
        : [['typescript', { dts: path.endsWith('.d.ts') }], 'decorators-legacy'],
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      allowUndeclaredExports: true,
      errorRecovery: true,
      tokens: true,
    });
    const tokens = z.array(sourceTokenSchema).parse(result.tokens ?? []);
    const dataRanges = tokens.filter((token) => {
      const kind = typeof token.type === 'string' ? token.type : token.type.label;
      return sourceDataTokenKinds.has(kind);
    }).map(({ start, end }) => ({ start, end }));
    return {
      program: result.program,
      dataRanges,
      hasErrors: Array.isArray(result.errors) && result.errors.length > 0,
    };
  } catch {
    // Unclassified syntax retains every candidate match; parser failure cannot suppress a finding.
    // Deno's separate source check owns syntax validity.
    return null;
  }
}

function isSourceDataAt(ranges: readonly SourceDataRange[], index: number): boolean {
  return ranges.some((range) => index >= range.start && index < range.end);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nodeStartLine(node: unknown): number | undefined {
  if (!isRecord(node) || !isRecord(node.loc) || !isRecord(node.loc.start)) return undefined;
  return typeof node.loc.start.line === 'number' ? node.loc.start.line : undefined;
}

function walkAst(node: unknown, visit: (current: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit);
    return;
  }
  if (!isRecord(node)) return;
  if (typeof node.type === 'string') visit(node);
  for (const [key, child] of Object.entries(node)) {
    if (
      key === 'loc' || key === 'tokens' || key === 'comments' || key === 'extra' ||
      key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments'
    ) continue;
    if (child && typeof child === 'object') walkAst(child, visit);
  }
}

function dynamicImportWithLine(options: unknown): number | undefined {
  if (!isRecord(options) || options.type !== 'ObjectExpression') return undefined;
  if (!Array.isArray(options.properties)) return undefined;
  for (const prop of options.properties) {
    if (!isRecord(prop) || prop.type !== 'ObjectProperty' || prop.computed === true) continue;
    const key = prop.key;
    if (!isRecord(key)) continue;
    const keyName = key.type === 'Identifier'
      ? key.name
      : key.type === 'StringLiteral'
      ? key.value
      : undefined;
    if (keyName === 'with' || keyName === 'assert') {
      return nodeStartLine(prop) ?? nodeStartLine(options);
    }
  }
  return undefined;
}

function findImportAttributes(
  source: string,
  path: string,
  parsed: ParsedPreflight | null,
): ImportAttributeFinding[] {
  const findings: ImportAttributeFinding[] = [];
  const seenLines = new Set<number>();
  const addFinding = (line: number): void => {
    if (seenLines.has(line)) return;
    seenLines.add(line);
    findings.push({
      check: 'import-attributes',
      path,
      line,
      message: IMPORT_ATTRIBUTE_MESSAGE,
    });
  };
  // This conditional registry guard preserves the release lineage: #138/#142 exposed the alpha.6
  // half-publish, #143 recovered with generated string constants, and beta.10 reproduced a partial
  // publish tracked upstream as https://github.com/denoland/deno/issues/35546.
  if (parsed) {
    walkAst(parsed.program, (node) => {
      switch (node.type) {
        case 'ImportDeclaration':
        case 'ExportAllDeclaration':
        case 'ExportNamedDeclaration': {
          if (Array.isArray(node.attributes) && node.attributes.length > 0) {
            addFinding(nodeStartLine(node.attributes[0]) ?? nodeStartLine(node) ?? 1);
          }
          break;
        }
        case 'ImportExpression': {
          const withLine = dynamicImportWithLine(node.options);
          if (withLine !== undefined) addFinding(withLine);
          break;
        }
      }
    });
  }
  if (!parsed || parsed.hasErrors) {
    const dataRanges = parsed?.dataRanges ?? [];
    for (const match of source.matchAll(/\bwith\s*\{\s*(?:['"]type['"]|type)\s*:/g)) {
      if (match.index === undefined || isSourceDataAt(dataRanges, match.index)) continue;
      addFinding(lineAt(source, match.index));
    }
  }
  return findings;
}

/** Discover publishable workspace source files and scan them. */
export async function scanPublishSurface(root: string): Promise<PreflightFinding[]> {
  return await scanFiles((await discoverPublishedSourceFiles(root)).map((entry) => entry.path));
}

/** Discover publish-rule-selected TypeScript sources for publishable `@netscript/*` members. */
export async function discoverPublishedSourceFiles(root: string): Promise<PublishedSourceFile[]> {
  const members = await discoverPublishableNetscriptMembers(root);
  const files: PublishedSourceFile[] = [];
  for (const member of members) {
    const rules = await readPublishRules(root, member);
    const memberRoot = join(root, member.root);
    for await (
      const entry of walk(memberRoot, {
        includeDirs: false,
        exts: [...sourceExtensions],
        skip: [
          /(?:^|[/\\])node_modules(?:[/\\]|$)/,
          /(?:^|[/\\])\.generated(?:[/\\]|$)/,
          /(?:^|[/\\])\.git(?:[/\\]|$)/,
        ],
      })
    ) {
      const relativePath = normalize(relative(root, entry.path));
      const memberRelativePath = normalize(relative(memberRoot, entry.path));
      if (
        isSourceFile(entry.path) && !isTestFile(relativePath) &&
        isPublishedPath(memberRelativePath, rules)
      ) {
        files.push({ member, path: entry.path, memberRelativePath });
      }
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** Discover publishable workspace member source files that import their own bare specifier. */
export async function scanSelfImports(
  root: string,
  parsedCache?: Map<string, ParsedPreflight | null>,
): Promise<SelfImportFinding[]> {
  const findings: SelfImportFinding[] = [];
  const members = await discoverPublishableNetscriptMembers(root);
  for (const member of members) {
    const sourceRoot = join(root, member.root, 'src');
    try {
      const stat = await Deno.stat(sourceRoot);
      if (!stat.isDirectory) continue;
    } catch {
      continue;
    }
    for await (
      const entry of walk(sourceRoot, {
        includeDirs: false,
        exts: [...sourceExtensions],
        skip: [
          /(?:^|[/\\])node_modules(?:[/\\]|$)/,
          /(?:^|[/\\])\.generated(?:[/\\]|$)/,
          /(?:^|[/\\])\.git(?:[/\\]|$)/,
        ],
      })
    ) {
      const path = normalize(relative(root, entry.path));
      const source = await Deno.readTextFile(entry.path);
      const cacheKey = normalize(entry.path);
      const parsed = parsedCache?.has(cacheKey)
        ? parsedCache.get(cacheKey)!
        : parsePreflightSource(source, path);
      findings.push(...scanSelfImportSourceWithParsed(source, path, member.name, parsed));
    }
  }
  return findings;
}

/** Scan one source string for imports from the owning workspace member's bare specifier. */
export function scanSelfImportSource(
  source: string,
  path: string,
  memberName: string,
): SelfImportFinding[] {
  return scanSelfImportSourceWithParsed(
    source,
    path,
    memberName,
    parsePreflightSource(source, path),
  );
}

function scanSelfImportSourceWithParsed(
  source: string,
  path: string,
  memberName: string,
  parsed: ParsedPreflight | null,
): SelfImportFinding[] {
  const findings: SelfImportFinding[] = [];
  const seen = new Set<string>();
  const recordSelfImport = (line: number, matchedSpecifier: string): void => {
    const key = `${line}\0${matchedSpecifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      path,
      line,
      member: memberName,
      specifier: matchedSpecifier,
      message:
        `${memberName} source imports its own bare specifier '${matchedSpecifier}'; use a relative path so deno publish cannot resolve the package from JSR.`,
    });
  };
  const matchesSelfSpecifier = (value: string): boolean =>
    value === memberName || value.startsWith(`${memberName}/`);
  if (parsed) {
    walkAst(parsed.program, (node) => {
      let literal: unknown;
      switch (node.type) {
        case 'ImportDeclaration':
        case 'ExportAllDeclaration':
        case 'ImportExpression':
        case 'TSImportType':
          literal = node.source;
          break;
        case 'ExportNamedDeclaration':
          literal = node.source;
          break;
        case 'TSExternalModuleReference':
          literal = node.expression;
          break;
        default:
          return;
      }
      if (
        isRecord(literal) && literal.type === 'StringLiteral' &&
        typeof literal.value === 'string' && matchesSelfSpecifier(literal.value)
      ) {
        recordSelfImport(nodeStartLine(node) ?? nodeStartLine(literal) ?? 1, literal.value);
      }
    });
  }
  if (!parsed || parsed.hasErrors) {
    const dataRanges = parsed?.dataRanges ?? [];
    const fallbackSpecifier = new RegExp(
      `(?:from\\s+|import\\s*\\(\\s*|import\\s+)['"](${
        escapeRegExp(memberName)
      }(?:/[^'"\\s]+)?)['"]`,
      'g',
    );
    for (const match of source.matchAll(fallbackSpecifier)) {
      if (match.index === undefined || isSourceDataAt(dataRanges, match.index)) continue;
      const matchedSpecifier = match[1];
      if (!matchedSpecifier) continue;
      recordSelfImport(lineAt(source, match.index), matchedSpecifier);
    }
  }
  return findings;
}

async function discoverPublishableNetscriptMembers(root: string): Promise<WorkspaceMember[]> {
  return (await discoverWorkspaceMembers(root)).filter((member) =>
    member.publishable && member.name.startsWith('@netscript/')
  );
}

async function readPublishRules(root: string, member: WorkspaceMember): Promise<PublishRules> {
  const config = await readJsonFile(join(root, member.denoJsonPath));
  const publish = config.publish;
  if (!publish || typeof publish !== 'object' || Array.isArray(publish)) {
    return { include: [], exclude: [] };
  }
  const publishConfig = publish as PublishConfig;
  const include = Array.isArray(publishConfig.include)
    ? publishConfig.include.filter((value): value is string => typeof value === 'string')
    : [];
  const exclude = Array.isArray(publishConfig.exclude)
    ? publishConfig.exclude.filter((value): value is string => typeof value === 'string')
    : [];
  return { include, exclude };
}

function isPublishedPath(path: string, rules: PublishRules): boolean {
  const included = rules.include.length === 0 ||
    rules.include.some((pattern) => matchesPublishPattern(path, pattern));
  if (!included) return false;
  return !rules.exclude.some((pattern) => matchesPublishPattern(path, pattern));
}

function matchesPublishPattern(path: string, pattern: string): boolean {
  const normalizedPattern = normalize(pattern).replace(/^\.\//, '');
  if (normalizedPattern.endsWith('/')) {
    return path.startsWith(normalizedPattern);
  }
  return globToRegExp(normalizedPattern, { extended: true, globstar: true }).test(path);
}

async function scanFiles(
  files: string[],
  parsedCache?: Map<string, ParsedPreflight | null>,
): Promise<PreflightFinding[]> {
  const findings: PreflightFinding[] = [];
  for (const file of files.sort()) {
    const normalizedPath = normalize(file);
    const source = await Deno.readTextFile(file);
    const parsed = parsePreflightSource(source, normalizedPath);
    parsedCache?.set(normalizedPath, parsed);
    findings.push(...scanSourceWithParsed(source, normalizedPath, parsed));
  }
  return findings;
}

function collectImportMetaPathIdentifiers(
  source: string,
  dataRanges: readonly SourceDataRange[],
): Map<string, ImportMetaPath> {
  const identifiers = new Map<string, ImportMetaPath>();
  const urlDecl =
    /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(?:fromFileUrl\s*\(\s*)?new\s+URL\s*\(\s*(['"`])(?:\\.|(?!\2).)*\2\s*,\s*import\.meta\.url\s*\)/g;
  for (const match of source.matchAll(urlDecl)) {
    if (match.index !== undefined && isSourceDataAt(dataRanges, match.index)) continue;
    const identifier = match[1];
    if (!identifier || match.index === undefined) continue;
    identifiers.set(identifier, {
      identifier,
      line: lineAt(source, match.index),
    });
  }
  return identifiers;
}

function findIdentifierReads(
  source: string,
  path: string,
  importMetaPaths: Map<string, ImportMetaPath>,
  dataRanges: readonly SourceDataRange[],
): TextImportFinding[] {
  const findings: TextImportFinding[] = [];
  const readCall = /\bDeno\.(readTextFile|readFile)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g;
  for (const match of source.matchAll(readCall)) {
    if (match.index === undefined) continue;
    if (isSourceDataAt(dataRanges, match.index)) continue;
    const line = lineAt(source, match.index);
    if (hasAllowlist(source, line)) continue;
    const identifier = match[2];
    if (!identifier) continue;
    const declaration = importMetaPaths.get(identifier);
    if (!declaration) continue;
    const read = readName(match[1]);
    findings.push({
      check: 'text-imports',
      path,
      line,
      read,
      declarationLine: declaration.line,
      message:
        `${read} reads ${identifier}, declared from new URL(..., import.meta.url) on line ${declaration.line}; use a generated TypeScript string constant instead.`,
    });
  }
  return findings;
}

function findInlineReads(
  source: string,
  path: string,
  dataRanges: readonly SourceDataRange[],
): TextImportFinding[] {
  const findings: TextImportFinding[] = [];
  const inlineRead =
    /\bDeno\.(readTextFile|readFile)\s*\(\s*new\s+URL\s*\(\s*(['"`])(?:\\.|(?!\2).)*\2\s*,\s*import\.meta\.url\s*\)/g;
  for (const match of source.matchAll(inlineRead)) {
    if (match.index === undefined) continue;
    if (isSourceDataAt(dataRanges, match.index)) continue;
    const line = lineAt(source, match.index);
    if (hasAllowlist(source, line)) continue;
    const read = readName(match[1]);
    findings.push({
      check: 'text-imports',
      path,
      line,
      read,
      message:
        `${read} reads new URL(..., import.meta.url) inline; use a generated TypeScript string constant instead.`,
    });
  }
  return findings;
}

function findImportMetaFileUrlConversions(
  source: string,
  path: string,
  dataRanges: readonly SourceDataRange[],
): FileUrlImportMetaFinding[] {
  const findings: FileUrlImportMetaFinding[] = [];
  const fileUrlConversion =
    /(?:\bdirname\s*\(\s*)?\bfromFileUrl\s*\(\s*(?:import\.meta\.url|new\s+URL\s*\(\s*(['"`])(?:\\.|(?!\1).)*\1\s*,\s*import\.meta\.url\s*\))\s*\)/g;
  for (const match of source.matchAll(fileUrlConversion)) {
    if (match.index === undefined) continue;
    if (isSourceDataAt(dataRanges, match.index)) continue;
    const line = lineAt(source, match.index);
    if (hasAllowlist(source, line)) continue;
    const guardLine = nearbyFileProtocolGuardLine(source, line);
    if (guardLine !== undefined) continue;
    findings.push({
      check: 'file-url-import-meta',
      path,
      line,
      message:
        'fromFileUrl converts import.meta.url without a nearby file: protocol guard; published JSR source may run with an https: import.meta.url.',
    });
  }
  return findings;
}

function readName(name: string | undefined): 'Deno.readTextFile' | 'Deno.readFile' {
  return name === 'readFile' ? 'Deno.readFile' : 'Deno.readTextFile';
}

function isTextImportFinding(finding: PreflightFinding): finding is TextImportFinding {
  return finding.check === 'text-imports';
}

function isFileUrlImportMetaFinding(
  finding: PreflightFinding,
): finding is FileUrlImportMetaFinding {
  return finding.check === 'file-url-import-meta';
}

function isImportAttributeFinding(
  finding: PreflightFinding,
): finding is ImportAttributeFinding {
  return finding.check === 'import-attributes';
}

function lineAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

function hasAllowlist(source: string, line: number): boolean {
  const text = source.split('\n')[line - 1] ?? '';
  return /\/\/\s*preflight-allow:\s*\S+/.test(text);
}

function nearbyFileProtocolGuardLine(source: string, line: number): number | undefined {
  // Heuristic: direct fromFileUrl(import.meta.url) conversions are acceptable only when the same
  // small block guards import.meta-derived URLs with `protocol ===/!== 'file:'`.
  // Lazy default parameters are not exempt unless they carry that nearby guard.
  const lines = source.split('\n');
  const start = Math.max(0, line - 4);
  const end = Math.min(lines.length, line + 3);
  for (let index = start; index < end; index++) {
    if (/\bprotocol\s*(?:={2,3}|!==?)\s*['"]file:/.test(lines[index] ?? '')) {
      return index + 1;
    }
  }
  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSourceFile(path: string): boolean {
  return [...sourceExtensions].some((extension) => path.endsWith(extension));
}

function isTestFile(path: string): boolean {
  const normalized = normalize(path);
  return /(?:^|[/\\])tests?(?:[/\\]|$)/.test(normalized) ||
    /(?:^|[/\\])__fixtures__(?:[/\\]|$)/.test(normalized) ||
    /(?:^|[/\\])[^/\\]+(?:_test|\.test)\.tsx?$/.test(normalized);
}

function parseArgs(argv: string[]): Options | null {
  const files: string[] = [];
  let root = Deno.cwd();
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--') continue;
    switch (arg) {
      case '--root':
        root = requireValue(argv, ++index, arg);
        break;
      case '--file':
        files.push(requireValue(argv, ++index, arg));
        break;
      case '--help':
        printHelp();
        return null;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { root, files };
}

function requireValue(argv: string[], index: number, flag: string): string {
  const value = argv[index];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

function printHelp(): void {
  console.log(`Usage:
  deno run --allow-read .llm/tools/release/preflight-text-imports.ts [options]

Options:
  --root <path>  Repository root to scan. Defaults to the current directory.
  --file <path>  Scan an explicit file. Repeatable; bypasses workspace discovery.
  --help         Show this help.`);
}

async function main(): Promise<void> {
  const options = parseArgs(Deno.args);
  if (!options) return;
  const parsedCache = new Map<string, ParsedPreflight | null>();
  const textImportFindings = options.files.length > 0
    ? await scanFiles(options.files)
    : await scanFiles(
      (await discoverPublishedSourceFiles(options.root)).map((entry) => entry.path),
      parsedCache,
    );
  const textReadFindings = textImportFindings.filter(isTextImportFinding);
  const fileUrlFindings = textImportFindings.filter(isFileUrlImportMetaFinding);
  const importAttributeFindings = textImportFindings.filter(isImportAttributeFinding);
  const selfImportFindings = options.files.length > 0
    ? []
    : await scanSelfImports(options.root, parsedCache);

  if (
    textReadFindings.length === 0 && fileUrlFindings.length === 0 &&
    importAttributeFindings.length === 0 && selfImportFindings.length === 0
  ) {
    console.log('release:preflight text-imports — PASS');
    console.log('release:preflight import-attributes — PASS (0 findings)');
    console.log('release:preflight file-url-import-meta — PASS (0 findings)');
    if (options.files.length === 0) {
      console.log('release:preflight self-imports — PASS (0 findings)');
    }
    return;
  }

  if (importAttributeFindings.length > 0) {
    console.error('release:preflight import-attributes — FAIL');
    for (const finding of importAttributeFindings) {
      console.error(`${relative(Deno.cwd(), finding.path)}:${finding.line}: ${finding.message}`);
    }
  }

  if (textReadFindings.length > 0) {
    console.error('release:preflight text-imports — FAIL');
    for (const finding of textReadFindings) {
      const declaration = finding.declarationLine
        ? ` (URL declaration line ${finding.declarationLine})`
        : '';
      console.error(
        `${relative(Deno.cwd(), finding.path)}:${finding.line}: ${finding.message}${declaration}`,
      );
    }
  }
  if (fileUrlFindings.length > 0) {
    console.error('release:preflight file-url-import-meta — FAIL');
    for (const finding of fileUrlFindings) {
      console.error(`${relative(Deno.cwd(), finding.path)}:${finding.line}: ${finding.message}`);
    }
  }
  if (selfImportFindings.length > 0) {
    console.error('release:preflight self-imports — FAIL');
    for (const finding of selfImportFindings) {
      console.error(`${relative(Deno.cwd(), finding.path)}:${finding.line}: ${finding.message}`);
    }
  }
  Deno.exit(1);
}

if (import.meta.main) {
  await main();
}
