import { join, relative } from '@std/path';

export const DEFAULT_MAX_AGE_DAYS = 30;
export const PIN_MARKER_FILE = 'PINNED.md';

export type RetentionStatus =
  | 'pinned'
  | 'rfc-cited'
  | 'expired'
  | 'active-window';

export interface RunDirRecord {
  name: string;
  status: RetentionStatus;
  pinned: boolean;
  dirty: boolean;
  lastModified: string;
  ageDays: number;
  files: number;
  bytes: number;
  rfcCitations: string[];
  pruneCandidate: boolean;
  activeInboundRefs: string[];
  crossCandidateRefs: string[];
  pinWarnings: string[];
}

export interface PruneRunsReport {
  mode: 'dry-run' | 'apply';
  maxAgeDays: number;
  evaluatedAt: string;
  totals: {
    dirs: number;
    files: number;
    bytes: number;
    pruneCandidateDirs: number;
    pruneCandidateBytes: number;
    blockedCandidateDirs: number;
    dirtyDirs: number;
    looseRootNotes: number;
    looseRootNoteBytes: number;
    unreadableFiles: number;
  };
  statuses: Record<RetentionStatus, { dirs: number; files: number; bytes: number }>;
  directories: RunDirRecord[];
  looseRootNotes: Array<{ path: string; bytes: number }>;
  danglingRefs: Array<{ runDir: string; sources: string[] }>;
  unreadableFiles: Array<{ path: string; error: string }>;
  deletedDirs: string[];
}

export interface PruneRunsOptions {
  root?: string;
  maxAgeDays?: number;
  now?: Date;
  apply?: boolean;
  confirmList?: readonly string[];
}

const DIRECT_RUN_REF_RE = /\.llm\/runs\/((?:[A-Za-z0-9._+*?-]|\{[A-Za-z0-9._,-]+\})+)/g;
const COMMIT_PERMALINK_PREFIX_RE =
  /(?:\/(?:blob|tree)\/[0-9a-f]{7,40}\/|git\s+show\s+[0-9a-f]{7,40}:)$/i;
const MD_INLINE_LINK_RE = /\]\(\s*(?:<([^>\n]+)>|([^\s)\n]+))/g;
const MD_REF_LINK_RE =
  /^\s*(?:>\s*)*(?:(?:[-*+]|\d+\.)\s+)*\[[^\]]+\]:\s*(?:<([^>\n]+)>|([^\s\n]+))/gm;
const HTML_ATTR_LINK_RE = /\b(?:href|src)\s*=\s*(?:"([^"\n]+)"|'([^'\n]+)')/gi;
const JS_REL_SPECIFIER_RE =
  /(?:(?:import|export)\s+(?:[^'"\n]*?\s+from\s+)?|(?:import|require)\s*\(\s*|new\s+URL\s*\(\s*)(?:"(\.\.?\/[^"\n]+)"|'(\.\.?\/[^'\n]+)')/g;

const MARKDOWN_EXTENSIONS = /\.(?:md|mdx|mdc)$/i;
const HTML_LINK_EXTENSIONS = /\.(?:html|htm|md|mdx|tsx|jsx|svg|xml)$/i;
const JS_TS_EXTENSIONS = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const VALID_RUN_DIR_RE = /^[A-Za-z0-9._-]+$/;
const IGNORED_RFC_FILES = new Set(['rfcs/README.md', 'rfcs/0000-template.md']);
const BINARY_SNIFF_BYTES = 8192;
const MAX_BRACE_EXPANSIONS = 64;

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.deno',
  '.generated',
  '_fresh',
  '.output',
  'vendor',
]);

function normalizeRunRef(raw: string): string {
  // Strip trailing sentence punctuation (e.g. "in .llm/runs/fix-x.") while preserving internal dots
  // such as `release-0.0.7--orchestration`.
  return raw.replace(/[.,;:!?]+$/, '');
}

/** Extract top-level run directory segment under `.llm/runs/`, even for unusual dir names. */
function rawRunDirOwnerOf(relPath: string): string | undefined {
  if (!relPath.startsWith('.llm/runs/')) return undefined;
  const rest = relPath.slice('.llm/runs/'.length);
  const slash = rest.indexOf('/');
  const dir = slash < 0 ? rest : rest.slice(0, slash);
  if (!dir || dir === '.' || dir === '..') return undefined;
  return dir;
}

function resolvePosixRelative(fromRel: string, rawHref: string): string | undefined {
  const stripped = rawHref.split(/[?#]/, 1)[0]?.trim() ?? '';
  if (!stripped || stripped.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(stripped)) {
    return undefined;
  }
  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    // Keep raw href when percent-encoding is malformed.
  }
  const baseParts = fromRel.split('/').slice(0, -1);
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (baseParts.length === 0) return undefined;
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return baseParts.join('/');
}

function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf('{');
  if (open < 0) return [pattern];
  const close = pattern.indexOf('}', open);
  if (close < 0) return [pattern];
  const prefix = pattern.slice(0, open);
  const body = pattern.slice(open + 1, close);
  const suffix = pattern.slice(close + 1);
  const parts = body.split(',').filter((p) => p.length > 0);
  if (parts.length === 0) return [pattern];

  const expanded: string[] = [];
  for (const part of parts) {
    for (const tail of expandBraces(prefix + part + suffix)) {
      expanded.push(tail);
      if (expanded.length >= MAX_BRACE_EXPANSIONS) return expanded;
    }
  }
  return expanded;
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+^$|()[\]\\{}]/g, '\\$&')
    .replaceAll('*', '.*')
    .replaceAll('?', '.');
  return new RegExp(`^${escaped}$`);
}

