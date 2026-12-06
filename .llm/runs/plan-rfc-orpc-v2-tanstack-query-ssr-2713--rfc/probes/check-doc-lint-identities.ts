/**
 * Executable enclosing-declaration & declaration-line per-entrypoint and combined `deno doc --lint`
 * diagnostic-identity gate.
 *
 * Unlike summary-count or single-line reports, this script parses raw `deno doc --lint` output into
 * multiset identities `(entrypoint, code, file, enclosing, declaration, message)` (stripping
 * volatile line numbers while capturing BOTH the enclosing TypeScript declaration scope chain AND
 * the affected source declaration line) and compares against a base-ref baseline so:
 *   - Moving a diagnostic (such as `missing-jsdoc`) between two symbols in the SAME file exits
 *     non-zero even when the per-file and combined totals are unchanged — INCLUDING moving between
 *     identically spelled members in different enclosing declarations (`A.dup` -> `B.dup` where both
 *     lines read `readonly dup: string;`).
 *   - Adding a second diagnostic with identical enclosing scope and declaration text exits non-zero
 *     (multiset counting).
 *   - Pure line-number shifts above or inside an unchanged pre-existing declaration pass cleanly.
 *
 * Usage:
 *   # 1. Capture baseline on base commit:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --root packages/fresh --snapshot .llm/tmp/fresh-doc-baseline.json
 *
 *   # 2. Verify zero newly introduced diagnostic identities (+ 0 total on new subpaths):
 *   deno run --allow-read --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --root packages/fresh --baseline .llm/tmp/fresh-doc-baseline.json \
 *     --standalone-zero ./src/application/query-ssr/mod.ts
 *
 *   # 3. Run built-in declaration-swap, same-text member-swap, multiset & line-shift self-test:
 *   deno run --allow-read --allow-write --allow-run \
 *     .llm/runs/plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc/probes/check-doc-lint-identities.ts \
 *     --self-test
 */

interface DiagnosticIdentity {
  readonly entrypoint: string;
  readonly code: string;
  readonly message: string;
  readonly file: string;
  readonly enclosing: string;
  readonly declaration: string;
}

interface Snapshot {
  readonly root: string;
  readonly entrypoints: readonly string[];
  readonly combined: readonly DiagnosticIdentity[];
  readonly perEntrypoint: Readonly<Record<string, readonly DiagnosticIdentity[]>>;
}

// deno-lint-ignore no-control-regex
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;
const ERROR_LINE = /^error\[([^\]]+)\]:\s*(.+)$/;
const LOCATION_LINE = /^\s*-->\s+(.+?):(\d+):(\d+)/;
const SOURCE_LINE = /^\s*\d+\s*\|\s*(.+)$/;

function identityKey(d: DiagnosticIdentity): string {
  return `${d.entrypoint}\0${d.code}\0${d.file}\0${d.enclosing}\0${d.declaration}\0${d.message}`;
}

function unmatchedTypeAngles(header: string): number {
  let depth = 0;
  for (let i = 0; i < header.length; i += 1) {
    const ch = header[i];
    if (ch === '=' && header[i + 1] === '>') {
      i += 1;
      continue;
    }
    if (ch === '<') depth += 1;
    else if (ch === '>' && depth > 0) depth -= 1;
  }
  return depth;
}

const IDENT_PATTERN = '[\\p{ID_Start}_$][\\p{ID_Continue}$\\u200C\\u200D]*';
const QUALIFIED_IDENT_PATTERN = `${IDENT_PATTERN}(?:\\.${IDENT_PATTERN})*`;
const KW_BOUNDARY = '(?<![\\p{ID_Continue}$])';
const ID_END_BOUNDARY = '(?![\\p{ID_Continue}$])';

const NS_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}(?:namespace|module)\\s+(${QUALIFIED_IDENT_PATTERN})\\s*$`,
  'u',
);
const IFACE_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}interface\\s+(${IDENT_PATTERN})${ID_END_BOUNDARY}`,
  'u',
);
const CLASS_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}class\\s+(${IDENT_PATTERN})${ID_END_BOUNDARY}`,
  'u',
);
const ENUM_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}enum\\s+(${IDENT_PATTERN})${ID_END_BOUNDARY}`,
  'u',
);
const TYPE_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}type\\s+(${IDENT_PATTERN})${ID_END_BOUNDARY}[^=]*=[^=]*$`,
  'u',
);
const FN_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}function\\s*\\*?\\s*(${IDENT_PATTERN})\\s*(?:<|\\()`,
  'u',
);
const VAR_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}(?:const|let|var)\\s+(${IDENT_PATTERN})${ID_END_BOUNDARY}[^=]*=[^=]*$`,
  'u',
);
const PROP_SCOPE_RE = new RegExp(
  `^(?:(?:readonly|public|private|protected|static|override|abstract|declare|async|get|set)\\s+)*(${IDENT_PATTERN})\\s*\\??\\s*:\\s*$`,
  'u',
);
const METHOD_SCOPE_RE = new RegExp(
  `^(?:(?:public|private|protected|static|override|abstract|async|get|set)\\s+)*\\*?\\s*(${IDENT_PATTERN})\\s*(?:<[^>]*>)?\\s*\\([^)]*\\)(?:\\s*:\\s*[^{]+)?$`,
  'u',
);
const DEFAULT_CLASS_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}default\\s+(?:abstract\\s+)?class\\s*$`,
  'u',
);
const DEFAULT_FN_SCOPE_RE = new RegExp(
  `${KW_BOUNDARY}default\\s+(?:async\\s+)?function\\s*\\*?\\s*(?:<|\\()`,
  'u',
);
const WORD_CHAR_RE = /[\p{ID_Continue}$]/u;

