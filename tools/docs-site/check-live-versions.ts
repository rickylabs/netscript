/**
 * Compare the versions that the deployed documentation shows with the versions on JSR.
 *
 * Static pages keep their number until the next build, so a release that starts no build leaves
 * commands behind that install something else. This check reads `versions.json` and the home page of
 * every channel and exits with 1 when one of them differs from JSR.
 *
 * Usage:
 *   deno run --allow-net=jsr.io,rickylabs.github.io tools/docs-site/check-live-versions.ts \
 *     [--attempts <count>]
 *
 * `--attempts` repeats the check every 30 seconds, because the host serves a page from its cache for
 * a short time after a deployment.
 *
 * @module
 */

import type { DocsChannelId } from './channels.ts';
import { channelTags, type DocsVersions, requestDocsVersions } from './resolve-versions.ts';

const SITE_URL = 'https://rickylabs.github.io/netscript/';
const RETRY_DELAY_MS = 30_000;
const HOME_PATHS: Readonly<Record<DocsChannelId, string>> = {
  stable: '',
  canary: 'canary/',
  next: 'next/',
};

/** What a reader gets from the deployed site. */
export interface LiveSite {
  /** Label of each channel in `versions.json`. */
  readonly labels: Readonly<Partial<Record<DocsChannelId, string>>>;
  /** HTML of the home page of each channel. */
  readonly homes: Readonly<Record<DocsChannelId, string>>;
}

/** List every difference between the deployed site and the published versions. */
export function findVersionDifferences(versions: DocsVersions, live: LiveSite): string[] {
  const tags = channelTags([versions.stable, versions.canary, versions.next]);
  const labels: Record<DocsChannelId, readonly string[]> = {
    // Stable is built from `main` while its release tag has no version switcher, and says so.
    stable: [tags.stableVersion, 'main'],
    canary: [tags.canaryVersion],
    next: [tags.nextVersion],
  };
  const problems: string[] = [];
  for (const channel of Object.keys(HOME_PATHS) as DocsChannelId[]) {
    const label = live.labels[channel];
    if (!label || !labels[channel].includes(label)) {
      problems.push(
        `versions.json names ${label ?? 'nothing'} for ${channel}, expected ${labels[channel][0]}`,
      );
    }
    const shown = shownVersions(live.homes[channel]);
    if (shown.length === 0) problems.push(`/${HOME_PATHS[channel]} shows no version`);
    for (const version of shown) {
      if (version !== versions[channel]) {
        problems.push(`/${HOME_PATHS[channel]} shows ${version}, expected ${versions[channel]}`);
      }
    }
  }
  return problems;
}

/** Versions in the metadata and in the install commands of a page. */
function shownVersions(html: string): string[] {
  const meta = /<meta name="netscript-version" content="([^"]*)"/.exec(html)?.[1];
  const commands = html.replace(/<[^>]+>/g, '').matchAll(
    /jsr:@netscript\/cli@([\w-]+(?:\.[\w-]+)*)/g,
  );
  return [
    ...new Set([...(meta === undefined ? [] : [meta]), ...[...commands].map((m) => m[1])]),
  ];
}

async function requestLiveSite(): Promise<LiveSite> {
  const get = async (path: string): Promise<string> => {
    const response = await fetch(SITE_URL + path, { headers: { 'cache-control': 'no-cache' } });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(`${response.url} answered with status ${response.status}, expected 200`);
    }
    return body;
  };
  const [manifest, stable, canary, next] = await Promise.all([
    get('versions.json'),
    get(HOME_PATHS.stable),
    get(HOME_PATHS.canary),
    get(HOME_PATHS.next),
  ]);
  const { channels } = JSON.parse(manifest) as {
    channels: { id: DocsChannelId; version: string }[];
  };
  return {
    labels: Object.fromEntries(channels.map(({ id, version }) => [id, version])),
    homes: { stable, canary, next },
  };
}

async function checkOnce(): Promise<string[]> {
  try {
    const [versions, live] = await Promise.all([requestDocsVersions(), requestLiveSite()]);
    return findVersionDifferences(versions, live);
  } catch (error) {
    return [(error as Error).message];
  }
}

if (import.meta.main) {
  const index = Deno.args.indexOf('--attempts');
  const attempts = index === -1 ? 1 : Number(Deno.args[index + 1]);
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new Error(
      `--attempts has the value "${Deno.args[index + 1] ?? ''}". Use a whole number above 0.`,
    );
  }
  let problems = await checkOnce();
  for (let attempt = 1; problems.length > 0 && attempt < attempts; attempt++) {
    console.log(`Attempt ${attempt} of ${attempts}:\n  ${problems.join('\n  ')}`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    problems = await checkOnce();
  }
  if (problems.length > 0) {
    console.error(
      `The documentation does not match JSR. Wait for a running deployment, or start the workflow ` +
        `"Deploy docs site to Pages" on main.\n  ${problems.join('\n  ')}`,
    );
    Deno.exit(1);
  }
  console.log('The documentation shows the published versions.');
}