function expandRunTargets(
  rawToken: string,
  existingRunDirs: readonly string[],
  existingSet: ReadonlySet<string>,
): string[] {
  const normalized = normalizeRunRef(rawToken);
  if (!normalized) return [];

  const results = new Set<string>();
  for (const candidate of expandBraces(normalized)) {
    if (!candidate) continue;
    if (existingSet.has(candidate)) {
      results.add(candidate);
      continue;
    }
    // Strip Markdown emphasis markers (e.g. `_.llm/runs/a_` or `**.llm/runs/a**`) when the
    // unwrapped name matches an existing run directory.
    const unwrapped = candidate.replace(/[_*]+$/, '');
    if (unwrapped && unwrapped !== candidate && existingSet.has(unwrapped)) {
      results.add(unwrapped);
      continue;
    }
    if (candidate.includes('*') || candidate.includes('?')) {
      const re = globToRegExp(candidate);
      let matched = false;
      for (const dir of existingRunDirs) {
        if (re.test(dir)) {
          results.add(dir);
          matched = true;
        }
      }
      // Preserve unmatched literal-like non-glob refs only if no wildcard existed; globs that match
      // nothing do not invent bogus dangling directory names.
      if (matched) continue;
    } else if (VALID_RUN_DIR_RE.test(candidate)) {
      results.add(candidate);
    }
  }
  return [...results];
}

