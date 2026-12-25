import { basename, join } from '@std/path';

/** Byte limits defined in Doctrine Chapter 13 (`docs/architecture/doctrine/13-testing-ci-and-hygiene.md`). */
export const MAX_GENERAL_RUN_FILE_BYTES: number = 500 * 1024; // 500 KiB
export const MAX_MEDIA_RUN_FILE_BYTES: number = 100 * 1024; // 100 KiB
export const MAX_LOG_RUN_FILE_BYTES: number = 200 * 1024; // 200 KiB

const MEDIA_EXT_RE = /\.(?:png|webp|jpe?g|gif|mp4|mov|webm)$/i;
const LOG_EXT_RE = /(?:\.jsonl|\.json\.gz|\.jsonl\.txt|\.ndjson|\.gz|\.zip|\.tar)$/i;
const BINARY_EXT_RE = /\.(?:exe|dll|so|dylib|wasm|o|a|bin)$/i;
const TEST_NAME_RE = /(?:^test|[._]test)\.[cm]?[jt]sx?$/;
const LOOSE_LLM_ROOT_MD_RE = /^\.llm\/[^/]+\.md$/i;

export interface RunArtifactFinding {
  rule:
    | 'F-24:binary-artifact'
    | 'F-24:size-limit'
    | 'F-24:run-test-file'
    | 'F-24:loose-llm-root-md'
    | 'F-24:base-resolution';
  path?: string;
  status?: string;
  bytes?: number;
  capBytes?: number;
  message: string;
}

export interface RunArtifactReport {
  gate: 'F-24:run-artifacts';
  ok: boolean;
  mode: 'diff' | 'all';
  baseRef?: string;
  headRef?: string;
  notice?: string;
  checkedFiles: number;
  findings: RunArtifactFinding[];
}

export interface CheckRunArtifactsOptions {
  root?: string;
  base?: string;
  head?: string;
  all?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
}

/** Detect ELF, Mach-O, WebAssembly, PE executable, or binary-extension artifacts. */
export function isCompiledBinary(path: string, header: Uint8Array): boolean {
  if (BINARY_EXT_RE.test(path)) return true;
  if (header.length >= 4) {
    const b0 = header[0];
    const b1 = header[1];
    const b2 = header[2];
    const b3 = header[3];
    // ELF: 0x7f 'E' 'L' 'F'
    if (b0 === 0x7f && b1 === 0x45 && b2 === 0x4c && b3 === 0x46) return true;
    // WebAssembly: '\0' 'a' 's' 'm'
    if (b0 === 0x00 && b1 === 0x61 && b2 === 0x73 && b3 === 0x6d) return true;
    // Mach-O 32/64/fat (LE and BE)
    const magic = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    if (
      magic === 0xfeedface || magic === 0xcefaedfe ||
      magic === 0xfeedfacf || magic === 0xcffaedfe ||
      magic === 0xcafebabe || magic === 0xbebafeca
    ) {
      return true;
    }
  }
  // PE/COFF ('M' 'Z'): require binary indicators (NUL byte or valid PE\0\0 header) so plain text
  // beginning with "MZ" never false-positives.
  if (header.length >= 64 && header[0] === 0x4d && header[1] === 0x5a) {
    const peOffset = header[60] | (header[61] << 8) | (header[62] << 16) | (header[63] << 24);
    if (
      peOffset > 0 && peOffset + 3 < header.length &&
      header[peOffset] === 0x50 && header[peOffset + 1] === 0x45 &&
      header[peOffset + 2] === 0x00 && header[peOffset + 3] === 0x00
    ) {
      return true;
    }
    const probeLen = Math.min(header.length, 512);
    for (let i = 2; i < probeLen; i++) {
      if (header[i] === 0x00) return true;
    }
  }
  return false;
}

