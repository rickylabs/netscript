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
import {
  buildVersionsManifest,
  type DocsChannelId,
  type DocsVersionsManifest,
  readOptionalEnv,
  resolveChannelFromTags,
  type ResolvedChannelTags,
} from './channels.ts';

const SITE_ORIGIN = 'https://rickylabs.github.io';
const ROOT_MOUNT = '/netscript/';

export interface ChannelBuildSpec {
  readonly channel: DocsChannelId;
  readonly ref: string;
  readonly label: string;
  readonly mountPath: string;
  readonly relativeDest: string;
}

export interface ChannelAssemblyPlan {
  readonly builds: readonly ChannelBuildSpec[];
  readonly manifest: DocsVersionsManifest;
}

/**
 * Determine which channels to build and the exact labels to publish.
 *
 * Labels always follow the ref actually built: when the latest stable tag predates the
 * version switcher and falls back to `mainRef`, the stable channel is labeled `'main'`
 * instead of falsely claiming the older tag version.
 */
export function selectChannelPlan(input: {
  readonly resolved: ResolvedChannelTags;
  readonly mainRef: string;
  readonly stableTagSupportsSwitcher: boolean;
  readonly hasNextRef: boolean;
  readonly nextRef: string;
  readonly nextRefSupportsSwitcher: boolean;
  readonly siteOrigin?: string;
  readonly rootMount?: string;
}): ChannelAssemblyPlan {
  const siteOrigin = input.siteOrigin ?? SITE_ORIGIN;
  const rootMount = input.rootMount ?? ROOT_MOUNT;
  const useStableTag = input.resolved.stableTag !== undefined && input.stableTagSupportsSwitcher;
  const stableRef = useStableTag ? input.resolved.stableTag! : input.mainRef;
  const stableLabel = useStableTag ? input.resolved.stableVersion : 'main';
  const canaryLabel = input.resolved.canaryVersion;
  const publishNext = input.hasNextRef && input.nextRefSupportsSwitcher;
  const nextLabel = publishNext ? input.resolved.nextVersion : undefined;

  const builds: ChannelBuildSpec[] = [
    {
      channel: 'stable',
      ref: stableRef,
      label: stableLabel,
      mountPath: rootMount,
      relativeDest: '',
    },
    {
      channel: 'canary',
      ref: input.mainRef,
      label: canaryLabel,
      mountPath: `${rootMount}canary/`,
      relativeDest: 'canary',
    },
  ];
  if (publishNext) {
    builds.push({
      channel: 'next',
      ref: input.nextRef,
      label: nextLabel!,
      mountPath: `${rootMount}next/`,
      relativeDest: 'next',
    });
  }

  return {
    builds,
    manifest: buildVersionsManifest(siteOrigin, rootMount, {
      stable: stableLabel,
      canary: canaryLabel,
      ...(nextLabel !== undefined ? { next: nextLabel } : {}),
    }),
  };
}

/** Reject dangerous `--output` destinations before cleaning them recursively. */
export function assertSafeOutputDir(
  outputDir: string,
  repoRoot: string,
  extraAllowedRoots: readonly string[] = [],
): void {
  const target = resolve(outputDir);
  const root = resolve(repoRoot);
  const allowedBases = [
    root,
    '/tmp',
    ...extraAllowedRoots,
    ...[readOptionalEnv('TMPDIR'), readOptionalEnv('RUNNER_TEMP')].filter((v): v is string =>
      Boolean(v && v.trim())
    ),
  ].map((base) => resolve(base));

  const isStrictlyInsideAllowed = allowedBases.some((base) => {
    if (base === '/') return false;
    const prefix = base.endsWith('/') ? base : `${base}/`;
    return target.startsWith(prefix) && target.length > prefix.length;
  });

  if (!isStrictlyInsideAllowed) {
    throw new Error(
      `Refusing to clean unsafe --output directory "${target}": must be strictly inside the repository or a temp root.`,
    );
  }
}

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
  const [layout, channelsModule] = await Promise.all([
    runCommand('git', ['show', `${ref}:docs/site/_includes/layouts/base.vto`], {
      cwd: repoRoot,
      allowFailure: true,
    }),
    runCommand('git', ['cat-file', '-e', `${ref}:tools/docs-site/channels.ts`], {
      cwd: repoRoot,
      allowFailure: true,
    }),
  ]);
  return layout.ok && layout.stdout.includes('data-version-switcher') && channelsModule.ok;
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