async function isGitRepoTopLevel(root: string): Promise<boolean> {
  try {
    const out = await new Deno.Command('git', {
      cwd: root,
      args: ['rev-parse', '--show-toplevel'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    if (out.code !== 0) return false;
    const top = new TextDecoder().decode(out.stdout).trim();
    if (!top) return false;
    const [realTop, realRoot] = await Promise.all([Deno.realPath(top), Deno.realPath(root)]);
    return realTop === realRoot;
  } catch {
    return false;
  }
}

async function measureDir(
  dir: string,
): Promise<{
  files: number;
  bytes: number;
  newestMtimeMs: number;
  hasPinMarker: boolean;
  pinWarnings: string[];
}> {
  let files = 0;
  let bytes = 0;
  let newestMtimeMs = 0;
  let hasPinMarker = false;
  const pinWarnings: string[] = [];

  async function visit(current: string, depth: number, relPrefix: string): Promise<void> {
    for await (const entry of Deno.readDir(current)) {
      const full = join(current, entry.name);
      const relSub = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const isPinName = entry.name.toLowerCase() === PIN_MARKER_FILE.toLowerCase();

      if (depth === 0 && entry.name === PIN_MARKER_FILE) {
        if (entry.isFile) {
          hasPinMarker = true;
        } else if (entry.isSymlink) {
          // Always protect a symlinked PINNED.md from silent deletion.
          hasPinMarker = true;
          try {
            const targetStat = await Deno.stat(full);
            if (!targetStat.isFile) {
              pinWarnings.push(`Symlinked ${PIN_MARKER_FILE} does not target a regular file`);
            }
          } catch {
            pinWarnings.push(`Broken symlink at ${PIN_MARKER_FILE}`);
          }
        } else if (entry.isDirectory) {
          pinWarnings.push(`${PIN_MARKER_FILE} is a directory, expected a file`);
        }
      } else if (isPinName) {
        pinWarnings.push(
          depth === 0
            ? `Case-mismatched pin marker '${entry.name}' (expected '${PIN_MARKER_FILE}')`
            : `Nested pin marker '${relSub}' (must be top-level '${PIN_MARKER_FILE}')`,
        );
      }

      if (entry.isDirectory) {
        await visit(full, depth + 1, relSub);
      } else if (entry.isFile || entry.isSymlink) {
        let stat: Deno.FileInfo;
        try {
          stat = await Deno.stat(full);
        } catch {
          stat = await Deno.lstat(full);
        }
        files++;
        bytes += stat.size;
        const mtimeMs = stat.mtime?.getTime() ?? 0;
        if (mtimeMs > newestMtimeMs) newestMtimeMs = mtimeMs;
      }
    }
  }
  await visit(dir, 0, '');
  pinWarnings.sort();
  return { files, bytes, newestMtimeMs, hasPinMarker, pinWarnings };
}

/** Collect run directories with uncommitted, staged, untracked, or ignored working-tree changes. */
async function collectDirtyRunDirs(root: string): Promise<Set<string>> {
  const out = await new Deno.Command('git', {
    cwd: root,
    args: [
      '-c',
      'core.quotePath=false',
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
      '--ignored',
      '--',
      '.llm/runs',
    ],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (out.code !== 0) {
    const err = new TextDecoder().decode(out.stderr).trim();
    throw new Error(`git status failed while inspecting .llm/runs: ${err || `exit ${out.code}`}`);
  }

  const dirty = new Set<string>();
  const tokens = new TextDecoder().decode(out.stdout).split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const path = token.slice(3);
    const dir = rawRunDirOwnerOf(path);
    if (dir) dirty.add(dir);
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      const orig = tokens[++i];
      if (orig) {
        const origDir = rawRunDirOwnerOf(orig);
        if (origDir) dirty.add(origDir);
      }
    }
  }
  return dirty;
}

/** Collect newest git commit timestamp for every `.llm/runs/<dir>` using NUL-delimited output. */
async function collectGitRunTimestamps(root: string): Promise<Map<string, number>> {
  const timestamps = new Map<string, number>();
  // Empty git repo with no HEAD commit yet has no commit timestamps; fall back to mtime.
  const headCheck = await new Deno.Command('git', {
    cwd: root,
    args: ['rev-parse', '--verify', '-q', 'HEAD'],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (headCheck.code !== 0) return timestamps;

  const out = await new Deno.Command('git', {
    cwd: root,
    args: [
      '-c',
      'core.quotePath=false',
      'log',
      '-z',
      '--name-only',
      '--format=COMMIT:%cI',
      '--',
      '.llm/runs',
    ],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (out.code !== 0) {
    const err = new TextDecoder().decode(out.stderr).trim();
    throw new Error(`git log failed while inspecting .llm/runs: ${err || `exit ${out.code}`}`);
  }

  let currentMs = 0;
  for (const rawToken of new TextDecoder().decode(out.stdout).split('\0')) {
    const token = rawToken.replace(/^\n+/, '');
    if (!token) continue;
    if (token.startsWith('COMMIT:')) {
      const parsed = Date.parse(token.slice('COMMIT:'.length).trim());
      currentMs = Number.isFinite(parsed) ? parsed : 0;
      continue;
    }
    const dir = rawRunDirOwnerOf(token);
    if (!dir || currentMs === 0) continue;
    const prev = timestamps.get(dir) ?? 0;
    if (currentMs > prev) timestamps.set(dir, currentMs);
  }
  return timestamps;
}

async function listRepoFiles(root: string, isGitRoot: boolean): Promise<string[]> {
  if (isGitRoot) {
    // Include tracked AND untracked non-ignored files so new draft RFCs or docs cannot be missed.
    const out = await new Deno.Command('git', {
      cwd: root,
      args: [
        '-c',
        'core.quotePath=false',
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    if (out.code !== 0) {
      const err = new TextDecoder().decode(out.stderr).trim();
      throw new Error(`git ls-files failed: ${err || `exit ${out.code}`}`);
    }
    const unique = new Set<string>();
    for (const rel of new TextDecoder().decode(out.stdout).split('\0')) {
      if (!rel || rel === '.llm/tmp' || rel.startsWith('.llm/tmp/')) continue;
      unique.add(rel);
    }
    return [...unique].sort();
  }

  const out: string[] = [];
  async function visit(dir: string): Promise<void> {
    let entries: Deno.DirEntry[];
    try {
      entries = [];
      for await (const entry of Deno.readDir(dir)) entries.push(entry);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      throw error;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      const rel = relative(root, full).replaceAll('\\', '/');
      if (rel === '.llm/tmp' || rel.startsWith('.llm/tmp/')) continue;
      if (entry.isDirectory) await visit(full);
      else if (entry.isFile || entry.isSymlink) out.push(rel);
    }
  }
  await visit(root);
  return out.sort();
}

type ReadFileOutcome =
  | { kind: 'text'; text: string }
  | { kind: 'binary' }
  | { kind: 'missing' }
  | { kind: 'skip' }
  | { kind: 'error'; error: string };

async function readTextIfNonBinary(fullPath: string): Promise<ReadFileOutcome> {
  let lstat: Deno.FileInfo;
  try {
    lstat = await Deno.lstat(fullPath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return { kind: 'missing' };
    return { kind: 'error', error: error instanceof Error ? error.message : String(error) };
  }
  if (lstat.isDirectory) return { kind: 'skip' };
  if (lstat.isSymlink) {
    try {
      const targetStat = await Deno.stat(fullPath);
      if (targetStat.isDirectory) return { kind: 'skip' };
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return { kind: 'missing' };
      return { kind: 'error', error: error instanceof Error ? error.message : String(error) };
    }
  }

  let file: Deno.FsFile;
  try {
    file = await Deno.open(fullPath, { read: true });
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return { kind: 'missing' };
    if (error instanceof Deno.errors.IsADirectory) return { kind: 'skip' };
    return { kind: 'error', error: error instanceof Error ? error.message : String(error) };
  }

  try {
    const head = new Uint8Array(BINARY_SNIFF_BYTES);
    const n = await file.read(head);
    if (n === null || n === 0) return { kind: 'text', text: '' };
    const firstChunk = head.subarray(0, n);
    if (firstChunk.includes(0)) return { kind: 'binary' };

    const chunks: Uint8Array[] = [firstChunk.slice()];
    let total = n;
    while (true) {
      const buf = new Uint8Array(65536);
      const readCount = await file.read(buf);
      if (readCount === null) break;
      if (readCount > 0) {
        chunks.push(buf.subarray(0, readCount));
        total += readCount;
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return { kind: 'text', text: new TextDecoder().decode(merged) };
  } catch (error) {
    if (error instanceof Deno.errors.IsADirectory) return { kind: 'skip' };
    return { kind: 'error', error: error instanceof Error ? error.message : String(error) };
  } finally {
    file.close();
  }
}

/**
 * Classify `.llm/runs/*` directories under the unified retention policy:
 * retain unpinned runs for at most `maxAgeDays` (default 30) days unless explicitly pinned via
 * `.llm/runs/<run-id>/PINNED.md` or cited by an RFC under `rfcs/*.md`.
 *
 * Dry-run by default; `--apply` requires an explicit owner-confirmed directory list
 * (`--confirm-list` or `--confirm-file`) and fails closed on dirty working-tree runs, pinned
 * directories, near-miss pin markers, RFC-cited directories, unreadable repository files,
 * unsupported run directory names, or any directory referenced by any retained working-tree file.
 */
export async function pruneRuns(options: PruneRunsOptions = {}): Promise<PruneRunsReport> {
  const root = options.root ?? Deno.cwd();
  let rootStat: Deno.FileInfo;
  try {
    rootStat = await Deno.stat(root);
  } catch (error) {
    throw new Error(
      `Invalid --root directory '${root}': ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (!rootStat.isDirectory) {
    throw new Error(`Invalid --root path '${root}': not a directory`);
  }

  const maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  if (!Number.isInteger(maxAgeDays) || maxAgeDays < 0) {
    throw new Error(`Invalid maxAgeDays value: ${maxAgeDays} (expected non-negative integer)`);
  }
  const now = options.now ?? new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new Error('Invalid now timestamp');
  }
  const nowMs = now.getTime();
  const apply = options.apply ?? false;
  const confirmSet = new Set(
    (options.confirmList ?? []).map((item) => item.trim()).filter((item) => item.length > 0),
  );

  if (apply && confirmSet.size === 0) {
    throw new Error(
      'Refusing --apply without explicit owner confirmation (--confirm-list or --confirm-file) per AGENTS.md Operating Rule 7',
    );
  }

  const runsRoot = join(root, '.llm', 'runs');
  const existingRunDirs: string[] = [];
  try {
    for await (const entry of Deno.readDir(runsRoot)) {
      if (entry.isDirectory) existingRunDirs.push(entry.name);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  existingRunDirs.sort();
  const existingSet = new Set(existingRunDirs);

  // Validate explicit confirm names even in dry-run so typos never exit 0 silently.
  if (confirmSet.size > 0) {
    const unknownErrors: string[] = [];
    for (const target of [...confirmSet].sort()) {
      if (target.includes('/') || target.includes('..') || !VALID_RUN_DIR_RE.test(target)) {
        unknownErrors.push(
          `Invalid run directory name '${target}' (must match ${VALID_RUN_DIR_RE})`,
        );
      } else if (!existingSet.has(target)) {
        unknownErrors.push(`Confirmed directory does not exist under .llm/runs/: ${target}`);
      }
    }
    if (unknownErrors.length > 0) {
      throw new Error(
        `Invalid --confirm-list/--confirm-file entries:\n- ${unknownErrors.join('\n- ')}`,
      );
    }
  }

  const isGitRoot = await isGitRepoTopLevel(root);
  const [dirtyRunDirs, gitTimestamps, repoFiles] = await Promise.all([
    isGitRoot ? collectDirtyRunDirs(root) : Promise.resolve(new Set<string>()),
    isGitRoot ? collectGitRunTimestamps(root) : Promise.resolve(new Map<string, number>()),
    listRepoFiles(root, isGitRoot),
  ]);

  // Single pass over every non-binary repo file to gather RFC citations and working-tree inbound refs.
  const rfcCitations = new Map<string, Set<string>>();
  const allInboundByDir = new Map<string, Set<string>>();
  const unreadableFiles: Array<{ path: string; error: string }> = [];

  const recordRunRef = (
    targetDir: string,
    rel: string,
    ownerDir: string | undefined,
    isActiveRfc: boolean,
  ): void => {
    if (!targetDir) return;
    if (isActiveRfc) {
      const set = rfcCitations.get(targetDir) ?? new Set<string>();
      set.add(rel);
      rfcCitations.set(targetDir, set);
    }
    if (ownerDir === targetDir) return;
    const refs = allInboundByDir.get(targetDir) ?? new Set<string>();
    refs.add(rel);
    allInboundByDir.set(targetDir, refs);
  };

  for (const rel of repoFiles) {
    const outcome = await readTextIfNonBinary(join(root, rel));
    if (outcome.kind === 'error') {
      unreadableFiles.push({ path: rel, error: outcome.error });
      continue;
    }
    if (outcome.kind !== 'text') continue;

    const text = outcome.text;
    const isInsideLlm = rel.startsWith('.llm/');
    if (!isInsideLlm && !text.includes('runs')) continue;

    const ownerDir = rawRunDirOwnerOf(rel);
    const isActiveRfc = rel.startsWith('rfcs/') && !IGNORED_RFC_FILES.has(rel);

    if (text.includes('.llm/runs/')) {
      for (const match of text.matchAll(DIRECT_RUN_REF_RE)) {
        const idx = match.index ?? 0;
        const prefix = text.slice(Math.max(0, idx - 64), idx);
        // Immutable commit permalinks (GitHub blob/tree URLs or `git show <sha>:`) refer to
        // archived history rather than live working-tree paths.
        if (COMMIT_PERMALINK_PREFIX_RE.test(prefix)) continue;

        for (const targetDir of expandRunTargets(match[1], existingRunDirs, existingSet)) {
          recordRunRef(targetDir, rel, ownerDir, isActiveRfc);
        }
      }
    }

    const extractRelativeTargets = (href: string): void => {
      const resolved = resolvePosixRelative(rel, href);
      if (!resolved) return;
      const rawDir = rawRunDirOwnerOf(resolved);
      if (!rawDir) return;
      for (const targetDir of expandRunTargets(rawDir, existingRunDirs, existingSet)) {
        recordRunRef(targetDir, rel, ownerDir, isActiveRfc);
      }
    };

    if (MARKDOWN_EXTENSIONS.test(rel)) {
      for (const re of [MD_INLINE_LINK_RE, MD_REF_LINK_RE]) {
        for (const match of text.matchAll(re)) {
          const href = match[1] ?? match[2] ?? '';
          if (href) extractRelativeTargets(href);
        }
      }
    }
    if (HTML_LINK_EXTENSIONS.test(rel)) {
      for (const match of text.matchAll(HTML_ATTR_LINK_RE)) {
        const href = match[1] ?? match[2] ?? '';
        if (href) extractRelativeTargets(href);
      }
    }
    if (JS_TS_EXTENSIONS.test(rel)) {
      for (const match of text.matchAll(JS_REL_SPECIFIER_RE)) {
        const href = match[1] ?? match[2] ?? '';
        if (href) extractRelativeTargets(href);
      }
    }
  }

  const records: RunDirRecord[] = [];
  for (const name of existingRunDirs) {
    const { files, bytes, newestMtimeMs, hasPinMarker, pinWarnings } = await measureDir(
      join(runsRoot, name),
    );
    const citedBy = [...(rfcCitations.get(name) ?? [])].sort();
    const dirty = dirtyRunDirs.has(name);
    const gitMs = gitTimestamps.get(name) ?? 0;
    // For dirty working-tree runs, never allow an older commit timestamp to hide newer local edits.
    const lastMs = dirty ? Math.max(gitMs, newestMtimeMs) : (gitMs > 0 ? gitMs : newestMtimeMs);
    const ageDays = lastMs > 0 ? Math.max(0, Math.floor((nowMs - lastMs) / 86_400_000)) : 0;

    let status: RetentionStatus;
    if (hasPinMarker) {
      status = 'pinned';
    } else if (citedBy.length > 0) {
      status = 'rfc-cited';
    } else if (ageDays > maxAgeDays) {
      status = 'expired';
    } else {
      status = 'active-window';
    }

    records.push({
      name,
      status,
      pinned: hasPinMarker,
      dirty,
      lastModified: lastMs > 0 ? new Date(lastMs).toISOString().slice(0, 10) : '',
      ageDays,
      files,
      bytes,
      rfcCitations: citedBy,
      pruneCandidate: status === 'expired' && !dirty && pinWarnings.length === 0,
      activeInboundRefs: [],
      crossCandidateRefs: [],
      pinWarnings,
    });
  }

  const candidateNames = new Set(records.filter((r) => r.pruneCandidate).map((r) => r.name));
  // When confirming a concrete delete set, any file/run NOT in `confirmSet` is retained and blocks
  // deleting a directory it cites. In dry-run without `--confirm-list`, separate references from
  // non-candidates (`activeInboundRefs`) and references from other candidates (`crossCandidateRefs`).
  for (const rec of records) {
    const refs = [...(allInboundByDir.get(rec.name) ?? [])].sort();
    const active: string[] = [];
    const cross: string[] = [];
    for (const source of refs) {
      const sourceRunDir = rawRunDirOwnerOf(source);
      if (confirmSet.size > 0) {
        if (!sourceRunDir || !confirmSet.has(sourceRunDir)) active.push(source);
      } else if (sourceRunDir && candidateNames.has(sourceRunDir)) {
        cross.push(source);
      } else {
        active.push(source);
      }
    }
    rec.activeInboundRefs = active;
    rec.crossCandidateRefs = cross;
  }

  const danglingRefs = [...allInboundByDir.entries()]
    .filter(([dirName]) => !existingSet.has(dirName))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([runDir, sources]) => ({ runDir, sources: [...sources].sort() }));

  // List loose `.llm/*.md` files other than `.llm/README.md`.
  const looseRootNotes: Array<{ path: string; bytes: number }> = [];
  try {
    for await (const entry of Deno.readDir(join(root, '.llm'))) {
      if (entry.isFile && entry.name.endsWith('.md') && entry.name !== 'README.md') {
        const stat = await Deno.stat(join(root, '.llm', entry.name));
        looseRootNotes.push({ path: `.llm/${entry.name}`, bytes: stat.size });
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  looseRootNotes.sort((a, b) => a.path.localeCompare(b.path));

  const deletedDirs: string[] = [];
  if (apply) {
    const byName = new Map(records.map((r) => [r.name, r]));
    const errors: string[] = [];
    if (unreadableFiles.length > 0) {
      errors.push(
        `Unreadable repository file(s) during inbound-reference scan (${unreadableFiles.length}): ${
          unreadableFiles.map((f) => `${f.path} (${f.error})`).join(', ')
        }`,
      );
    }
    for (const target of [...confirmSet].sort()) {
      const rec = byName.get(target);
      if (!rec) {
        errors.push(`Confirmed directory does not exist under .llm/runs/: ${target}`);
        continue;
      }
      if (rec.dirty) {
        errors.push(
          `Refusing to delete dirty directory with uncommitted, untracked, or ignored changes: ${target}`,
        );
      }
      if (rec.pinned) {
        errors.push(`Refusing to delete pinned directory (${PIN_MARKER_FILE} present): ${target}`);
      }
      if (rec.pinWarnings.length > 0) {
        errors.push(
          `Refusing to delete ${target}: near-miss pin marker (${rec.pinWarnings.join('; ')})`,
        );
      }
      if (rec.rfcCitations.length > 0) {
        errors.push(
          `Refusing to delete RFC-cited directory (${rec.rfcCitations.join(', ')}): ${target}`,
        );
      }
      if (rec.activeInboundRefs.length > 0) {
        errors.push(
          `Refusing to delete ${target}: active inbound references in retained files ${
            rec.activeInboundRefs.join(', ')
          }`,
        );
      }
    }
    if (errors.length > 0) {
      throw new Error(`maint:prune-runs --apply blocked:\n- ${errors.join('\n- ')}`);
    }
    for (const target of [...confirmSet].sort()) {
      await Deno.remove(join(runsRoot, target), { recursive: true });
      deletedDirs.push(target);
    }
  }

  const statuses: PruneRunsReport['statuses'] = {
    pinned: { dirs: 0, files: 0, bytes: 0 },
    'rfc-cited': { dirs: 0, files: 0, bytes: 0 },
    expired: { dirs: 0, files: 0, bytes: 0 },
    'active-window': { dirs: 0, files: 0, bytes: 0 },
  };
  for (const rec of records) {
    statuses[rec.status].dirs++;
    statuses[rec.status].files += rec.files;
    statuses[rec.status].bytes += rec.bytes;
  }

  const candidates = records.filter((r) => r.pruneCandidate);
  return {
    mode: apply ? 'apply' : 'dry-run',
    maxAgeDays,
    evaluatedAt: now.toISOString(),
    totals: {
      dirs: records.length,
      files: records.reduce((s, r) => s + r.files, 0),
      bytes: records.reduce((s, r) => s + r.bytes, 0),
      pruneCandidateDirs: candidates.length,
      pruneCandidateBytes: candidates.reduce((s, r) => s + r.bytes, 0),
      blockedCandidateDirs: candidates.filter((r) => r.activeInboundRefs.length > 0).length,
      dirtyDirs: records.filter((r) => r.dirty).length,
      looseRootNotes: looseRootNotes.length,
      looseRootNoteBytes: looseRootNotes.reduce((s, n) => s + n.bytes, 0),
      unreadableFiles: unreadableFiles.length,
    },
    statuses,
    directories: records,
    looseRootNotes,
    danglingRefs,
    unreadableFiles,
    deletedDirs,
  };
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function requireOptionValue(args: string[], nextIndex: number, flag: string): string {
  const value = args[nextIndex];
  if (!value || value.startsWith('-')) {
    throw new Error(`Missing value for ${flag}${value ? ` (got flag '${value}')` : ''}`);
  }
  return value;
}

export async function parseCliArgs(
  args: string[],
): Promise<PruneRunsOptions & { pretty: boolean }> {
  let root: string | undefined;
  let maxAgeDays: number | undefined;
  let now: Date | undefined;
  let apply = false;
  let pretty = false;
  const confirmList: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    else if (arg === '--pretty') pretty = true;
    else if (arg === '--apply') apply = true;
    else if (arg === '--root') {
      root = requireOptionValue(args, ++i, '--root');
    } else if (arg === '--max-age-days') {
      const raw = args[++i];
      if (!raw || !/^\d+$/.test(raw.trim())) {
        throw new Error(
          `Invalid --max-age-days value '${raw ?? ''}' (expected non-negative integer)`,
        );
      }
      maxAgeDays = Number(raw.trim());
    } else if (arg === '--now') {
      const raw = requireOptionValue(args, ++i, '--now');
      const parsed = new Date(raw);
      if (!Number.isFinite(parsed.getTime())) {
        throw new Error(`Invalid --now timestamp '${raw}'`);
      }
      now = parsed;
    } else if (arg === '--confirm-list') {
      const raw = requireOptionValue(args, ++i, '--confirm-list');
      confirmList.push(...raw.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--confirm-file') {
      const raw = requireOptionValue(args, ++i, '--confirm-file');
      const content = await Deno.readTextFile(raw);
      confirmList.push(
        ...content.split(/\r?\n/).map((line) => line.trim()).filter((line) =>
          line.length > 0 && !line.startsWith('#')
        ),
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { root, maxAgeDays, now, apply, confirmList, pretty };
}

if (import.meta.main) {
  const { pretty, ...options } = await parseCliArgs(Deno.args);
  const report = await pruneRuns(options);
  if (pretty) {
    console.log(
      `maint:prune-runs (${report.mode}, maxAgeDays=${report.maxAgeDays}): ${report.totals.dirs} dirs (${report.totals.files} files, ${
        formatMiB(report.totals.bytes)
      })`,
    );
    for (const [status, stats] of Object.entries(report.statuses)) {
      console.log(
        `  ${status}: ${stats.dirs} dirs, ${stats.files} files, ${formatMiB(stats.bytes)}`,
      );
    }
    console.log(
      `  Expired prune candidates (>${report.maxAgeDays}d): ${report.totals.pruneCandidateDirs} dirs (${
        formatMiB(report.totals.pruneCandidateBytes)
      }), blocked by active inbound refs: ${report.totals.blockedCandidateDirs}`,
    );
    if (report.totals.dirtyDirs > 0) {
      console.log(`  Dirty run dirs (uncommitted/untracked/ignored): ${report.totals.dirtyDirs}`);
    }
    if (report.totals.unreadableFiles > 0) {
      console.log(
        `  Unreadable repo files (blocks --apply): ${report.totals.unreadableFiles}`,
      );
    }
    for (const rec of report.directories) {
      if (rec.pinWarnings.length > 0) {
        console.log(`  [WARN] ${rec.name}: ${rec.pinWarnings.join('; ')}`);
      }
    }
    console.log(
      `  Loose .llm/*.md notes: ${report.totals.looseRootNotes} (${report.totals.looseRootNoteBytes} bytes)`,
    );
    console.log(`  Pre-existing dangling refs (warning only): ${report.danglingRefs.length}`);
    if (report.deletedDirs.length > 0) {
      console.log(`  Deleted (${report.deletedDirs.length}): ${report.deletedDirs.join(', ')}`);
    }
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}
