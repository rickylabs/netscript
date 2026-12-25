import { join, relative } from '@std/path';

export type RetentionTier =
  | 'tier1-rfc'
  | 'tier2-program'
  | 'tier2-default-keep'
  | 'tier3-routine';

export interface RunDirRecord {
  name: string;
  tier: RetentionTier;
  files: number;
  bytes: number;
  rfcCitations: string[];
  supersededRelease: boolean;
  pruneCandidate: boolean;
  activeInboundRefs: string[];
  crossCandidateRefs: string[];
}

export interface PruneRunsReport {
  mode: 'dry-run' | 'apply';
  keepReleases: number;
  totals: {
    dirs: number;
    files: number;
    bytes: number;
    pruneCandidateDirs: number;
    pruneCandidateBytes: number;
    blockedCandidateDirs: number;
    looseRootNotes: number;
    looseRootNoteBytes: number;
  };
  tiers: Record<RetentionTier, { dirs: number; files: number; bytes: number }>;
  directories: RunDirRecord[];
  looseRootNotes: Array<{ path: string; bytes: number }>;
  danglingRefs: Array<{ runDir: string; sources: string[] }>;
  deletedDirs: string[];
}

export interface PruneRunsOptions {
  root?: string;
  keepReleases?: number;
  apply?: boolean;
  confirmList?: readonly string[];
}

const TIER1_NAME_RE = /^(?:rfc-|arch-)|-rfc(?:-|$)/i;
const TIER2_NAME_RE = /^(?:release-|plan-|epic-|wave-|feat-|design-|roadmap-)/i;
const TIER3_NAME_RE = /^(?:orch-divybot-|fix-|chore-|docs-|ci-|test-|refactor-|perf-)/i;
const RELEASE_VERSION_RE = /^release-(\d+)\.(\d+)\.(\d+)/;
const RUN_REF_RE = /\.llm\/runs\/([A-Za-z0-9._-]+)/g;

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.deno',
  '.generated',
  '_fresh',
  '.output',
  'vendor',
]);
const TEXT_EXTENSIONS = /\.(?:md|mdc|ts|tsx|js|mjs|cjs|json|jsonc|yml|yaml|txt|tsv|sh|ps1|toml)$/i;

function normalizeRunRef(raw: string): string {
  // Strip trailing sentence punctuation (e.g. "in .llm/runs/fix-x.") while preserving internal dots
  // such as `release-0.0.7--orchestration`.
  return raw.replace(/[.,;:!?]+$/, '');
}

function compareReleaseTuple(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  return b[0] - a[0] || b[1] - a[1] || b[2] - a[2];
}

async function measureDir(dir: string): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  async function visit(current: string): Promise<void> {
    for await (const entry of Deno.readDir(current)) {
      const full = join(current, entry.name);
      if (entry.isDirectory) {
        await visit(full);
      } else if (entry.isFile) {
        const stat = await Deno.stat(full);
        files++;
        bytes += stat.size;
      }
    }
  }
  await visit(dir);
  return { files, bytes };
}

