import { basename, dirname, join, relative, resolve } from '@std/path';
import { sha256Hex } from '../../domain/db/command-approval.ts';
import type {
  DbPullInstallResult,
  DbPullStageSnapshot,
} from '../../ports/db-control-plane-port.ts';

/** Strict single-segment identifier pattern for staged pull directories. */
export const STAGE_ID_PATTERN: RegExp = /^[a-zA-Z0-9_-]{8,64}$/;

/** Strict single-segment identifier pattern for Drizzle database spaces. */
export const SPACE_ID_PATTERN: RegExp = /^[a-z][a-z0-9_-]{0,63}$/;

/** Structured error thrown when confined pull staging detects path escape or hash mismatch. */
export class ConfinedPullError extends Error {
  /** Stable machine-readable error code. */
  readonly code: string;

  /** Create a confined staging error with a stable machine code. */
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ConfinedPullError';
    this.code = code;
  }
}

interface StageMetadata {
  readonly target: string;
  readonly physicalTarget: string;
  readonly engine: string;
  readonly space: string;
  readonly destinationDir: string;
}

const decoder = new TextDecoder();

/** Validate a single-segment stage identifier. */
export function assertValidStageId(stageId: string): string {
  if (!STAGE_ID_PATTERN.test(stageId)) {
    throw new ConfinedPullError(
      'invalid_stage_id',
      'stageId must be a single segment matching ^[a-zA-Z0-9_-]{8,64}$.',
    );
  }
  return stageId;
}

/** Validate a single-segment database space identifier. */
export function assertValidSpaceId(space: string): string {
  if (!SPACE_ID_PATTERN.test(space)) {
    throw new ConfinedPullError(
      'invalid_space_id',
      'space must be a single segment matching ^[a-z][a-z0-9_-]{0,63}$.',
    );
  }
  return space;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Validate a relative file path inside a staging or destination directory. */
export function assertSafeRelativeFilePath(relPath: string): void {
  if (
    relPath.length === 0 ||
    relPath.includes('\0') ||
    relPath.includes('\\') ||
    relPath.startsWith('/') ||
    /^[a-zA-Z]:/.test(relPath) ||
    hasControlChar(relPath)
  ) {
    throw new ConfinedPullError(
      'untrusted_path_override',
      `Refused unsafe staged file path "${relPath}".`,
    );
  }
  const segments = relPath.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new ConfinedPullError(
      'untrusted_path_override',
      `Refused path traversal segment in "${relPath}".`,
    );
  }
}

async function resolveRealWithin(rootReal: string, targetPath: string): Promise<string> {
  const normalizedRoot = rootReal.endsWith('/') ? rootReal : `${rootReal}/`;
  const candidate = resolve(rootReal, targetPath);
  let realCandidate: string;
  try {
    const stat = await Deno.lstat(candidate);
    if (stat.isSymlink) {
      throw new ConfinedPullError(
        'untrusted_path_override',
        `Symlink path "${targetPath}" is not permitted for staged database operations.`,
      );
    }
    realCandidate = await Deno.realPath(candidate);
  } catch (error) {
    if (error instanceof ConfinedPullError) throw error;
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    let cursor = dirname(candidate);
    const tail: string[] = [basename(candidate)];
    while (true) {
      try {
        const st = await Deno.lstat(cursor);
        if (st.isSymlink) {
          throw new ConfinedPullError(
            'untrusted_path_override',
            `Symlink ancestor in "${targetPath}" is not permitted.`,
          );
        }
        const realBase = await Deno.realPath(cursor);
        realCandidate = resolve(realBase, ...tail.reverse());
        break;
      } catch (inner) {
        if (inner instanceof ConfinedPullError) throw inner;
        if (!(inner instanceof Deno.errors.NotFound)) throw inner;
        const parent = dirname(cursor);
        if (parent === cursor) {
          throw new ConfinedPullError(
            'untrusted_path_override',
            `Cannot resolve ancestor directory for "${targetPath}".`,
          );
        }
        tail.push(basename(cursor));
        cursor = parent;
      }
    }
  }
  if (realCandidate !== rootReal && !realCandidate.startsWith(normalizedRoot)) {
    throw new ConfinedPullError(
      'untrusted_path_override',
      `Path "${targetPath}" escapes confined root.`,
    );
  }
  return realCandidate;
}