function decodeTsIdentifierEscapes(text: string): string {
  return text.replace(
    /\\u(?:\{([0-9A-Fa-f]+)\}|([0-9A-Fa-f]{4}))/g,
    (full, braced: string | undefined, fourHex: string | undefined) => {
      const cp = Number.parseInt(braced ?? fourHex!, 16);
      if (!Number.isFinite(cp) || cp > 0x10ffff) return full;
      try {
        return String.fromCodePoint(cp);
      } catch {
        return full;
      }
    },
  );
}

function extractScopeLabel(rawHeader: string, hasNamedParent: boolean): string | null {
  const header = decodeTsIdentifierEscapes(rawHeader).replace(/\s+/g, ' ').trim();
  if (!header) return null;

  const nsMatch = header.match(NS_SCOPE_RE);
  if (nsMatch) return `namespace ${nsMatch[1]}`;

  const ifaceMatch = header.match(IFACE_SCOPE_RE);
  if (ifaceMatch) return `interface ${ifaceMatch[1]}`;

  const classMatch = header.match(CLASS_SCOPE_RE);
  if (classMatch) return `class ${classMatch[1]}`;
  if (DEFAULT_CLASS_SCOPE_RE.test(header)) return 'class default';

  const enumMatch = header.match(ENUM_SCOPE_RE);
  if (enumMatch) return `enum ${enumMatch[1]}`;

  const typeMatch = header.match(TYPE_SCOPE_RE);
  if (typeMatch) return `type ${typeMatch[1]}`;

  const fnMatch = header.match(FN_SCOPE_RE);
  if (fnMatch) return `function ${fnMatch[1]}`;
  if (DEFAULT_FN_SCOPE_RE.test(header)) return 'function default';

  const varMatch = header.match(VAR_SCOPE_RE);
  if (varMatch) return `const ${varMatch[1]}`;

  if (hasNamedParent) {
    const propMatch = header.match(PROP_SCOPE_RE);
    if (propMatch) return `member ${propMatch[1]}`;

    const methodMatch = header.match(METHOD_SCOPE_RE);
    if (methodMatch && !/^(?:if|for|while|switch|catch|with)$/.test(methodMatch[1])) {
      return `method ${methodMatch[1]}`;
    }
  }

  return null;
}

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
]);

