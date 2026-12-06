import { parse } from 'npm:@babel/parser@7.29.9';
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
  const dataRanges = sourceDataRanges(source, path);
  const importMetaPaths = collectImportMetaPathIdentifiers(source, dataRanges);
  return [
    ...findImportAttributes(source, path, dataRanges),
    ...findIdentifierReads(source, path, importMetaPaths, dataRanges),
    ...findInlineReads(source, path, dataRanges),
    ...findImportMetaFileUrlConversions(source, path, dataRanges),
  ];
}

interface SourceDataRange {
  start: number;
  end: number;
}

const sourceTokenSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  type: z.union([z.string(), z.object({ label: z.string() })]),
});

const sourceDataTokenKinds: ReadonlySet<string> = new Set([
  'string',
  'template',
  'regexp',
  'jsxText',
  'CommentLine',
  'CommentBlock',
]);

const templateLiteralTokenKinds: ReadonlySet<string> = new Set(['template']);

/** Let the upstream TypeScript tokenizer classify selected token ranges; fail closed on parse errors. */
function sourceTokenRanges(
  source: string,
  path: string,
  kinds: ReadonlySet<string>,
): SourceDataRange[] {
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
    return tokens.filter((token) => {
      const kind = typeof token.type === 'string' ? token.type : token.type.label;
      return kinds.has(kind);
    }).map(({ start, end }) => ({ start, end }));
  } catch {
    // Unclassified syntax retains every candidate match; parser failure cannot suppress a read.
    // Deno's separate source check owns syntax validity.
    return [];
  }
}

/** Let the upstream TypeScript tokenizer distinguish stored source from executable expressions. */
function sourceDataRanges(source: string, path: string): SourceDataRange[] {
  return sourceTokenRanges(source, path, sourceDataTokenKinds);
}

/** Return Babel `template` token ranges so stub template literals do not trip self-import checks. */
function templateLiteralRanges(source: string, path: string): SourceDataRange[] {
  return sourceTokenRanges(source, path, templateLiteralTokenKinds);
}

function isSourceDataAt(ranges: readonly SourceDataRange[], index: number): boolean {
  return ranges.some((range) => index >= range.start && index < range.end);
}

