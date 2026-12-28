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
 * When the ref of `next` has the documentation app in `apps/docs/`, Fresh builds the official
 * `/next/` channel directly and writes a redirect at `/next/preview/` so preview-root bookmarks
 * land on `/next/`. `stable` and `canary` continue to build with Lume.
 *
 * Usage:
 *   deno run --allow-read --allow-write --allow-env --allow-run --allow-net=jsr.io \
 *     tools/docs-site/assemble-channels.ts --output .llm/tmp/pages-combined [--fetch] \
 *     [--main-ref <ref>] [--next-ref <ref>]
 *
 * @module
 */

import { gitCommit, PROVENANCE, provenance } from './parity/files.ts';
import { join, resolve } from '@std/path';
import { APP_ROUTES } from './app-routes.ts';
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
/** A Fresh channel build that hangs must not use up the time of the deployment. */
const FRESH_TIME_LIMIT = '10m';

export type ChannelEngine = 'lume' | 'fresh';

export interface BuildSnapshotOptions {
  readonly engine?: 'auto' | ChannelEngine;
}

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
}

export interface AssemblyResult {
  readonly plan: ChannelAssemblyPlan;
  readonly engines: Partial<Record<DocsChannelId, ChannelEngine>>;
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

async function refSupportsSwitcher(
  repoRoot: string,
  ref: string,
  allowFreshApp = false,
): Promise<boolean> {
  const [layout, freshApp, channelsModule] = await Promise.all([
    runCommand('git', ['show', `${ref}:docs/site/_includes/layouts/base.vto`], {
      cwd: repoRoot,
      allowFailure: true,
    }),
    allowFreshApp
      ? runCommand('git', ['cat-file', '-e', `${ref}:apps/docs/deno.json`], {
        cwd: repoRoot,
        allowFailure: true,
      })
      : Promise.resolve({ ok: false, stdout: '', stderr: '' }),
    runCommand('git', ['cat-file', '-e', `${ref}:tools/docs-site/channels.ts`], {
      cwd: repoRoot,
      allowFailure: true,
    }),
  ]);
  return channelsModule.ok &&
    ((layout.ok && layout.stdout.includes('data-version-switcher')) || freshApp.ok);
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

/** Build one channel from a clean git archive snapshot and return the engine that built it. */
async function buildChannelFromSpec(
  repoRoot: string,
  spec: ChannelBuildSpec,
  outputDir: string,
  versionsFile: string,
): Promise<ChannelEngine> {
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
  options: BuildSnapshotOptions = {},
): Promise<ChannelEngine> {
  const baseUrl = `${SITE_ORIGIN}${spec.mountPath}`;
  const appDir = join(snapshotDir, 'apps', 'docs');
  const hasFreshApp = Boolean(
    await Deno.stat(join(appDir, 'deno.json')).catch(() => undefined),
  );
  const engine: ChannelEngine = options.engine === 'lume'
    ? 'lume'
    : options.engine === 'fresh'
    ? 'fresh'
    : spec.channel === 'next' && hasFreshApp
    ? 'fresh'
    : 'lume';
  console.log(
    `[pages-channels] Building ${spec.channel} (${spec.label}) with ${engine} from ${spec.ref} -> ${baseUrl}`,
  );
  const env = {
    DOCS_COMMIT: spec.ref,
    DOCS_CHANNEL: spec.channel,
    DOCS_CHANNEL_LABEL: spec.label,
    DOCS_ROOT_PATH: ROOT_MOUNT,
    DOCS_VERSIONS_FILE: versionsFile,
  };
  const destinationDir = spec.relativeDest ? join(outputDir, spec.relativeDest) : outputDir;
  if (engine === 'fresh') {
    if (!hasFreshApp) {
      throw new Error(
        `[pages-channels] ${spec.channel} requested Fresh build, but apps/docs/deno.json is missing.`,
      );
    }
    // `timeout` ends the whole process group, so no server of a failed build keeps running. A
    // process that ignores the first signal is killed 10 seconds later.
    await runCommand('timeout', ['-k', '10s', FRESH_TIME_LIMIT, 'deno', 'task', 'build'], {
      cwd: appDir,
      env: { ...env, DOCS_SITE_BASE_URL: baseUrl },
    });
    const builtDir = join(appDir, 'dist');
    await copyDir(builtDir, destinationDir);
    if (spec.channel !== 'stable') {
      // Only the shared root `/versions.json` should ship; remove per-channel copies.
      await Deno.remove(join(destinationDir, 'versions.json')).catch(() => {});
    }
    if (spec.channel === 'next') {
      await writeRedirectToNext(join(destinationDir, PREVIEW_DIR), spec.mountPath);
    }
    await requireResolvedLinks(spec.channel, destinationDir, spec.mountPath);
    if (spec.channel === 'next') {
      const receipt = await provenance(destinationDir, spec.ref, spec.channel, spec.mountPath);
      await Deno.writeTextFile(
        join(destinationDir, PROVENANCE),
        `${JSON.stringify(receipt, null, 2)}\n`,
      );
    }
    return 'fresh';
  }
  await runCommand('deno', ['task', 'build'], {
    cwd: join(snapshotDir, 'docs', 'site'),
    env: { ...env, DOCS_SITE_BASE_URL: baseUrl },
  });
  const builtSiteDir = join(snapshotDir, 'docs', 'site', '_site');
  await requireResolvedLinks(spec.channel, builtSiteDir, spec.mountPath, APP_ROUTES);
  await copyDir(builtSiteDir, destinationDir);
  // The compiler has no page for a route of the app. A published channel sends its readers to the
  // app of `next`. The baseline of `next` stays as the compiler wrote it.
  if (spec.channel !== 'next') {
    for (const route of APP_ROUTES) {
      await writeRedirectToNext(join(destinationDir, route), `${ROOT_MOUNT}next${route}`);
    }
  }
  if (spec.channel !== 'stable') {
    // Only the shared root `/versions.json` should ship; remove per-channel copies.
    await Deno.remove(join(destinationDir, 'versions.json')).catch(() => {});
  }
  return 'lume';
}

async function writeRedirectToNext(dir: string, target: string): Promise<void> {
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    join(dir, 'index.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex">` +
      `<title>NetScript next documentation</title><link rel="canonical" href="${SITE_ORIGIN}${target}">` +
      `<meta http-equiv="refresh" content="0;url=${target}">` +
      `<script>location.replace(${JSON.stringify(target)}+location.search+location.hash)</script>` +
      `<a href="${target}">Continue to NetScript next documentation</a></html>\n`,
  );
}

async function requireResolvedLinks(
  name: string,
  siteDir: string,
  mountPath: string,
  appRoutes: readonly string[] = [],
): Promise<void> {
  const { unresolved } = await checkInternalLinks(siteDir, mountPath, appRoutes);
  if (unresolved.size > 0) {
    const links = [...unresolved].map(([page, hrefs]) => `\n  ${page}: ${[...hrefs].join(', ')}`);
    throw new Error(
      `[pages-channels] ${name} (${mountPath}) has ${unresolved.size} page(s) with unresolved internal links${
        links.join('')
      }`,
    );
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
    resolved.stableTag
      ? refSupportsSwitcher(repoRoot, resolved.stableTag, false)
      : Promise.resolve(false),
    hasNextRef ? refSupportsSwitcher(repoRoot, nextRef, true) : Promise.resolve(false),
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

  const engines: Partial<Record<DocsChannelId, ChannelEngine>> = {};
  const versionsFile = await Deno.makeTempFile({ prefix: 'netscript-versions-', suffix: '.json' });
  try {
    await Deno.writeTextFile(versionsFile, `${JSON.stringify(versions, null, 2)}\n`);
    for (const spec of plan.builds) {
      engines[spec.channel] = await buildChannelFromSpec(repoRoot, spec, outputDir, versionsFile);
    }
  } finally {
    await Deno.remove(versionsFile).catch(() => {});
  }

  await Deno.writeTextFile(
    join(outputDir, 'versions.json'),
    `${JSON.stringify(plan.manifest, null, 2)}\n`,
  );
  return { plan, engines };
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
  const { plan, engines } = await assembleChannels({
    repoRoot,
    outputDir,
    versions,
    mainRef,
    nextRef,
  });

  console.log(
    JSON.stringify({
      outcome: 'PASS',
      outputDir,
      versions,
      refs: Object.fromEntries(plan.builds.map((b) => [b.channel, b.ref])),
      engines,
      manifest: plan.manifest,
    }),
  );
}

if (import.meta.main) {
  await main();
}