function resolveEnclosingScopeFromSource(
  source: string,
  targetLine: number,
  targetCol: number,
): string {
  const stack: Array<{ readonly label: string | null; readonly preserveHeader?: string }> = [];
  const templateBraceDepths: number[] = [];
  let headerBuf = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let line = 1;
  let col = 1;
  let lastSigChar = '';
  let lastWord = '';
  let curWord = '';
  let inTemplate = false;

  const advance = (ch: string): void => {
    if (ch === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  };

  let i = 0;
  while (i < source.length) {
    if (line > targetLine || (line === targetLine && col >= targetCol)) break;
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (inTemplate) {
      if (ch === '\\' && i + 1 < source.length) {
        advance(ch);
        advance(next);
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        lastSigChar = '`';
        lastWord = '';
        advance(ch);
        i += 1;
        continue;
      }
      if (ch === '$' && next === '{') {
        inTemplate = false;
        templateBraceDepths.push(0);
        advance(ch);
        advance(next);
        i += 2;
        continue;
      }
      advance(ch);
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        advance(source[i]);
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      advance(ch);
      advance(next);
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        advance(source[i]);
        i += 1;
      }
      if (i + 1 < source.length) {
        advance(source[i]);
        advance(source[i + 1]);
        i += 2;
      }
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      headerBuf += ' ';
      lastSigChar = quote;
      lastWord = '';
      curWord = '';
      advance(ch);
      i += 1;
      while (i < source.length) {
        const c = source[i];
        if (c === '\\' && i + 1 < source.length) {
          advance(c);
          advance(source[i + 1]);
          i += 2;
          continue;
        }
        advance(c);
        i += 1;
        if (c === quote) break;
      }
      continue;
    }

    // Template literal start
    if (ch === '`') {
      inTemplate = true;
      headerBuf += ' ';
      curWord = '';
      advance(ch);
      i += 1;
      continue;
    }

    // Regex literal
    if (
      ch === '/' &&
      (lastSigChar === '' ||
        '([,{;:!=?&|~^+-*%<>'.includes(lastSigChar) ||
        REGEX_PREV_KEYWORDS.has(lastWord))
    ) {
      let inCharClass = false;
      advance(ch);
      i += 1;
      while (i < source.length && source[i] !== '\n') {
        const c = source[i];
        if (c === '\\' && i + 1 < source.length) {
          advance(c);
          advance(source[i + 1]);
          i += 2;
          continue;
        }
        if (c === '[') inCharClass = true;
        else if (c === ']') inCharClass = false;
        advance(c);
        i += 1;
        if (c === '/' && !inCharClass) break;
      }
      while (i < source.length && /[a-z]/i.test(source[i])) {
        advance(source[i]);
        i += 1;
      }
      lastSigChar = '/';
      lastWord = '';
      curWord = '';
      continue;
    }

    // Inside template `${ ... }` expression
    if (templateBraceDepths.length > 0) {
      if (ch === '{') {
        templateBraceDepths[templateBraceDepths.length - 1] += 1;
      } else if (ch === '}') {
        if (templateBraceDepths[templateBraceDepths.length - 1] === 0) {
          templateBraceDepths.pop();
          inTemplate = true;
        } else {
          templateBraceDepths[templateBraceDepths.length - 1] -= 1;
        }
      }
      advance(ch);
      i += 1;
      continue;
    }

    // TypeScript Unicode identifier escape sequence (`\uXXXX` or `\u{X...}`):
    // consume as one decoded code point BEFORE `{`/`}` brace tracking so braces inside `\u{c9}`
    // never push/pop the scope stack!
    if (ch === '\\' && next === 'u') {
      const escMatch = source.slice(i).match(/^\\u(?:\{([0-9A-Fa-f]+)\}|([0-9A-Fa-f]{4}))/);
      if (escMatch) {
        const rawEsc = escMatch[0];
        const decoded = decodeTsIdentifierEscapes(rawEsc);
        headerBuf += decoded;
        curWord += decoded;
        for (let k = 0; k < rawEsc.length; k += 1) {
          advance(rawEsc[k]);
        }
        i += rawEsc.length;
        continue;
      }
    }

    // Support astral Unicode identifiers (UTF-16 surrogate pairs) cleanly
    const codePoint = source.codePointAt(i)!;
    const tokenChar = codePoint > 0xffff ? String.fromCodePoint(codePoint) : ch;

    if (WORD_CHAR_RE.test(tokenChar)) {
      curWord += tokenChar;
    } else {
      if (curWord.length > 0) {
        lastWord = curWord;
        curWord = '';
      }
      if (!/\s/.test(tokenChar)) {
        lastSigChar = tokenChar;
        lastWord = '';
      }
    }

    if (tokenChar === '(') {
      parenDepth += 1;
      headerBuf += tokenChar;
    } else if (tokenChar === ')') {
      if (parenDepth > 0) parenDepth -= 1;
      headerBuf += tokenChar;
    } else if (tokenChar === '[') {
      bracketDepth += 1;
      headerBuf += tokenChar;
    } else if (tokenChar === ']') {
      if (bracketDepth > 0) bracketDepth -= 1;
      headerBuf += tokenChar;
    } else if (tokenChar === '{') {
      const inlineHeaderBlock = parenDepth > 0 ||
        bracketDepth > 0 ||
        unmatchedTypeAngles(headerBuf) > 0;
      if (inlineHeaderBlock) {
        stack.push({ label: null, preserveHeader: headerBuf });
      } else {
        const hasNamedParent = stack.some((s) => s.label !== null);
        const label = extractScopeLabel(headerBuf, hasNamedParent);
        stack.push({ label });
      }
      headerBuf = '';
    } else if (tokenChar === '}') {
      const popped = stack.pop();
      if (popped?.preserveHeader !== undefined) {
        headerBuf = `${popped.preserveHeader}{}`;
      } else {
        headerBuf = '';
      }
    } else if (tokenChar === ';' && parenDepth === 0 && bracketDepth === 0) {
      headerBuf = '';
    } else {
      headerBuf += tokenChar;
    }

    for (let k = 0; k < tokenChar.length; k += 1) {
      advance(tokenChar[k]);
    }
    i += tokenChar.length;
  }

  const labels = stack
    .map((s) => s.label)
    .filter((label): label is string => label !== null);
  return labels.length > 0 ? labels.join(' > ') : '<module>';
}

async function resolveEnclosingScope(
  rawFilePath: string,
  targetLine: number,
  targetCol: number,
  fileCache: Map<string, string | null>,
): Promise<string> {
  const cleanPath = rawFilePath.startsWith('file://') ? new URL(rawFilePath).pathname : rawFilePath;
  let content = fileCache.get(cleanPath);
  if (content === undefined) {
    try {
      content = await Deno.readTextFile(cleanPath);
    } catch {
      content = null;
    }
    fileCache.set(cleanPath, content);
  }
  if (content === null) return '<unknown>';
  return resolveEnclosingScopeFromSource(content, targetLine, targetCol);
}