function findImportAttributes(
  source: string,
  path: string,
  dataRanges: readonly SourceDataRange[],
): ImportAttributeFinding[] {
  const findings: ImportAttributeFinding[] = [];
  // This conditional registry guard preserves the release lineage: #138/#142 exposed the alpha.6
  // half-publish, #143 recovered with generated string constants, and beta.10 reproduced a partial
  // publish tracked upstream as https://github.com/denoland/deno/issues/35546.
  for (const match of source.matchAll(/\bwith\s*\{\s*type\s*:/g)) {
    if (match.index === undefined || isSourceDataAt(dataRanges, match.index)) continue;
    findings.push({
      check: 'import-attributes',
      path,
      line: lineAt(source, match.index),
      message:
        'Import attributes are conditionally banned in publishable source; embed the asset as a generated TypeScript constant. Lift this ban only when https://github.com/denoland/deno/issues/35546 is fixed, merged, and released, and an authenticated canary publish of a text-import probe is green.',
    });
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
export async function scanSelfImports(root: string): Promise<SelfImportFinding[]> {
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
      findings.push(...scanSelfImportSource(source, path, member.name));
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
  const findings: SelfImportFinding[] = [];
  const templateRanges = templateLiteralRanges(source, path);
  const specifier = new RegExp(
    `(?:from\\s+)?['"](${escapeRegExp(memberName)}(?:/[a-z0-9/-]+)?)['"]`,
  );
  let statement = '';
  let statementLine = 1;
  let inDeclaration = false;
  let inBlockComment = false;
  const lines = source.split('\n');
  let lineOffset = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    const currentLineOffset = lineOffset;
    lineOffset += line.length + 1;
    const scannedLine = stripLineComments(line, inBlockComment);
    inBlockComment = scannedLine.inBlockComment;
    const trimmed = scannedLine.text.trimStart();
    if (!inDeclaration && isImportExportDeclarationStart(trimmed)) {
      if (
        scannedLine.firstCodeIndex !== -1 &&
        isSourceDataAt(templateRanges, currentLineOffset + scannedLine.firstCodeIndex)
      ) {
        continue;
      }
      statement = scannedLine.text;
      statementLine = index + 1;
      inDeclaration = !endsImportExportDeclaration(scannedLine.text);
      collectSelfImportStatement(statement, statementLine, path, memberName, specifier, findings);
      if (!inDeclaration) statement = '';
      continue;
    }
    if (inDeclaration) {
      statement += `\n${scannedLine.text}`;
      collectSelfImportStatement(statement, statementLine, path, memberName, specifier, findings);
      if (endsImportExportDeclaration(scannedLine.text)) {
        inDeclaration = false;
        statement = '';
      }
    }
  }
  return findings;
}

function collectSelfImportStatement(
  statement: string,
  line: number,
  path: string,
  memberName: string,
  specifier: RegExp,
  findings: SelfImportFinding[],
): void {
  if (findings.some((finding) => finding.path === path && finding.line === line)) return;
  const match = statement.match(specifier);
  const matchedSpecifier = match?.[1];
  if (!matchedSpecifier) return;
  findings.push({
    path,
    line,
    member: memberName,
    specifier: matchedSpecifier,
    message:
      `${memberName} source imports its own bare specifier '${matchedSpecifier}'; use a relative path so deno publish cannot resolve the package from JSR.`,
  });
}

function isImportExportDeclarationStart(trimmedLine: string): boolean {
  if (trimmedLine.startsWith('import ')) return true;
  if (!trimmedLine.startsWith('export ')) return false;
  return !/^export\s+(?:abstract\s+)?(?:interface|class|function|const|let|var|enum)\b/.test(
    trimmedLine,
  ) && !/^export\s+type\s+[A-Z_a-z]/.test(trimmedLine);
}

function endsImportExportDeclaration(line: string): boolean {
  return /;\s*$/.test(line) || /^import\s+['"][^'"]+['"]\s*$/.test(line.trim());
}

function stripLineComments(
  line: string,
  inBlockComment: boolean,
): { text: string; inBlockComment: boolean; firstCodeIndex: number } {
  let text = '';
  let index = 0;
  let firstCodeIndex = -1;
  const appendCode = (start: number, end: number): void => {
    const chunk = line.slice(start, end);
    if (firstCodeIndex === -1) {
      const nonWhitespace = /\S/.exec(chunk);
      if (nonWhitespace) {
        firstCodeIndex = start + nonWhitespace.index;
      }
    }
    text += chunk;
  };
  while (index < line.length) {
    if (inBlockComment) {
      const end = line.indexOf('*/', index);
      if (end === -1) return { text, inBlockComment: true, firstCodeIndex };
      index = end + 2;
      inBlockComment = false;
      continue;
    }
    const blockStart = line.indexOf('/*', index);
    const lineStart = line.indexOf('//', index);
    const nextComment = lineStart === -1
      ? blockStart
      : blockStart === -1
      ? lineStart
      : Math.min(blockStart, lineStart);
    if (nextComment === -1) {
      appendCode(index, line.length);
      break;
    }
    appendCode(index, nextComment);
    if (nextComment === lineStart) break;
    index = nextComment + 2;
    inBlockComment = true;
  }
  return { text, inBlockComment, firstCodeIndex };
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

async function scanFiles(files: string[]): Promise<PreflightFinding[]> {
  const findings: PreflightFinding[] = [];
  for (const file of files.sort()) {
    findings.push(...await scanFile(file));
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
  const textImportFindings = options.files.length > 0
    ? await scanFiles(options.files)
    : await scanPublishSurface(options.root);
  const textReadFindings = textImportFindings.filter(isTextImportFinding);
  const fileUrlFindings = textImportFindings.filter(isFileUrlImportMetaFinding);
  const importAttributeFindings = textImportFindings.filter(isImportAttributeFinding);
  const selfImportFindings = options.files.length > 0 ? [] : await scanSelfImports(options.root);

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