async function readDirectoryFilesIntoMemory(
  dirAbs: string,
  baseAbs: string = dirAbs,
  out: Map<string, Uint8Array> = new Map(),
): Promise<Map<string, Uint8Array>> {
  let stat: Deno.FileInfo;
  try {
    stat = await Deno.lstat(dirAbs);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return out;
    throw error;
  }
  if (stat.isSymlink) {
    throw new ConfinedPullError(
      'untrusted_path_override',
      `Refused symlink directory "${dirAbs}".`,
    );
  }
  if (!stat.isDirectory) return out;

  const entries: Deno.DirEntry[] = [];
  for await (const entry of Deno.readDir(dirAbs)) {
    entries.push(entry);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const full = join(dirAbs, entry.name);
    const info = await Deno.lstat(full);
    if (info.isSymlink) {
      throw new ConfinedPullError(
        'untrusted_path_override',
        `Refused symlink entry "${entry.name}" inside staged pull directory.`,
      );
    }
    const rel = relative(baseAbs, full).replaceAll('\\', '/');
    assertSafeRelativeFilePath(rel);
    if (info.isDirectory) {
      await readDirectoryFilesIntoMemory(full, baseAbs, out);
    } else if (info.isFile) {
      out.set(rel, await Deno.readFile(full));
    }
  }
  return out;
}

async function hashFileMap(files: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const keys = [...files.keys()].sort((a, b) => a.localeCompare(b));
  const lines: string[] = [`v1`, String(keys.length)];
  for (const key of keys) {
    const bytes = files.get(key) ?? new Uint8Array();
    const digest = await sha256Hex(bytes);
    lines.push(`${key.length}:${key}:${bytes.byteLength}:${digest}`);
  }
  return await sha256Hex(lines.join('\n'));
}

async function computeStagedDiffHash(
  destinationDirRel: string,
  destinationFiles: ReadonlyMap<string, Uint8Array>,
  stagedFiles: ReadonlyMap<string, Uint8Array>,
): Promise<string> {
  const baselineHash = await hashFileMap(destinationFiles);
  const stagedHash = await hashFileMap(stagedFiles);
  return await sha256Hex(
    `netscript-staged-pull-v1\n${destinationDirRel.length}:${destinationDirRel}\n${baselineHash}\n${stagedHash}`,
  );
}

function renderUnifiedDiff(
  destinationDirRel: string,
  destinationFiles: ReadonlyMap<string, Uint8Array>,
  stagedFiles: ReadonlyMap<string, Uint8Array>,
): string {
  const keys = [...stagedFiles.keys()].sort((a, b) => a.localeCompare(b));
  const blocks: string[] = [];
  for (const relPath of keys) {
    const beforeBytes = destinationFiles.get(relPath);
    const afterBytes = stagedFiles.get(relPath) ?? new Uint8Array();
    const beforeText = beforeBytes ? decoder.decode(beforeBytes) : '';
    const afterText = decoder.decode(afterBytes);
    const header = [
      `--- a/${destinationDirRel}/${relPath}`,
      `+++ b/${destinationDirRel}/${relPath}`,
    ];
    if (beforeText === afterText) {
      blocks.push([...header, ' (unchanged)'].join('\n'));
      continue;
    }
    const removedLines = beforeText.length > 0
      ? beforeText.replace(/\r\n/g, '\n').split('\n').map((line) => `-${line}`)
      : [];
    const addedLines = afterText.length > 0
      ? afterText.replace(/\r\n/g, '\n').split('\n').map((line) => `+${line}`)
      : [];
    blocks.push([...header, ...removedLines, ...addedLines].join('\n'));
  }
  return blocks.join('\n\n');
}

/** Manages confined scratch staging, diff hashing, and TOCTOU-free installation for `db_pull`. */
export class ConfinedPullStager {
  readonly #projectRoot: string;

  /** Bind this stager to a single project root directory. */
  constructor(projectRoot: string) {
    this.#projectRoot = resolve(projectRoot);
  }

