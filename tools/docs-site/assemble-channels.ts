/**
 * Assemble the multi-channel GitHub Pages site (`/`, `/canary/`, `/next/`, and `/versions.json`).
 *
 * Each channel is extracted via `git archive` into a clean temporary directory (never touching
 * `.git/worktrees`) and built with its exact `DOCS_SITE_BASE_URL`, `DOCS_CHANNEL`, and
 * `DOCS_CHANNEL_LABEL`, so Lume's `base_path`, `ai-tooling.ts`, and Pagefind index stay scoped
 * cleanly per channel.
 *
 * Usage:
 *   deno run --allow-read --allow-write --allow-env --allow-run \
 *     tools/docs-site/assemble-channels.ts --output .llm/tmp/pages-combined [--fetch]
 *
 * @module
 */

import { join, resolve } from '@std/path';
import { checkInternalLinks } from '../../.llm/tools/docs/check-internal-links.ts';
import { buildVersionsManifest, type DocsChannelId, resolveChannelFromTags } from './channels.ts';

async function copyDir(src: string, dest: string): Promise<void> {
  await Deno.mkdir(dest, { recursive: true });
  for await (const entry of Deno.readDir(src)) {
    const from = join(src, entry.name);
    const to = join(dest, entry.name);
    if (entry.isDirectory) {
      await copyDir(from, to);
    } else if (entry.isFile) {
      await Deno.copyFile(from, to);
    }
  }
}

const SITE_ORIGIN = 'https://rickylabs.github.io';
const ROOT_MOUNT = '/netscript/';

function parseArgs(
  args: readonly string[],
): { outputDir: string; fetchRemote: boolean; mainRefOverride?: string } {
  const index = args.indexOf('--output');
  if (index === -1 || !args[index + 1]) {
    throw new Error('Missing required --output <directory> argument.');
  }
  const mainRefIndex = args.indexOf('--main-ref');
  if (mainRefIndex !== -1 && !args[mainRefIndex + 1]) {
    throw new Error('Missing value for --main-ref.');
  }
  return {
    outputDir: resolve(args[index + 1]),
    fetchRemote: args.includes('--fetch'),
    mainRefOverride: mainRefIndex !== -1 ? args[mainRefIndex + 1] : undefined,
  };
}