async function buildChannelFromSpec(
  repoRoot: string,
  spec: ChannelBuildSpec,
  outputDir: string,
): Promise<void> {
  const snapshotDir = await Deno.makeTempDir({ prefix: `netscript-pages-${spec.channel}-` });
  try {
    await extractRefSnapshot(repoRoot, spec.ref, snapshotDir);
    const baseUrl = `${SITE_ORIGIN}${spec.mountPath}`;
    console.log(
      `[pages-channels] Building ${spec.channel} (${spec.label}) from ${spec.ref} -> ${baseUrl}`,
    );
    const build = await runCommand('deno', ['task', 'build'], {
      cwd: join(snapshotDir, 'docs', 'site'),
      env: {
        DOCS_CHANNEL: spec.channel,
        DOCS_CHANNEL_LABEL: spec.label,
        DOCS_SITE_BASE_URL: baseUrl,
        DOCS_ROOT_PATH: ROOT_MOUNT,
      },
    });
    if (!build.ok) throw new Error(build.stderr);
    const builtSiteDir = join(snapshotDir, 'docs', 'site', '_site');
    const linkCheck = await checkInternalLinks(builtSiteDir, spec.mountPath);
    if (linkCheck.unresolved.size > 0) {
      throw new Error(
        `[pages-channels] ${spec.channel} (${spec.mountPath}) has ${linkCheck.unresolved.size} page(s) with unresolved internal links`,
      );
    }
    const destinationDir = spec.relativeDest ? join(outputDir, spec.relativeDest) : outputDir;
    await copyDir(builtSiteDir, destinationDir);
    if (spec.channel !== 'stable') {
      // Only the shared root `/versions.json` should ship; remove per-channel copies.
      await Deno.remove(join(destinationDir, 'versions.json')).catch(() => {});
    }
  } finally {
    await Deno.remove(snapshotDir, { recursive: true }).catch(() => {});
  }
}

async function main(): Promise<void> {
  const { outputDir, fetchRemote, mainRefOverride } = parseArgs(Deno.args);
  const repoRoot = resolve(new URL('../..', import.meta.url).pathname);
  assertSafeOutputDir(outputDir, repoRoot);

  if (fetchRemote) {
    // Ensure remote branches and tags exist even when actions/checkout only fetched the triggering ref.
    await runCommand(
      'git',
      [
        '-c',
        'gc.auto=0',
        'fetch',
        '--tags',
        'origin',
        '+refs/heads/main:refs/remotes/origin/main',
      ],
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

  const tagsOutput = await runCommand('git', ['tag', '-l', 'v*', 'preview-*'], { cwd: repoRoot });
  const tags = tagsOutput.stdout.split('\n').filter(Boolean);
  const resolved = resolveChannelFromTags(tags, cliManifest.version);

  const mainRef = mainRefOverride ??
    ((await refExists(repoRoot, 'origin/main')) ? 'origin/main' : 'HEAD');
  const hasNextRef = await refExists(repoRoot, 'origin/next');
  const nextRef = 'origin/next';

  const [stableTagSupportsSwitcher, nextRefSupportsSwitcher] = await Promise.all([
    resolved.stableTag ? refSupportsSwitcher(repoRoot, resolved.stableTag) : Promise.resolve(false),
    hasNextRef ? refSupportsSwitcher(repoRoot, nextRef) : Promise.resolve(false),
  ]);

  const plan = selectChannelPlan({
    resolved,
    mainRef,
    stableTagSupportsSwitcher,
    hasNextRef,
    nextRef,
    nextRefSupportsSwitcher,
  });

  await Deno.remove(outputDir, { recursive: true }).catch(() => {});
  await Deno.mkdir(outputDir, { recursive: true });

  for (const spec of plan.builds) {
    await buildChannelFromSpec(repoRoot, spec, outputDir);
  }

  await Deno.writeTextFile(
    join(outputDir, 'versions.json'),
    `${JSON.stringify(plan.manifest, null, 2)}\n`,
  );

  console.log(
    JSON.stringify({
      outcome: 'PASS',
      outputDir,
      refs: Object.fromEntries(plan.builds.map((b) => [b.channel, b.ref])),
      manifest: plan.manifest,
    }),
  );
}

if (import.meta.main) {
  await main();
}