/** Return the RFC size cap and category label for a `.llm/runs/**` path. */
export function capForRunPath(path: string): { capBytes: number; category: string } {
  if (MEDIA_EXT_RE.test(path)) {
    return { capBytes: MAX_MEDIA_RUN_FILE_BYTES, category: 'media (>100 KiB)' };
  }
  if (LOG_EXT_RE.test(path)) {
    return { capBytes: MAX_LOG_RUN_FILE_BYTES, category: 'log/archive (>200 KiB)' };
  }
  return { capBytes: MAX_GENERAL_RUN_FILE_BYTES, category: 'run artifact (>500 KiB)' };
}

async function runGit(
  root: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  const out = await new Deno.Command('git', {
    cwd: root,
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

async function readHeadBytes(
  root: string,
  path: string,
  headRef?: string,
  maxBytes = 4096,
): Promise<{ size: number; header: Uint8Array }> {
  if (headRef && headRef !== 'WORKTREE') {
    const sizeOut = await runGit(root, ['cat-file', '-s', `${headRef}:${path}`]);
    if (sizeOut.code !== 0) {
      throw new Error(`Unable to inspect ${headRef}:${path}: ${sizeOut.stderr.trim()}`);
    }
    const size = Number(sizeOut.stdout.trim());
    const blob = await new Deno.Command('git', {
      cwd: root,
      args: ['cat-file', '-p', `${headRef}:${path}`],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    if (blob.code !== 0) {
      throw new Error(`Unable to read ${headRef}:${path}`);
    }
    return { size, header: blob.stdout.slice(0, maxBytes) };
  }
  const full = join(root, path);
  const stat = await Deno.stat(full);
  const file = await Deno.open(full, { read: true });
  try {
    const buf = new Uint8Array(Math.min(stat.size, maxBytes));
    let offset = 0;
    while (offset < buf.length) {
      const read = await file.read(buf.subarray(offset));
      if (read === null) break;
      offset += read;
    }
    return { size: stat.size, header: buf.subarray(0, offset) };
  } finally {
    file.close();
  }
}

async function gitObjectSize(root: string, ref: string, path: string): Promise<number | undefined> {
  const out = await runGit(root, ['cat-file', '-s', `${ref}:${path}`]);
  if (out.code !== 0) return undefined;
  const parsed = Number(out.stdout.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
}

async function commitExists(root: string, ref: string): Promise<boolean> {
  const out = await runGit(root, ['cat-file', '-e', `${ref}^{commit}`]);
  return out.code === 0;
}

async function resolveBaseRef(
  root: string,
  explicitBase: string | undefined,
  headRef: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ baseRef?: string; notice?: string; error?: string }> {
  const candidate = explicitBase?.trim() || env.GITHUB_BASE_SHA?.trim();
  const eventName = env.GITHUB_EVENT_NAME?.trim();

  if (candidate) {
    if (await commitExists(root, candidate)) {
      return { baseRef: candidate };
    }
    const fetched = await runGit(root, ['fetch', '--no-tags', '--depth=1', 'origin', candidate]);
    if (fetched.code === 0 && await commitExists(root, candidate)) {
      return { baseRef: candidate };
    }
    return {
      error: `Unable to resolve base commit '${candidate}' for F-24 diff check (${
        fetched.stderr.trim() || 'commit absent'
      })`,
    };
  }

  if (eventName === 'pull_request') {
    return {
      error:
        'GITHUB_EVENT_NAME=pull_request requires --base or GITHUB_BASE_SHA so shallow checkouts never silently skip F-24',
    };
  }

  const parent = `${headRef}~1`;
  if (await commitExists(root, parent)) {
    return { baseRef: parent };
  }

  // Attempt shallow-clone depth=2 fetch on push/tag if origin exists.
  const sha = env.GITHUB_SHA?.trim() || headRef;
  const fetched = await runGit(root, ['fetch', '--no-tags', '--depth=2', 'origin', sha]);
  if (fetched.code === 0 && await commitExists(root, parent)) {
    return { baseRef: parent };
  }

  // Only allow single-commit root repo to skip diff mode; shallow clones fail closed.
  const isShallow = (await runGit(root, ['rev-parse', '--is-shallow-repository'])).stdout.trim();
  if (isShallow === 'true') {
    return {
      error:
        'Repository is a shallow clone and parent commit could not be fetched; pass --base or GITHUB_BASE_SHA',
    };
  }
  const countOut = await runGit(root, ['rev-list', '--count', headRef]);
  if (countOut.code === 0 && Number(countOut.stdout.trim()) === 1) {
    return { notice: 'Single-commit root repository; no parent diff to inspect.' };
  }
  return {
    error: `Unable to resolve parent of '${headRef}' for F-24 diff check`,
  };
}

function evaluateEntry(
  path: string,
  status: 'A' | 'M' | 'T',
  size: number,
  header: Uint8Array,
  previousSize: number | undefined,
  findings: RunArtifactFinding[],
): void {
  if (LOOSE_LLM_ROOT_MD_RE.test(path) && path !== '.llm/README.md') {
    if (status === 'A' || status === 'T') {
      findings.push({
        rule: 'F-24:loose-llm-root-md',
        path,
        status,
        bytes: size,
        message:
          `New loose Markdown note at .llm/ root (${path}); store run notes inside .llm/runs/<run-id>/ instead`,
      });
    }
    return;
  }

  if (!path.startsWith('.llm/runs/')) return;

  if (isCompiledBinary(path, header)) {
    findings.push({
      rule: 'F-24:binary-artifact',
      path,
      status,
      bytes: size,
      message: `Compiled binary committed under .llm/runs/ (${path}, ${size} bytes)`,
    });
  }

  // Added, renamed-into-test (`--no-renames` emits `A`), or typechanged files may not introduce
  // test modules under `.llm/runs/`; plain edits (`M`) to pre-existing run tests remain allowed.
  if ((status === 'A' || status === 'T') && TEST_NAME_RE.test(basename(path))) {
    findings.push({
      rule: 'F-24:run-test-file',
      path,
      status,
      bytes: size,
      message:
        `Executable test module committed under .llm/runs/ (${path}); tests belong in packages/, plugins/, apps/, or tools/`,
    });
  }

  const { capBytes, category } = capForRunPath(path);
  if (size > capBytes) {
    if (status === 'A' || status === 'T') {
      findings.push({
        rule: 'F-24:size-limit',
        path,
        status,
        bytes: size,
        capBytes,
        message:
          `Added ${category} exceeds cap (${size} bytes > ${capBytes} bytes): ${path}. Keep large media/logs in untracked .llm/tmp/ or PR attachments.`,
      });
    } else if (previousSize === undefined || size > previousSize) {
      findings.push({
        rule: 'F-24:size-limit',
        path,
        status,
        bytes: size,
        capBytes,
        message: `Modified ${category} grew while above cap (${
          previousSize ?? 'unknown'
        } -> ${size} bytes, cap ${capBytes}): ${path}`,
      });
    }
  }
}

/** Run F-24 run-artifact hygiene checks in diff mode (default) or full-tree `--all` mode. */
export async function checkRunArtifacts(
  options: CheckRunArtifactsOptions = {},
): Promise<RunArtifactReport> {
  const root = options.root ?? Deno.cwd();
  const headRef = options.head ?? 'HEAD';
  const env = options.env ?? {
    GITHUB_BASE_SHA: Deno.env.get('GITHUB_BASE_SHA'),
    GITHUB_EVENT_NAME: Deno.env.get('GITHUB_EVENT_NAME'),
    GITHUB_SHA: Deno.env.get('GITHUB_SHA'),
  };
  const findings: RunArtifactFinding[] = [];

  if (options.all) {
    const ls = await runGit(root, ['ls-files', '-z', '--', '.llm/runs', '.llm']);
    if (ls.code !== 0) {
      return {
        gate: 'F-24:run-artifacts',
        ok: false,
        mode: 'all',
        checkedFiles: 0,
        findings: [{
          rule: 'F-24:base-resolution',
          message: `git ls-files failed: ${ls.stderr.trim()}`,
        }],
      };
    }
    const paths = ls.stdout.split('\0').filter((p) =>
      p.length > 0 && (p.startsWith('.llm/runs/') || LOOSE_LLM_ROOT_MD_RE.test(p))
    );
    for (const path of paths) {
      const { size, header } = await readHeadBytes(root, path, 'WORKTREE');
      evaluateEntry(path, 'A', size, header, undefined, findings);
    }
    return {
      gate: 'F-24:run-artifacts',
      ok: findings.length === 0,
      mode: 'all',
      checkedFiles: paths.length,
      findings,
    };
  }

  const baseResolution = await resolveBaseRef(root, options.base, headRef, env);
  if (baseResolution.error) {
    return {
      gate: 'F-24:run-artifacts',
      ok: false,
      mode: 'diff',
      headRef,
      checkedFiles: 0,
      findings: [{ rule: 'F-24:base-resolution', message: baseResolution.error }],
    };
  }
  if (!baseResolution.baseRef) {
    return {
      gate: 'F-24:run-artifacts',
      ok: true,
      mode: 'diff',
      headRef,
      notice: baseResolution.notice,
      checkedFiles: 0,
      findings: [],
    };
  }

  const diff = await runGit(root, [
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    `${baseResolution.baseRef}..${headRef}`,
    '--',
    '.llm/runs',
    '.llm',
  ]);
  if (diff.code !== 0) {
    return {
      gate: 'F-24:run-artifacts',
      ok: false,
      mode: 'diff',
      baseRef: baseResolution.baseRef,
      headRef,
      checkedFiles: 0,
      findings: [{
        rule: 'F-24:base-resolution',
        message: `git diff failed: ${diff.stderr.trim()}`,
      }],
    };
  }

  const tokens = diff.stdout.split('\0').filter((t) => t.length > 0);
  let checkedFiles = 0;
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const rawStatus = tokens[i];
    const path = tokens[i + 1];
    if (rawStatus !== 'A' && rawStatus !== 'M' && rawStatus !== 'T') continue;
    if (!path.startsWith('.llm/runs/') && !LOOSE_LLM_ROOT_MD_RE.test(path)) continue;
    checkedFiles++;
    const { size, header } = await readHeadBytes(root, path, headRef);
    const previousSize = rawStatus === 'M'
      ? await gitObjectSize(root, baseResolution.baseRef, path)
      : undefined;
    evaluateEntry(path, rawStatus, size, header, previousSize, findings);
  }

  return {
    gate: 'F-24:run-artifacts',
    ok: findings.length === 0,
    mode: 'diff',
    baseRef: baseResolution.baseRef,
    headRef,
    checkedFiles,
    findings,
  };
}

function parseCliArgs(args: string[]): CheckRunArtifactsOptions & { pretty: boolean } {
  const options: CheckRunArtifactsOptions & { pretty: boolean } = { pretty: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    else if (arg === '--pretty') options.pretty = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--root') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --root');
      options.root = raw;
    } else if (arg === '--base') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --base');
      options.base = raw;
    } else if (arg === '--head') {
      const raw = args[++i];
      if (!raw) throw new Error('Missing value for --head');
      options.head = raw;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

if (import.meta.main) {
  const { pretty, ...options } = parseCliArgs(Deno.args);
  const report = await checkRunArtifacts(options);
  if (pretty) {
    const status = report.ok ? 'PASS' : 'FAIL';
    const range = report.baseRef ? `, range=${report.baseRef}..${report.headRef ?? 'HEAD'}` : '';
    console.log(
      `F-24 run-artifact hygiene: ${status} (mode=${report.mode}${range}, checked=${report.checkedFiles}, findings=${report.findings.length}${
        report.notice ? `, notice="${report.notice}"` : ''
      })`,
    );
    for (const f of report.findings) {
      console.error(`  [ERROR] ${f.rule}${f.path ? ` (${f.path})` : ''}: ${f.message}`);
    }
  } else {
    console.log(JSON.stringify(report));
  }
  if (!report.ok) Deno.exit(1);
}