async function runCommand(
  cmd: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string>; allowFailure?: boolean } = {},
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const result = await new Deno.Command(cmd, {
    args,
    cwd: options.cwd,
    env: options.env ? { ...Deno.env.toObject(), ...options.env } : undefined,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  const stderr = new TextDecoder().decode(result.stderr);
  if (!result.success && !options.allowFailure) {
    throw new Error(
      `Command failed (${result.code}): ${cmd} ${args.join(' ')}\n${stderr || stdout}`,
    );
  }
  return { ok: result.success, stdout, stderr };
}

async function refExists(repoRoot: string, ref: string): Promise<boolean> {
  const check = await runCommand('git', ['rev-parse', '--verify', '--quiet', ref], {
    cwd: repoRoot,
    allowFailure: true,
  });
  return check.ok;
}

async function refSupportsSwitcher(repoRoot: string, ref: string): Promise<boolean> {
  const file = await runCommand(
    'git',
    ['show', `${ref}:docs/site/_includes/layouts/base.vto`],
    { cwd: repoRoot, allowFailure: true },
  );
  return file.ok && file.stdout.includes('data-version-switcher');
}

async function extractRefSnapshot(
  repoRoot: string,
  ref: string,
  targetDir: string,
): Promise<void> {
  const archivePath = join(targetDir, '.snapshot.tar');
  try {
    await runCommand(
      'git',
      ['-c', 'gc.auto=0', 'archive', '--format=tar', '--output', archivePath, ref],
      { cwd: repoRoot },
    );
    await runCommand('tar', ['-xf', archivePath, '-C', targetDir]);
  } finally {
    await Deno.remove(archivePath).catch(() => {});
  }
}

async function buildChannelFromRef(
  repoRoot: string,
  ref: string,
  channel: DocsChannelId,
  label: string,
  mountPath: string,
  destinationDir: string,
): Promise<void> {
  const snapshotDir = await Deno.makeTempDir({ prefix: `netscript-pages-${channel}-` });
  try {
    await extractRefSnapshot(repoRoot, ref, snapshotDir);
    const baseUrl = `${SITE_ORIGIN}${mountPath}`;
    console.log(`[pages-channels] Building ${channel} (${label}) from ${ref} -> ${baseUrl}`);
    const build = await runCommand('deno', ['task', 'build'], {
      cwd: join(snapshotDir, 'docs', 'site'),
      env: {
        DOCS_CHANNEL: channel,
        DOCS_CHANNEL_LABEL: label,
        DOCS_SITE_BASE_URL: baseUrl,
        DOCS_ROOT_PATH: ROOT_MOUNT,
      },
    });
    if (!build.ok) throw new Error(build.stderr);
    const builtSiteDir = join(snapshotDir, 'docs', 'site', '_site');
    const linkCheck = await checkInternalLinks(builtSiteDir, mountPath);
    if (linkCheck.unresolved.size > 0) {
      throw new Error(
        `[pages-channels] ${channel} (${mountPath}) has ${linkCheck.unresolved.size} page(s) with unresolved internal links`,
      );
    }
    await copyDir(builtSiteDir, destinationDir);
  } finally {
    await Deno.remove(snapshotDir, { recursive: true }).catch(() => {});
  }
}

async function main(): Promise<void> {
  const { outputDir, fetchRemote, mainRefOverride } = parseArgs(Deno.args);
  const repoRoot = resolve(new URL('../..', import.meta.url).pathname);

  if (fetchRemote) {
    // Ensure remote branches and tags exist even when actions/checkout only fetched the triggering ref.
    await runCommand(
      'git',
      ['-c', 'gc.auto=0', 'fetch', '--tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'],
      { cwd: repoRoot, allowFailure: true },
    );
    await runCommand(
      'git',
      ['-c', 'gc.auto=0', 'fetch', 'origin', '+refs/heads/next:refs/remotes/origin/next'],
      { cwd: repoRoot, allowFailure: true },
    );
  }

  const cliManifest = JSON.parse(
    await Deno.readTextFile(join(repoRoot, 'packages', 'cli', 'deno.json')),
  ) as { version: string };

  const tagsOutput = await runCommand('git', ['tag', '-l', 'v*'], { cwd: repoRoot });
  const tags = tagsOutput.stdout.split('\n').filter(Boolean);
  const resolved = resolveChannelFromTags(tags, cliManifest.version);

  const mainRef = mainRefOverride ??
    ((await refExists(repoRoot, 'origin/main')) ? 'origin/main' : 'HEAD');
  const hasNextRef = await refExists(repoRoot, 'origin/next');
  const nextRef = 'origin/next';

  // Prefer the immutable latest stable tag once it carries the version switcher;
  // until then, serve `main` at `/` so readers can switch cleanly across all channels.
  const useStableTag = resolved.stableTag !== undefined &&
    await refSupportsSwitcher(repoRoot, resolved.stableTag);
  const stableRef = useStableTag ? resolved.stableTag! : mainRef;

  await Deno.remove(outputDir, { recursive: true }).catch(() => {});
  await Deno.mkdir(outputDir, { recursive: true });

  await buildChannelFromRef(
    repoRoot,
    stableRef,
    'stable',
    resolved.stableVersion,
    ROOT_MOUNT,
    outputDir,
  );

  await buildChannelFromRef(
    repoRoot,
    mainRef,
    'canary',
    resolved.canaryVersion,
    `${ROOT_MOUNT}canary/`,
    join(outputDir, 'canary'),
  );

  const publishedNext = hasNextRef && await refSupportsSwitcher(repoRoot, nextRef);
  if (publishedNext) {
    await buildChannelFromRef(
      repoRoot,
      nextRef,
      'next',
      resolved.nextVersion,
      `${ROOT_MOUNT}next/`,
      join(outputDir, 'next'),
    );
  }

  const fullManifest = buildVersionsManifest(SITE_ORIGIN, ROOT_MOUNT, resolved);
  const manifest = {
    ...fullManifest,
    channels: publishedNext
      ? fullManifest.channels
      : fullManifest.channels.filter((entry) => entry.id !== 'next'),
  };
  await Deno.writeTextFile(
    join(outputDir, 'versions.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  console.log(
    JSON.stringify({
      outcome: 'PASS',
      outputDir,
      refs: { stable: stableRef, canary: mainRef, next: publishedNext ? nextRef : null },
      manifest,
    }),
  );
}

if (import.meta.main) {
  await main();
}