async function findRepoRoot(absStart: string): Promise<string> {
  let cur = absStart.replaceAll('\\', '/').replace(/\/$/, '');
  while (cur.length > 1) {
    try {
      await Deno.stat(`${cur}/.git`);
      return cur;
    } catch {
      const slash = cur.lastIndexOf('/');
      if (slash <= 0) break;
      cur = cur.slice(0, slash);
    }
  }
  return absStart.replaceAll('\\', '/').replace(/\/$/, '');
}

function normalizeRelativeFile(rawPath: string, absRoot: string, absRepoRoot: string): string {
  const normalized = rawPath.replaceAll('\\', '/');
  const pkgPrefix = absRoot.replaceAll('\\', '/').replace(/\/$/, '') + '/';
  if (normalized.startsWith(pkgPrefix)) return normalized.slice(pkgPrefix.length);
  const repoPrefix = absRepoRoot.replaceAll('\\', '/').replace(/\/$/, '') + '/';
  if (normalized.startsWith(repoPrefix)) return normalized.slice(repoPrefix.length);
  return normalized;
}

async function parseIdentities(
  rawOutput: string,
  entrypoint: string,
  absRoot: string,
  absRepoRoot: string,
  fileCache: Map<string, string | null>,
): Promise<DiagnosticIdentity[]> {
  const lines = rawOutput.replace(ANSI_PATTERN, '').split(/\r?\n/);
  const out: DiagnosticIdentity[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(ERROR_LINE);
    if (!match) continue;
    const code = match[1].trim();
    const message = match[2].trim();
    let file = 'unknown';
    let enclosing = '<unknown>';
    let declaration = '<unknown-declaration>';
    let locIdx = -1;
    for (let scan = i + 1; scan < Math.min(i + 6, lines.length); scan += 1) {
      const loc = lines[scan].match(LOCATION_LINE);
      if (loc) {
        const rawPath = loc[1].trim();
        const lineNum = Number.parseInt(loc[2], 10);
        const colNum = Number.parseInt(loc[3], 10);
        file = normalizeRelativeFile(rawPath, absRoot, absRepoRoot);
        enclosing = await resolveEnclosingScope(rawPath, lineNum, colNum, fileCache);
        locIdx = scan;
        break;
      }
    }
    if (locIdx !== -1) {
      for (let scan = locIdx + 1; scan < Math.min(locIdx + 5, lines.length); scan += 1) {
        const src = lines[scan].match(SOURCE_LINE);
        if (src) {
          declaration = src[1].trim().replace(/\s+/g, ' ');
          break;
        }
      }
    }
    out.push({ entrypoint, code, message, file, enclosing, declaration });
  }
  return out.sort((a, b) => identityKey(a).localeCompare(identityKey(b)));
}

function findRegressions(
  baseline: readonly DiagnosticIdentity[],
  current: readonly DiagnosticIdentity[],
): DiagnosticIdentity[] {
  const baseCounts = new Map<string, number>();
  for (const d of baseline) {
    const k = identityKey(d);
    baseCounts.set(k, (baseCounts.get(k) ?? 0) + 1);
  }
  const regressions: DiagnosticIdentity[] = [];
  for (const d of current) {
    const k = identityKey(d);
    const remaining = baseCounts.get(k) ?? 0;
    if (remaining > 0) {
      baseCounts.set(k, remaining - 1);
    } else {
      regressions.push(d);
    }
  }
  return regressions;
}