  async #realRoots(): Promise<{
    readonly projectReal: string;
    readonly scratchRoot: string;
    readonly databaseRoot: string;
  }> {
    const projectReal = await Deno.realPath(this.#projectRoot);
    const scratchRoot = await resolveRealWithin(
      projectReal,
      join('.netscript', 'scratch', 'db-pull'),
    );
    const databaseRoot = await resolveRealWithin(projectReal, 'database');
    return { projectReal, scratchRoot, databaseRoot };
  }

  /** Allocate and return a confined scratch staging directory for one pull operation. */
  async prepareStageDir(stageId?: string): Promise<{
    readonly stageId: string;
    readonly stageDir: string;
    readonly metaPath: string;
  }> {
    const id = assertValidStageId(
      stageId ?? `pull_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`,
    );
    const { scratchRoot } = await this.#realRoots();
    await Deno.mkdir(scratchRoot, { recursive: true });
    const realScratch = await Deno.realPath(scratchRoot);
    const stageDir = await resolveRealWithin(realScratch, id);
    await Deno.mkdir(stageDir, { recursive: true });
    const metaPath = await resolveRealWithin(realScratch, `${id}.meta.json`);
    return { stageId: id, stageDir, metaPath };
  }

  /** Record metadata and compute `stagedDiffHash` + unified diff after CLI pull writes to `stageDir`. */
  async finalizeStage(input: {
    readonly stageId: string;
    readonly target: string;
    readonly physicalTarget: string;
    readonly engine: string;
    readonly space: string;
  }): Promise<DbPullStageSnapshot> {
    const stageId = assertValidStageId(input.stageId);
    const space = assertValidSpaceId(input.space);
    const engine = assertValidSpaceId(input.engine.toLowerCase());
    const { projectReal, scratchRoot, databaseRoot } = await this.#realRoots();
    const realScratch = await Deno.realPath(scratchRoot);
    const stageDir = await resolveRealWithin(realScratch, stageId);
    const destinationDirRel = `database/${engine}/spaces/${space}/pulled`;
    const destinationDirAbs = await resolveRealWithin(
      projectReal,
      destinationDirRel,
    );
    if (!destinationDirAbs.startsWith(`${databaseRoot}/`)) {
      throw new ConfinedPullError(
        'untrusted_path_override',
        `Destination "${destinationDirRel}" escapes database root.`,
      );
    }

    const stagedFiles = await readDirectoryFilesIntoMemory(stageDir);
    const destFiles = await readDirectoryFilesIntoMemory(destinationDirAbs);
    const stagedDiffHash = await computeStagedDiffHash(destinationDirRel, destFiles, stagedFiles);
    const diffText = renderUnifiedDiff(destinationDirRel, destFiles, stagedFiles);

    const metaPath = await resolveRealWithin(realScratch, `${stageId}.meta.json`);
    const meta: StageMetadata = {
      target: input.target,
      physicalTarget: input.physicalTarget,
      engine,
      space,
      destinationDir: destinationDirRel,
    };
    await Deno.writeTextFile(metaPath, JSON.stringify(meta, null, 2));

    return {
      target: input.target,
      physicalTarget: input.physicalTarget,
      space,
      stageId,
      destinationDir: destinationDirRel,
      stagedDiffHash,
      files: [...stagedFiles.keys()].sort((a, b) => a.localeCompare(b)),
      diffText,
    };
  }

  /** Re-inspect a staged directory and recompute its `stagedDiffHash` from disk + destination baseline. */
  async inspectStage(stageId: string): Promise<DbPullStageSnapshot> {
    const id = assertValidStageId(stageId);
    const { projectReal, scratchRoot, databaseRoot } = await this.#realRoots();
    const realScratch = await Deno.realPath(scratchRoot);
    const stageDir = await resolveRealWithin(realScratch, id);
    const metaPath = await resolveRealWithin(realScratch, `${id}.meta.json`);
    let meta: StageMetadata;
    try {
      meta = JSON.parse(await Deno.readTextFile(metaPath)) as StageMetadata;
    } catch {
      throw new ConfinedPullError(
        'stage_not_found',
        `Staged pull "${id}" was not found or has no metadata.`,
      );
    }
    const destinationDirAbs = await resolveRealWithin(projectReal, meta.destinationDir);
    if (!destinationDirAbs.startsWith(`${databaseRoot}/`)) {
      throw new ConfinedPullError(
        'untrusted_path_override',
        `Destination "${meta.destinationDir}" escapes database root.`,
      );
    }
    const stagedFiles = await readDirectoryFilesIntoMemory(stageDir);
    if (stagedFiles.size === 0) {
      throw new ConfinedPullError('stage_not_found', `Staged pull "${id}" contains no files.`);
    }
    const destFiles = await readDirectoryFilesIntoMemory(destinationDirAbs);
    const stagedDiffHash = await computeStagedDiffHash(meta.destinationDir, destFiles, stagedFiles);
    const diffText = renderUnifiedDiff(meta.destinationDir, destFiles, stagedFiles);
    return {
      target: meta.target,
      physicalTarget: meta.physicalTarget,
      space: meta.space,
      stageId: id,
      destinationDir: meta.destinationDir,
      stagedDiffHash,
      files: [...stagedFiles.keys()].sort((a, b) => a.localeCompare(b)),
      diffText,
    };
  }

  /**
   * Read staged bytes into memory, re-verify `expectedDiffHash` against those exact in-memory
   * bytes + current destination baseline, write those exact bytes atomically, and clean up scratch.
   */
  async installStage(input: {
    readonly stageId: string;
    readonly expectedDiffHash: string;
  }): Promise<DbPullInstallResult> {
    const id = assertValidStageId(input.stageId);
    const { projectReal, scratchRoot, databaseRoot } = await this.#realRoots();
    const realScratch = await Deno.realPath(scratchRoot);
    const stageDir = await resolveRealWithin(realScratch, id);
    const metaPath = await resolveRealWithin(realScratch, `${id}.meta.json`);
    let meta: StageMetadata;
    try {
      meta = JSON.parse(await Deno.readTextFile(metaPath)) as StageMetadata;
    } catch {
      throw new ConfinedPullError(
        'stage_not_found',
        `Staged pull "${id}" was not found or has already been consumed.`,
      );
    }

    const destinationDirAbs = await resolveRealWithin(projectReal, meta.destinationDir);
    if (!destinationDirAbs.startsWith(`${databaseRoot}/`)) {
      throw new ConfinedPullError(
        'untrusted_path_override',
        `Destination "${meta.destinationDir}" escapes database root.`,
      );
    }

    const stagedFiles = await readDirectoryFilesIntoMemory(stageDir);
    if (stagedFiles.size === 0) {
      throw new ConfinedPullError('stage_not_found', `Staged pull "${id}" contains no files.`);
    }
    const destFiles = await readDirectoryFilesIntoMemory(destinationDirAbs);
    const recomputedHash = await computeStagedDiffHash(meta.destinationDir, destFiles, stagedFiles);
    if (recomputedHash !== input.expectedDiffHash) {
      throw new ConfinedPullError(
        'staged_diff_mismatch',
        'Staged pull files or destination baseline changed after approval; re-stage and re-approve.',
      );
    }

    await Deno.mkdir(destinationDirAbs, { recursive: true });
    const realDestRoot = await Deno.realPath(destinationDirAbs);
    const installedFiles = [...stagedFiles.keys()].sort((a, b) => a.localeCompare(b));
    for (const relPath of installedFiles) {
      assertSafeRelativeFilePath(relPath);
      const targetFile = await resolveRealWithin(realDestRoot, relPath);
      await Deno.mkdir(dirname(targetFile), { recursive: true });
      const tmpFile = `${targetFile}.tmp.${crypto.randomUUID().slice(0, 8)}`;
      const bytes = stagedFiles.get(relPath)!;
      await Deno.writeFile(tmpFile, bytes);
      await Deno.rename(tmpFile, targetFile);
    }

    await Deno.remove(stageDir, { recursive: true }).catch(() => {});
    await Deno.remove(metaPath).catch(() => {});

    return {
      target: meta.target,
      physicalTarget: meta.physicalTarget,
      space: meta.space,
      stageId: id,
      destinationDir: meta.destinationDir,
      stagedDiffHash: recomputedHash,
      files: installedFiles,
    };
  }
}
