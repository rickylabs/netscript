/**
 * Assemble the multi-channel GitHub Pages site (`/`, `/canary/`, `/next/`, and `/versions.json`).
 *
 * The published versions come from JSR, once for the whole assembly, and every channel reads the
 * same file. A request that fails stops the assembly.
 *
 * Each channel is extracted via `git archive` into a clean temporary directory (never touching
 * `.git/worktrees`) and built with its exact `DOCS_SITE_BASE_URL`, `DOCS_CHANNEL`, and
 * `DOCS_CHANNEL_LABEL`, so Lume's `base_path`, `ai-tooling.ts`, and Pagefind index stay scoped
 * cleanly per channel.
 *
 * When the ref of `next` has the documentation app in `apps/docs/`, its pages go to
 * `/next/preview/`. They are a preview: if they do not build, the three channels still deploy.
 *
 * Usage:
 *   deno run --allow-read --allow-write --allow-env --allow-run --allow-net=jsr.io \
 *     tools/docs-site/assemble-channels.ts --output .llm/tmp/pages-combined [--fetch] \
 *     [--main-ref <ref>] [--next-ref <ref>] [--require-preview]
 *
 * @module
 */

import { gitCommit } from './parity/files.ts';
import { join, resolve } from '@std/path';
import { checkInternalLinks } from '../../.llm/tools/docs/check-internal-links.ts';
import {
  buildVersionsManifest,
  type DocsChannelId,
  type DocsVersionsManifest,
  readOptionalEnv,
  type ResolvedChannelTags,
} from './channels.ts';
import { channelTags, type DocsVersions, requestDocsVersions } from './resolve-versions.ts';

const SITE_ORIGIN = 'https://rickylabs.github.io';
const ROOT_MOUNT = '/netscript/';
const PREVIEW_DIR = 'preview';
/** A preview build that hangs must not use up the time of the deployment. */
const PREVIEW_TIME_LIMIT = '10m';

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

export interface AssemblyOptions {
  readonly repoRoot: string;
  readonly outputDir: string;
  readonly versions: DocsVersions;
  readonly mainRef?: string;
  readonly nextRef?: string;
  readonly requirePreview?: boolean;
}