async function runRawDocLint(
  cwd: string,
  entrypoints: readonly string[],
): Promise<{ readonly code: number; readonly output: string }> {
  const res = await new Deno.Command(Deno.execPath(), {
    args: ['doc', '--lint', ...entrypoints],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const output = new TextDecoder().decode(res.stdout) + new TextDecoder().decode(res.stderr);
  return { code: res.code, output };
}

async function discoverEntrypoints(root: string): Promise<string[]> {
  const manifest = JSON.parse(await Deno.readTextFile(`${root}/deno.json`)) as {
    exports?: string | Record<string, string | { default?: string; types?: string }>;
  };
  const eps = new Set<string>();
  if (typeof manifest.exports === 'string') {
    eps.add(manifest.exports);
  } else if (manifest.exports && typeof manifest.exports === 'object') {
    for (const val of Object.values(manifest.exports)) {
      if (typeof val === 'string') eps.add(val);
      else if (val && typeof val === 'object') {
        if (val.default) eps.add(val.default);
        if (val.types) eps.add(val.types);
      }
    }
  }
  return [...eps].sort();
}

async function parseRunIdentities(
  run: { readonly code: number; readonly output: string },
  entrypoint: string,
  absRoot: string,
  absRepoRoot: string,
  fileCache: Map<string, string | null>,
): Promise<DiagnosticIdentity[]> {
  const ids = await parseIdentities(run.output, entrypoint, absRoot, absRepoRoot, fileCache);
  if (run.code !== 0 && ids.length === 0) {
    const firstLine = run.output
      .replace(ANSI_PATTERN, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? `exit ${run.code}`;
    return [{
      entrypoint,
      code: 'doc-lint-exec-error',
      message: firstLine,
      file: entrypoint,
      enclosing: '<exec-error>',
      declaration: '<exec-error>',
    }];
  }
  return ids;
}

async function collectSnapshot(root: string): Promise<Snapshot> {
  const absRoot = await Deno.realPath(root);
  const absRepoRoot = await findRepoRoot(absRoot);
  const entrypoints = await discoverEntrypoints(absRoot);
  const fileCache = new Map<string, string | null>();

  const combinedRun = await runRawDocLint(absRoot, entrypoints);
  const combined = await parseRunIdentities(
    combinedRun,
    '__combined__',
    absRoot,
    absRepoRoot,
    fileCache,
  );

  const perEntrypoint: Record<string, readonly DiagnosticIdentity[]> = {};
  for (const ep of entrypoints) {
    const run = await runRawDocLint(absRoot, [ep]);
    perEntrypoint[ep] = await parseRunIdentities(run, ep, absRoot, absRepoRoot, fileCache);
  }
  return { root, entrypoints, combined, perEntrypoint };
}

function evaluateBaselineDiff(baseline: Snapshot, current: Snapshot): {
  readonly combinedRegressions: readonly DiagnosticIdentity[];
  readonly entrypointRegressions: Readonly<Record<string, readonly DiagnosticIdentity[]>>;
  readonly total: number;
} {
  const combinedRegressions = findRegressions(baseline.combined, current.combined);
  const entrypointRegressions: Record<string, readonly DiagnosticIdentity[]> = {};
  let total = combinedRegressions.length;
  for (const ep of current.entrypoints) {
    const regs = findRegressions(baseline.perEntrypoint[ep] ?? [], current.perEntrypoint[ep] ?? []);
    if (regs.length > 0) {
      entrypointRegressions[ep] = regs;
      total += regs.length;
    }
  }
  return { combinedRegressions, entrypointRegressions, total };
}

async function runSelfTest(): Promise<void> {
  const tmpDir = await Deno.makeTempDir({ prefix: 'doc-lint-identities-selftest-' });
  try {
    await Deno.writeTextFile(
      `${tmpDir}/deno.json`,
      JSON.stringify(
        {
          name: '@test/doc-lint-selftest',
          version: '0.0.1',
          lock: false,
          exports: { '.': './mod.ts', './clean': './clean.ts' },
        },
        null,
        2,
      ),
    );
    await Deno.writeTextFile(
      `${tmpDir}/clean.ts`,
      `/** Documented clean helper. */\nexport function cleanHelper(): number { return 1; }\n`,
    );

    // Baseline: `alpha` missing JSDoc (count=1), `beta` documented
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `export function alpha(): void {}\n\n/** Documented beta. */\nexport function beta(): void {}\n`,
    );
    const baseline = await collectSnapshot(tmpDir);
    if (baseline.combined.length !== 1 || !baseline.combined[0].declaration.includes('alpha')) {
      throw new Error(`Expected baseline declaration on alpha, got: ${JSON.stringify(baseline)}`);
    }

    // Control 1: Line-number shift only (blank lines inserted above `alpha`) -> MUST PASS (0 regressions)
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `\n\n\n\n// comment shifting lines\nexport function alpha(): void {}\n\n/** Documented beta. */\nexport function beta(): void {}\n`,
    );
    const shifted = await collectSnapshot(tmpDir);
    const shiftedDiff = evaluateBaselineDiff(baseline, shifted);
    if (shiftedDiff.total !== 0) {
      throw new Error(`Line-shift control unexpectedly failed: ${JSON.stringify(shiftedDiff)}`);
    }

    // Control 2: Same-file declaration swap (`alpha` documented, `beta` now missing JSDoc; total count STILL 1!) -> MUST FAIL
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Documented alpha. */\nexport function alpha(): void {}\n\nexport function beta(): void {}\n`,
    );
    const swapped = await collectSnapshot(tmpDir);
    if (swapped.combined.length !== 1) {
      throw new Error(`Expected swapped total count to stay 1, got ${swapped.combined.length}`);
    }
    const swappedDiff = evaluateBaselineDiff(baseline, swapped);
    if (
      swappedDiff.combinedRegressions.length !== 1 ||
      !swappedDiff.combinedRegressions[0].declaration.includes('beta') ||
      (swappedDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1
    ) {
      throw new Error(
        `Same-file declaration swap control failed to detect regression on beta: ${
          JSON.stringify(swappedDiff)
        }`,
      );
    }

    // Control 3a: Identically spelled member moved across enclosing declarations (`A.dup` -> `B.dup`,
    //             total count STILL 1, line text IDENTICAL `readonly dup: string;`) -> MUST FAIL!
    //             AND line-shifting `A.dup` (above & inside `interface A`) -> MUST PASS!
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** First interface. */\nexport interface A {\n  readonly dup: string;\n}\n/** Second interface. */\nexport interface B {\n  /** Documented dup. */\n  readonly dup: string;\n}\n`,
    );
    const dupBase = await collectSnapshot(tmpDir);
    if (
      dupBase.combined.length !== 1 ||
      dupBase.combined[0].enclosing !== 'interface A' ||
      dupBase.combined[0].declaration !== 'readonly dup: string;'
    ) {
      throw new Error(
        `Expected 1 baseline dup diagnostic on interface A, got: ${JSON.stringify(dupBase)}`,
      );
    }

    // Line-shift inside and above `interface A` -> MUST PASS (0 regressions)
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `\n\n// line shift above\n/** First interface. */\nexport interface A {\n\n  // line shift inside\n  readonly dup: string;\n}\n/** Second interface. */\nexport interface B {\n  /** Documented dup. */\n  readonly dup: string;\n}\n`,
    );
    const dupShifted = await collectSnapshot(tmpDir);
    const dupShiftedDiff = evaluateBaselineDiff(dupBase, dupShifted);
    if (dupShiftedDiff.total !== 0) {
      throw new Error(
        `Enclosing member line-shift unexpectedly failed: ${JSON.stringify(dupShiftedDiff)}`,
      );
    }

    // Swap `missing-jsdoc` from `A.dup` to `B.dup` (both literally `readonly dup: string;`) -> MUST FAIL!
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** First interface. */\nexport interface A {\n  /** Documented dup. */\n  readonly dup: string;\n}\n/** Second interface. */\nexport interface B {\n  readonly dup: string;\n}\n`,
    );
    const dupSwapped = await collectSnapshot(tmpDir);
    if (dupSwapped.combined.length !== 1) {
      throw new Error(
        `Expected swapped member total count to stay 1, got ${dupSwapped.combined.length}`,
      );
    }
    const dupSwappedDiff = evaluateBaselineDiff(dupBase, dupSwapped);
    if (
      dupSwappedDiff.combinedRegressions.length !== 1 ||
      dupSwappedDiff.combinedRegressions[0].enclosing !== 'interface B' ||
      (dupSwappedDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1 ||
      dupSwappedDiff.entrypointRegressions['./mod.ts'][0].enclosing !== 'interface B'
    ) {
      throw new Error(
        `Identically spelled member swap (A.dup -> B.dup) failed to detect regression: ${
          JSON.stringify(dupSwappedDiff)
        }`,
      );
    }

    // Control 3b: Same-scope multiset duplicate (`interface C` adds a second identical undocumented overload)
    //             -> real `deno doc --lint` multiset MUST FAIL!
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Overloaded interface. */\nexport interface C {\n  ping(x: string): void;\n  /** Documented overload. */\n  ping(x: string): void;\n}\n`,
    );
    const multiBase = await collectSnapshot(tmpDir);
    if (
      multiBase.combined.length !== 1 ||
      multiBase.combined[0].enclosing !== 'interface C'
    ) {
      throw new Error(
        `Expected 1 baseline overload diagnostic on interface C, got: ${JSON.stringify(multiBase)}`,
      );
    }
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Overloaded interface. */\nexport interface C {\n  ping(x: string): void;\n  ping(x: string): void;\n}\n`,
    );
    const multiHead = await collectSnapshot(tmpDir);
    const multiDiff = evaluateBaselineDiff(multiBase, multiHead);
    if (
      multiDiff.combinedRegressions.length !== 1 ||
      (multiDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1
    ) {
      throw new Error(`Same-scope multiset duplicate control failed: ${JSON.stringify(multiDiff)}`);
    }

    // Control 3c: Unicode TypeScript identifiers (`Équipe.dup` -> `École.dup` AND trailing non-ASCII `Café.dup` -> `Thé.dup`)
    //             -> line shifts PASS (0 regressions), swaps MUST FAIL on BOTH combined and per-entrypoint!
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** First Unicode interface. */\nexport interface Équipe {\n  readonly dup: string;\n}\n/** Second Unicode interface. */\nexport interface École {\n  /** Documented dup. */\n  readonly dup: string;\n}\n/** Trailing non-ASCII 1. */\nexport interface Café {\n  readonly dup: string;\n}\n/** Trailing non-ASCII 2. */\nexport interface Thé {\n  /** Documented dup. */\n  readonly dup: string;\n}\n`,
    );
    const unicodeBase = await collectSnapshot(tmpDir);
    if (
      unicodeBase.combined.length !== 2 ||
      !unicodeBase.combined.some((d) => d.enclosing === 'interface Équipe') ||
      !unicodeBase.combined.some((d) => d.enclosing === 'interface Café')
    ) {
      throw new Error(
        `Expected Unicode baseline enclosing scopes on Équipe and Café, got: ${
          JSON.stringify(unicodeBase)
        }`,
      );
    }
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `\n\n/** First Unicode interface. */\nexport interface Équipe {\n  /** Documented dup. */\n  readonly dup: string;\n}\n/** Second Unicode interface. */\nexport interface École {\n  readonly dup: string;\n}\n/** Trailing non-ASCII 1. */\nexport interface Café {\n  /** Documented dup. */\n  readonly dup: string;\n}\n/** Trailing non-ASCII 2. */\nexport interface Thé {\n  readonly dup: string;\n}\n`,
    );
    const unicodeSwapped = await collectSnapshot(tmpDir);
    const unicodeDiff = evaluateBaselineDiff(unicodeBase, unicodeSwapped);
    if (
      unicodeDiff.combinedRegressions.length !== 2 ||
      (unicodeDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 2 ||
      !unicodeDiff.combinedRegressions.some((d) => d.enclosing === 'interface École') ||
      !unicodeDiff.combinedRegressions.some((d) => d.enclosing === 'interface Thé')
    ) {
      throw new Error(
        `Unicode member swap (Équipe->École, Café->Thé) failed to detect regressions: ${
          JSON.stringify(unicodeDiff)
        }`,
      );
    }

    // Control 3d: TypeScript Unicode escape sequences (`\u00c9quipe.dup -> \u00c9cole.dup` AND
    //             braced `\u{c9}quipe.dup -> \u{c9}cole.dup`) MUST resolve canonical enclosing names and exit 1!
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Escaped 4-hex 1. */\nexport interface \\u00c9quipe {\n  readonly dup: string;\n}\n/** Escaped 4-hex 2. */\nexport interface \\u00c9cole {\n  /** Documented dup. */\n  readonly dup: string;\n}\n`,
    );
    const esc4Base = await collectSnapshot(tmpDir);
    if (
      esc4Base.combined.length !== 1 ||
      esc4Base.combined[0].enclosing !== 'interface Équipe'
    ) {
      throw new Error(
        `Expected \\u00c9quipe baseline enclosing scope 'interface Équipe', got: ${
          JSON.stringify(esc4Base)
        }`,
      );
    }
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Escaped 4-hex 1. */\nexport interface \\u00c9quipe {\n  /** Documented dup. */\n  readonly dup: string;\n}\n/** Escaped 4-hex 2. */\nexport interface \\u00c9cole {\n  readonly dup: string;\n}\n`,
    );
    const esc4Swapped = await collectSnapshot(tmpDir);
    const esc4Diff = evaluateBaselineDiff(esc4Base, esc4Swapped);
    if (
      esc4Diff.combinedRegressions.length !== 1 ||
      (esc4Diff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1 ||
      esc4Diff.combinedRegressions[0].enclosing !== 'interface École'
    ) {
      throw new Error(
        `Unicode \\uXXXX member swap (\\u00c9quipe -> \\u00c9cole) failed: ${
          JSON.stringify(esc4Diff)
        }`,
      );
    }

    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Braced escape 1. */\nexport interface \\u{c9}quipe {\n  readonly dup: string;\n}\n/** Braced escape 2. */\nexport interface \\u{c9}cole {\n  /** Documented dup. */\n  readonly dup: string;\n}\n`,
    );
    const escBraceBase = await collectSnapshot(tmpDir);
    if (
      escBraceBase.combined.length !== 1 ||
      escBraceBase.combined[0].enclosing !== 'interface Équipe'
    ) {
      throw new Error(
        `Expected \\u{c9}quipe baseline enclosing scope 'interface Équipe', got: ${
          JSON.stringify(escBraceBase)
        }`,
      );
    }
    await Deno.writeTextFile(
      `${tmpDir}/mod.ts`,
      `/** Braced escape 1. */\nexport interface \\u{c9}quipe {\n  /** Documented dup. */\n  readonly dup: string;\n}\n/** Braced escape 2. */\nexport interface \\u{c9}cole {\n  readonly dup: string;\n}\n`,
    );
    const escBraceSwapped = await collectSnapshot(tmpDir);
    const escBraceDiff = evaluateBaselineDiff(escBraceBase, escBraceSwapped);
    if (
      escBraceDiff.combinedRegressions.length !== 1 ||
      (escBraceDiff.entrypointRegressions['./mod.ts']?.length ?? 0) !== 1 ||
      escBraceDiff.combinedRegressions[0].enclosing !== 'interface École'
    ) {
      throw new Error(
        `Unicode \\u{...} member swap (\\u{c9}quipe -> \\u{c9}cole) failed: ${
          JSON.stringify(escBraceDiff)
        }`,
      );
    }

    // Control 4: standalone-zero clean passes, dirty fails
    const cleanRun = await runRawDocLint(tmpDir, ['./clean.ts']);
    if (cleanRun.code !== 0) {
      throw new Error(`Clean standalone-zero control failed: ${cleanRun.output}`);
    }
    await Deno.writeTextFile(
      `${tmpDir}/clean.ts`,
      `export function undocumented(): number { return 1; }\n`,
    );
    const dirtyCleanRun = await runRawDocLint(tmpDir, ['./clean.ts']);
    if (dirtyCleanRun.code === 0) {
      throw new Error('Dirty standalone-zero control unexpectedly exited 0');
    }

    console.log(
      'PASS check-doc-lint-identities.ts --self-test (line-shift=PASS, same-file symbol swap=CAUGHT, same-text member swap A.dup->B.dup & Équipe->École/Café->Thé & \\uXXXX/\\u{X} escapes=CAUGHT, same-scope multiset duplicate=CAUGHT, standalone-zero=PASS/CAUGHT).',
    );
  } finally {
    await Deno.remove(tmpDir, { recursive: true }).catch(() => undefined);
  }
}

function parseArgs(args: readonly string[]): {
  root?: string;
  snapshotPath?: string;
  baselinePath?: string;
  standaloneZero: string[];
  selfTest: boolean;
} {
  let root: string | undefined;
  let snapshotPath: string | undefined;
  let baselinePath: string | undefined;
  const standaloneZero: string[] = [];
  let selfTest = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--root') root = args[++i];
    else if (arg === '--snapshot') snapshotPath = args[++i];
    else if (arg === '--baseline') baselinePath = args[++i];
    else if (arg === '--standalone-zero') standaloneZero.push(args[++i]);
    else if (arg === '--self-test') selfTest = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (selfTest) return { selfTest, standaloneZero };
  if (!root) throw new Error('--root <package-dir> is required (or pass --self-test)');
  if (!snapshotPath && !baselinePath && standaloneZero.length === 0) {
    throw new Error('Provide at least one of --snapshot, --baseline, or --standalone-zero');
  }
  return { root, snapshotPath, baselinePath, standaloneZero, selfTest };
}

const opts = parseArgs(Deno.args);
if (opts.selfTest) {
  await runSelfTest();
  Deno.exit(0);
}

const current = await collectSnapshot(opts.root!);

if (opts.snapshotPath) {
  await Deno.writeTextFile(opts.snapshotPath, JSON.stringify(current, null, 2) + '\n');
  console.log(
    `Wrote doc-lint identity snapshot for ${opts.root} (${current.entrypoints.length} entrypoints, ${current.combined.length} combined identities) -> ${opts.snapshotPath}`,
  );
  Deno.exit(0);
}

let failures = 0;

// 1. Standalone 0-diagnostic enforcement on newly added subpaths
for (const ep of opts.standaloneZero) {
  const absRoot = await Deno.realPath(opts.root!);
  const absRepoRoot = await findRepoRoot(absRoot);
  const run = await runRawDocLint(absRoot, [ep]);
  const ids = await parseRunIdentities(run, ep, absRoot, absRepoRoot, new Map());
  if (run.code !== 0 || ids.length > 0) {
    failures += 1;
    console.error(`FAIL standalone-zero ${ep}: exit=${run.code}, diagnostics=${ids.length}`);
    for (const d of ids) {
      console.error(`  [${d.code}] ${d.file} [${d.enclosing}] (${d.declaration}): ${d.message}`);
    }
  } else {
    console.log(`PASS standalone-zero ${ep}: 0 diagnostics`);
  }
}

// 2. Enclosing-declaration + declaration-line multiset per-entrypoint AND combined diff against baseline
if (opts.baselinePath) {
  const baseline = JSON.parse(await Deno.readTextFile(opts.baselinePath)) as Snapshot;
  const diff = evaluateBaselineDiff(baseline, current);
  if (diff.combinedRegressions.length > 0) {
    failures += diff.combinedRegressions.length;
    console.error(
      `FAIL combined (${opts.root}): ${diff.combinedRegressions.length} new diagnostic identity(s):`,
    );
    for (const d of diff.combinedRegressions) {
      console.error(`  [${d.code}] ${d.file} [${d.enclosing}] (${d.declaration}): ${d.message}`);
    }
  }
  for (const [ep, regs] of Object.entries(diff.entrypointRegressions)) {
    failures += regs.length;
    console.error(`FAIL entrypoint ${ep}: ${regs.length} new diagnostic identity(s):`);
    for (const d of regs) {
      console.error(`  [${d.code}] ${d.file} [${d.enclosing}] (${d.declaration}): ${d.message}`);
    }
  }
}

if (failures > 0) {
  console.error(`Doc-lint identity gate FAILED (${failures} regression(s)).`);
  Deno.exit(1);
}
console.log(
  `PASS doc-lint identity gate for ${opts.root} (${current.entrypoints.length} entrypoints, ${current.combined.length} combined identities, 0 new regressions).`,
);