async function listRepoTextFiles(root: string): Promise<string[]> {
  // Prefer `git ls-files -z` so every tracked file (AGENTS.md, harness.config.json, .mdc rules,
  // loose .llm/*.md, rfcs/, .llm/runs/**, etc.) is covered without scanning untracked scratch.
  try {
    const out = await new Deno.Command('git', {
      cwd: root,
      args: ['ls-files', '-z'],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    if (out.code === 0) {
      return new TextDecoder().decode(out.stdout)
        .split('\0')
        .filter((p) => p.length > 0 && !p.startsWith('.llm/tmp/') && TEXT_EXTENSIONS.test(p))
        .sort();
    }
  } catch {
    // Fall back to filesystem walk when running on non-git synthetic fixture directories.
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
      else if (entry.isFile && TEXT_EXTENSIONS.test(entry.name)) out.push(rel);
    }
  }
  await visit(root);
  return out.sort();
}

function runDirOwnerOf(relPath: string): string | undefined {
  if (!relPath.startsWith('.llm/runs/')) return undefined;
  const rest = relPath.slice('.llm/runs/'.length);
  const slash = rest.indexOf('/');
  return slash < 0 ? rest : rest.slice(0, slash);
}

/**
 * Classify `.llm/runs/*` directories via citation-first 3-tier retention rules and scan active
 * inbound references across the entire repository. Dry-run by default; `--apply` requires an
 * explicit owner-confirmed directory list (`AGENTS.md` Operating Rule 7) and fails closed on Tier 1
 * or any directory referenced by any retained file or retained run directory.
 */
export async function pruneRuns(options: PruneRunsOptions = {}): Promise<PruneRunsReport> {
  const root = options.root ?? Deno.cwd();
  const keepReleases = options.keepReleases ?? 2;
  if (!Number.isInteger(keepReleases) || keepReleases < 0) {
    throw new Error(`Invalid keepReleases value: ${keepReleases} (expected non-negative integer)`);
  }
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

  // Identify superseded release versions beyond the newest `keepReleases` distinct releases.
  const releaseVersions = new Map<string, readonly [number, number, number]>();
  for (const name of existingRunDirs) {
    const m = name.match(RELEASE_VERSION_RE);
    if (m) {
      const key = `${m[1]}.${m[2]}.${m[3]}`;
      releaseVersions.set(key, [Number(m[1]), Number(m[2]), Number(m[3])]);
    }
  }
  const keptReleaseKeys = new Set(
    [...releaseVersions.entries()]
      .sort((a, b) => compareReleaseTuple(a[1], b[1]))
      .slice(0, keepReleases)
      .map(([k]) => k),
  );

  // Single pass over every tracked/repo text file to gather RFC citations and all inbound refs.
  const repoFiles = await listRepoTextFiles(root);
  const rfcCitations = new Map<string, Set<string>>();
  const allInboundByDir = new Map<string, Set<string>>();

  for (const rel of repoFiles) {
    let text: string;
    try {
      text = await Deno.readTextFile(join(root, rel));
    } catch {
      continue;
    }
    if (!text.includes('.llm/runs/')) continue;
    const ownerDir = runDirOwnerOf(rel);
    const isRfc = rel.startsWith('rfcs/');
    for (const match of text.matchAll(RUN_REF_RE)) {
      const targetDir = normalizeRunRef(match[1]);
      if (!targetDir) continue;
      if (isRfc) {
        const set = rfcCitations.get(targetDir) ?? new Set<string>();
        set.add(rel);
        rfcCitations.set(targetDir, set);
      }
      // Do not treat a run directory citing itself as an external reference.
      if (ownerDir === targetDir) continue;
      const refs = allInboundByDir.get(targetDir) ?? new Set<string>();
      refs.add(rel);
      allInboundByDir.set(targetDir, refs);
    }
  }

  const records: RunDirRecord[] = [];
  for (const name of existingRunDirs) {
    const { files, bytes } = await measureDir(join(runsRoot, name));
    const citedBy = [...(rfcCitations.get(name) ?? [])].sort();
    const relMatch = name.match(RELEASE_VERSION_RE);
    const releaseKey = relMatch ? `${relMatch[1]}.${relMatch[2]}.${relMatch[3]}` : undefined;
    const supersededRelease = releaseKey !== undefined && !keptReleaseKeys.has(releaseKey);

    let tier: RetentionTier;
    if (citedBy.length > 0 || TIER1_NAME_RE.test(name)) {
      tier = 'tier1-rfc';
    } else if (TIER2_NAME_RE.test(name)) {
      tier = 'tier2-program';
    } else if (TIER3_NAME_RE.test(name)) {
      tier = 'tier3-routine';
    } else {
      tier = 'tier2-default-keep';
    }

    const pruneCandidate = tier === 'tier3-routine' ||
      (tier === 'tier2-program' && supersededRelease);

    records.push({
      name,
      tier,
      files,
      bytes,
      rfcCitations: citedBy,
      supersededRelease,
      pruneCandidate,
      activeInboundRefs: [],
      crossCandidateRefs: [],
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
      const sourceRunDir = runDirOwnerOf(source);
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
    for (const target of confirmSet) {
      if (target.includes('/') || target.includes('..')) {
        errors.push(`Invalid run directory name: ${target}`);
        continue;
      }
      const rec = byName.get(target);
      if (!rec) {
        errors.push(`Confirmed directory does not exist under .llm/runs/: ${target}`);
        continue;
      }
      if (rec.tier === 'tier1-rfc') {
        errors.push(`Refusing to delete Tier 1 RFC directory: ${target}`);
        continue;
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

  const tiers: PruneRunsReport['tiers'] = {
    'tier1-rfc': { dirs: 0, files: 0, bytes: 0 },
    'tier2-program': { dirs: 0, files: 0, bytes: 0 },
    'tier2-default-keep': { dirs: 0, files: 0, bytes: 0 },
    'tier3-routine': { dirs: 0, files: 0, bytes: 0 },
  };
  for (const rec of records) {
    tiers[rec.tier].dirs++;
    tiers[rec.tier].files += rec.files;
    tiers[rec.tier].bytes += rec.bytes;
  }

  const candidates = records.filter((r) => r.pruneCandidate);
  return {
    mode: apply ? 'apply' : 'dry-run',
    keepReleases,
    totals: {
      dirs: records.length,
      files: records.reduce((s, r) => s + r.files, 0),
      bytes: records.reduce((s, r) => s + r.bytes, 0),
      pruneCandidateDirs: candidates.length,
      pruneCandidateBytes: candidates.reduce((s, r) => s + r.bytes, 0),
      blockedCandidateDirs: candidates.filter((r) => r.activeInboundRefs.length > 0).length,
      looseRootNotes: looseRootNotes.length,
      looseRootNoteBytes: looseRootNotes.reduce((s, n) => s + n.bytes, 0),
    },
    tiers,
    directories: records,
    looseRootNotes,
    danglingRefs,
    deletedDirs,
  };
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

async function parseCliArgs(args: string[]): Promise<PruneRunsOptions & { pretty: boolean }> {
  let root: string | undefined;
  let keepReleases: number | undefined;
  let apply = false;
  let pretty = false;
  const confirmList: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    else if (arg === '--pretty') pretty = true;
    else if (arg === '--apply') apply = true;
    else if (arg === '--root') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --root');
      root = raw;
    } else if (arg === '--keep-releases') {
      const raw = args[++i];
      const parsed = Number(raw);
      if (!raw?.trim() || !Number.isInteger(parsed) || parsed < 0) {
        throw new Error(
          `Invalid --keep-releases value '${raw ?? ''}' (expected non-negative integer)`,
        );
      }
      keepReleases = parsed;
    } else if (arg === '--confirm-list') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --confirm-list');
      confirmList.push(...raw.split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--confirm-file') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --confirm-file');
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
  return { root, keepReleases, apply, confirmList, pretty };
}

if (import.meta.main) {
  const { pretty, ...options } = await parseCliArgs(Deno.args);
  const report = await pruneRuns(options);
  if (pretty) {
    console.log(
      `maint:prune-runs (${report.mode}): ${report.totals.dirs} dirs (${report.totals.files} files, ${
        formatMiB(report.totals.bytes)
      })`,
    );
    for (const [tier, stats] of Object.entries(report.tiers)) {
      console.log(
        `  ${tier}: ${stats.dirs} dirs, ${stats.files} files, ${formatMiB(stats.bytes)}`,
      );
    }
    console.log(
      `  Prune candidates: ${report.totals.pruneCandidateDirs} dirs (${
        formatMiB(report.totals.pruneCandidateBytes)
      }), blocked by active inbound refs: ${report.totals.blockedCandidateDirs}`,
    );
    console.log(
      `  Loose .llm/*.md notes: ${report.totals.looseRootNotes} (${report.totals.looseRootNoteBytes} bytes)`,
    );
    console.log(`  Pre-existing dangling refs (warning only): ${report.danglingRefs.length}`);
    if (report.deletedDirs.length > 0) {
      console.log(`  Deleted (${report.deletedDirs.length}): ${report.deletedDirs.join(', ')}`);
    }
  } else {
    console.log(JSON.stringify(report));
  }
}
