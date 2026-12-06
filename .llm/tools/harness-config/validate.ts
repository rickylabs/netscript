/**
 * Runs Harness's `harness-config validate` from the pinned `rickylabs/harness` source commit
 * declared in `.github/toolchain.env` (`NETSCRIPT_HARNESS_REF`).
 *
 * The Harness checkout is cached under `.llm/tmp/harness-src/<sha>/` and reused whenever already
 * present and complete. Any extra CLI arguments (such as `--json` or `--root <dir>`) are forwarded
 * to `harness-config validate`, defaulting `--root` to the repository root when omitted.
 */

import { fromFileUrl, join } from '@std/path';
import { normalizeTaskArguments } from '../maint/task-arguments.ts';

/** Path to the shared toolchain pin file, relative to the repository root. */
export const TOOLCHAIN_ENV_PATH = '.github/toolchain.env';
/** Key in `.github/toolchain.env` holding the pinned `rickylabs/harness` commit SHA. */
export const HARNESS_REF_KEY = 'NETSCRIPT_HARNESS_REF';
/** Public upstream repository providing `harness-config`. */
export const HARNESS_REPO_URL = 'https://github.com/rickylabs/harness.git';
/** Scratch cache root under the repository root (gitignored and excluded from repo scans). */
export const HARNESS_CACHE_ROOT = '.llm/tmp/harness-src';
/** Relative path to the `harness-config` CLI entrypoint inside the Harness repository. */
export const HARNESS_CLI_REL_PATH = 'packages/routing/src/adapters/cli/config.ts';
/** Repository root, located from this module. */
export const REPOSITORY_ROOT_PATH: string = fromFileUrl(new URL('../../../', import.meta.url))
  .replace(/\/$/, '');

const HEX_SHA_40 = /^[0-9a-f]{40}$/;

/** Command specification returned by {@link buildValidateCommand}. */
export interface CommandSpec {
  readonly cmd: string;
  readonly args: readonly string[];
}

/**
 * Parses `NETSCRIPT_HARNESS_REF` from `.github/toolchain.env` text and requires an exact 40-char
 * lowercase hexadecimal git commit SHA.
 */
export function parseHarnessRef(toolchainEnvText: string): string {
  for (const rawLine of toolchainEnvText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (key !== HARNESS_REF_KEY) continue;
    const value = line.slice(eq + 1).trim();
    if (!HEX_SHA_40.test(value)) {
      throw new RangeError(
        `${TOOLCHAIN_ENV_PATH}: ${HARNESS_REF_KEY} must be a 40-character lowercase git SHA`,
      );
    }
    return value;
  }
  throw new RangeError(`${TOOLCHAIN_ENV_PATH}: missing ${HARNESS_REF_KEY}`);
}

/** Cache directory for a pinned Harness commit under `.llm/tmp/harness-src/<sha>`. */
export function harnessCacheDir(repoRoot: string, ref: string): string {
  if (!HEX_SHA_40.test(ref)) {
    throw new RangeError(`invalid Harness ref "${ref}": expected a 40-character lowercase git SHA`);
  }
  return join(repoRoot, HARNESS_CACHE_ROOT, ref);
}

/** Absolute path to the `harness-config` CLI entrypoint inside a Harness checkout. */
export function harnessCliEntrypoint(harnessDir: string): string {
  return join(harnessDir, HARNESS_CLI_REL_PATH);
}

function hasRootOption(args: readonly string[]): boolean {
  return args.some((arg) => arg === '--root' || arg.startsWith('--root='));
}

function hasHelpOption(args: readonly string[]): boolean {
  return args.some((arg) => arg === '-h' || arg === '--help');
}

/**
 * Builds the `deno run` command that invokes Harness's `harness-config validate` from source.
 * Defaults `--root <repoRoot>` unless the caller supplied `--root` or requested `--help`.
 */
export function buildValidateCommand(
  harnessDir: string,
  repoRoot: string,
  extraArgs: readonly string[] = [],
): CommandSpec {
  const rootArgs = hasRootOption(extraArgs) || hasHelpOption(extraArgs) ? [] : ['--root', repoRoot];
  return {
    cmd: 'deno',
    args: [
      'run',
      '--no-config',
      '--no-lock',
      '--unstable-sloppy-imports',
      '--allow-read',
      '--allow-env',
      harnessCliEntrypoint(harnessDir),
      'validate',
      ...rootArgs,
      ...extraArgs,
    ],
  };
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isFile;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

async function runGit(cwd: string, args: readonly string[]): Promise<void> {
  const output = await new Deno.Command('git', {
    args: [...args],
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  if (!output.success) {
    const stderr = new TextDecoder().decode(output.stderr).trim();
    throw new Error(`git ${args.join(' ')} failed (exit ${output.code}): ${stderr}`);
  }
}

/**
 * Ensures `rickylabs/harness` at `ref` is checked out under `.llm/tmp/harness-src/<ref>/`.
 * Stages into a sibling directory before renaming so a partial fetch is never mistaken for a
 * complete cache entry.
 */
export async function ensureHarnessCheckout(
  repoRoot: string,
  ref: string,
  repoUrl: string = HARNESS_REPO_URL,
): Promise<string> {
  const targetDir = harnessCacheDir(repoRoot, ref);
  const entrypoint = harnessCliEntrypoint(targetDir);
  if (await isFile(entrypoint)) return targetDir;

  const cacheRoot = join(repoRoot, HARNESS_CACHE_ROOT);
  await Deno.mkdir(cacheRoot, { recursive: true });
  const stagingDir = join(cacheRoot, `.staging-${ref}-${crypto.randomUUID()}`);
  await Deno.mkdir(stagingDir, { recursive: true });

  try {
    await runGit(stagingDir, ['init', '-q']);
    await runGit(stagingDir, ['remote', 'add', 'origin', repoUrl]);
    await runGit(stagingDir, ['fetch', '--depth', '1', 'origin', ref]);
    await runGit(stagingDir, ['checkout', '--detach', 'FETCH_HEAD']);
    if (!await isFile(harnessCliEntrypoint(stagingDir))) {
      throw new Error(
        `Harness checkout at ${ref} is missing ${HARNESS_CLI_REL_PATH}`,
      );
    }
    try {
      await Deno.rename(stagingDir, targetDir);
    } catch (error) {
      if (await isFile(entrypoint)) {
        await Deno.remove(stagingDir, { recursive: true }).catch(() => {});
        return targetDir;
      }
      throw error;
    }
    return targetDir;
  } catch (error) {
    await Deno.remove(stagingDir, { recursive: true }).catch(() => {});
    throw error;
  }
}

async function main(): Promise<number> {
  let args: string[];
  try {
    args = normalizeTaskArguments(Deno.args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  let ref: string;
  try {
    const envText = await Deno.readTextFile(join(REPOSITORY_ROOT_PATH, TOOLCHAIN_ENV_PATH));
    ref = parseHarnessRef(envText);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let harnessDir: string;
  try {
    harnessDir = await ensureHarnessCheckout(REPOSITORY_ROOT_PATH, ref);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const command = buildValidateCommand(harnessDir, REPOSITORY_ROOT_PATH, args);
  const child = await new Deno.Command(command.cmd, {
    args: [...command.args],
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  }).output();
  return child.code;
}

if (import.meta.main) Deno.exitCode = await main();