export interface AssemblyResult {
  readonly plan: ChannelAssemblyPlan;
  /** `absent` when the ref of `next` has no documentation app. */
  readonly preview: 'built' | 'failed' | 'absent';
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
): { outputDir: string; fetchRemote: boolean; mainRef?: string; nextRef?: string } {
  const value = (flag: string): string | undefined => {
    const index = args.indexOf(flag);
    if (index !== -1 && !args[index + 1]) throw new Error(`Missing value for ${flag}.`);
    return index === -1 ? undefined : args[index + 1];
  };
  const output = value('--output');
  if (!output) throw new Error('Missing required --output <directory> argument.');
  return {
    outputDir: resolve(output),
    fetchRemote: args.includes('--fetch'),
    mainRef: value('--main-ref'),
    nextRef: value('--next-ref'),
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

/** Build one channel, and the preview behind it. Returns the outcome of the preview. */
async function buildChannelFromSpec(
  repoRoot: string,
  spec: ChannelBuildSpec,
  outputDir: string,
  versionsFile: string,
): Promise<AssemblyResult['preview']> {
  const commit = await gitCommit(repoRoot, spec.ref);
  await using snapshot = await channelSnapshot(repoRoot, spec.channel, commit);
  return await buildSnapshot(snapshot.root, { ...spec, ref: commit }, outputDir, versionsFile);
}

/**
 * Keep the same archive depth for tests and publication. Deno's split bundle filenames depend
 * on relative module paths, including the distance from the project to the dependency cache.
 */
export async function channelSnapshot(
  repoRoot: string,
  channel: DocsChannelId,
  commit: string,
): Promise<{ root: string } & AsyncDisposable> {
  const root = await Deno.makeTempDir({ prefix: `netscript-pages-${channel}-` });
  const dispose = () => Deno.remove(root, { recursive: true });
  try {
    await extractRefSnapshot(repoRoot, commit, root);
    return { root, [Symbol.asyncDispose]: dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/** Both the parity gate and Pages build the same pinned snapshot in channel order. */
export async function buildSnapshot(
  snapshotDir: string,
  spec: ChannelBuildSpec,
  outputDir: string,
  versionsFile: string,
): Promise<AssemblyResult['preview']> {
  const baseUrl = `${SITE_ORIGIN}${spec.mountPath}`;
  console.log(
    `[pages-channels] Building ${spec.channel} (${spec.label}) from ${spec.ref} -> ${baseUrl}`,
  );
  const env = {
    DOCS_COMMIT: spec.ref,
    DOCS_CHANNEL: spec.channel,
    DOCS_CHANNEL_LABEL: spec.label,
    DOCS_ROOT_PATH: ROOT_MOUNT,
    DOCS_VERSIONS_FILE: versionsFile,
  };
  await runCommand('deno', ['task', 'build'], {
    cwd: join(snapshotDir, 'docs', 'site'),
    env: { ...env, DOCS_SITE_BASE_URL: baseUrl },
  });
  const builtSiteDir = join(snapshotDir, 'docs', 'site', '_site');
  await requireResolvedLinks(spec.channel, builtSiteDir, spec.mountPath);
  const destinationDir = spec.relativeDest ? join(outputDir, spec.relativeDest) : outputDir;
  await copyDir(builtSiteDir, destinationDir);
  if (spec.channel !== 'stable') {
    // Only the shared root `/versions.json` should ship; remove per-channel copies.
    await Deno.remove(join(destinationDir, 'versions.json')).catch(() => {});
  }
  if (spec.channel !== 'next') return 'absent';
  return await buildPreview(
    join(snapshotDir, 'apps', 'docs'),
    `${spec.mountPath}${PREVIEW_DIR}/`,
    join(destinationDir, PREVIEW_DIR),
    env,
  );
}

async function requireResolvedLinks(
  name: string,
  siteDir: string,
  mountPath: string,
): Promise<void> {
  const { unresolved } = await checkInternalLinks(siteDir, mountPath);
  if (unresolved.size > 0) {
    const links = [...unresolved].map(([page, hrefs]) => `\n  ${page}: ${[...hrefs].join(', ')}`);
    throw new Error(
      `[pages-channels] ${name} (${mountPath}) has ${unresolved.size} page(s) with unresolved internal links${
        links.join('')
      }`,
    );
  }
}

/** Build the documentation app behind the `next` channel. A failure is a warning, not an error. */
async function buildPreview(
  appDir: string,
  mountPath: string,
  destinationDir: string,
  env: Record<string, string>,
): Promise<AssemblyResult['preview']> {
  const app = await Deno.stat(join(appDir, 'deno.json')).catch(() => undefined);
  if (!app) return 'absent';
  const baseUrl = `${SITE_ORIGIN}${mountPath}`;
  console.log(`[pages-channels] Building the preview -> ${baseUrl}`);
  try {
    // `timeout` ends the whole process group, so no server of a failed build keeps running. A process
    // that ignores the first signal is killed 10 seconds later.
    await runCommand('timeout', ['-k', '10s', PREVIEW_TIME_LIMIT, 'deno', 'task', 'build'], {
      cwd: appDir,
      env: { ...env, DOCS_SITE_BASE_URL: baseUrl, DOCS_PREVIEW: '1' },
    });
    const builtDir = join(appDir, 'dist');
    await requireResolvedLinks('preview', builtDir, mountPath);
    await copyDir(builtDir, destinationDir);
    return 'built';
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.log(
      `::warning title=Docs preview::${mountPath} is not in this deployment, because its build ` +
        'failed. Correct the error that this step printed, and start the deployment again.',
    );
    await Deno.remove(destinationDir, { recursive: true }).catch(() => {});
    return 'failed';
  }
}

/** Build every channel of the plan into `outputDir`, which is emptied first. */
export async function assembleChannels(options: AssemblyOptions): Promise<AssemblyResult> {
  const { repoRoot, outputDir, versions } = options;
  assertSafeOutputDir(outputDir, repoRoot);
  const resolved = channelTags([versions.stable, versions.canary, versions.next]);
  const mainRef = options.mainRef ??
    ((await refExists(repoRoot, 'origin/main')) ? 'origin/main' : 'HEAD');
  const nextRef = options.nextRef ?? 'origin/next';
  const hasNextRef = await refExists(repoRoot, nextRef);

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

  let preview: AssemblyResult['preview'] = 'absent';
  const versionsFile = await Deno.makeTempFile({ prefix: 'netscript-versions-', suffix: '.json' });
  try {
    await Deno.writeTextFile(versionsFile, `${JSON.stringify(versions, null, 2)}\n`);
    for (const spec of plan.builds) {
      preview = await buildChannelFromSpec(repoRoot, spec, outputDir, versionsFile);
    }
  } finally {
    await Deno.remove(versionsFile).catch(() => {});
  }

  await Deno.writeTextFile(
    join(outputDir, 'versions.json'),
    `${JSON.stringify(plan.manifest, null, 2)}\n`,
  );
  if (options.requirePreview) requireBuilt(preview);
  return { plan, preview };
}

export function requireBuilt(preview: AssemblyResult['preview']): void {
  if (preview !== 'built') throw new Error('Required preview was ' + preview);
}

async function main(): Promise<void> {
  const { outputDir, fetchRemote, mainRef, nextRef } = parseArgs(Deno.args);
  const repoRoot = resolve(new URL('../..', import.meta.url).pathname);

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

  const versions = await requestDocsVersions();
  const { plan, preview } = await assembleChannels({
    repoRoot,
    outputDir,
    versions,
    requirePreview: Deno.args.includes('--require-preview'),
    mainRef,
    nextRef,
  });

  console.log(
    JSON.stringify({
      outcome: 'PASS',
      outputDir,
      versions,
      refs: Object.fromEntries(plan.builds.map((b) => [b.channel, b.ref])),
      preview,
      manifest: plan.manifest,
    }),
  );
}

if (import.meta.main) {
  await main();
}
