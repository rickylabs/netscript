/**
 * The published NetScript versions that the documentation shows, read from JSR.
 *
 * A branch cannot name its own version: the number of a prerelease exists only in the publish
 * workflow. One assembly of the site therefore asks JSR once and writes the answer to a file.
 * Every channel build reads that file through `DOCS_VERSIONS_FILE`.
 *
 * Usage:
 *   deno run --allow-net=jsr.io --allow-write tools/docs-site/resolve-versions.ts --output <file>
 *
 * @module
 */

import {
  type DocsChannelId,
  resolveChannelFromTags,
  type ResolvedChannelTags,
} from './channels.ts';

/** JSR metadata of the CLI, the package that the install commands name. */
export const CLI_META_URL = 'https://jsr.io/@netscript/cli/meta.json';

/** The published version of each documentation channel, without a leading `v`. */
export type DocsVersions = Readonly<Record<DocsChannelId, string>>;

interface PackageMeta {
  readonly latest: string;
  readonly versions: Readonly<Record<string, { readonly yanked?: boolean }>>;
}

/**
 * Choose the version of each channel from the JSR metadata.
 *
 * Stable is `latest`. Canary and next are the highest prerelease of their line above `latest`,
 * and `latest` when there is none. Yanked versions are skipped.
 */
export function selectDocsVersions(meta: unknown): DocsVersions {
  const { latest, versions } = readMeta(meta);
  const prereleases = Object.entries(versions)
    .filter(([version, { yanked }]) => version.includes('-') && !yanked)
    .map(([version]) => version);
  const tags = channelTags([latest, ...prereleases]);
  return {
    stable: latest,
    canary: tags.canaryTag?.slice(1) ?? latest,
    next: tags.nextTag?.slice(1) ?? latest,
  };
}

/** Request the versions once. A failed request has no fallback: an old number is a wrong number. */
export async function requestDocsVersions(
  request: (url: string) => Promise<Response> = fetch,
): Promise<DocsVersions> {
  let response: Response;
  try {
    response = await request(CLI_META_URL);
  } catch (cause) {
    throw new Error(
      `${CLI_META_URL} did not answer: ${(cause as Error).message}. Check the connection to ` +
        'jsr.io and run the command again.',
      { cause },
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `${CLI_META_URL} answered with status ${response.status}. Run the command again when jsr.io ` +
        'answers with 200.',
    );
  }
  return selectDocsVersions(await response.json());
}

/** Read the file that `requestDocsVersions` filled. */
export function readDocsVersions(path: string): DocsVersions {
  const { stable, canary, next } = JSON.parse(Deno.readTextFileSync(path));
  for (const version of [stable, canary, next]) {
    if (typeof version !== 'string' || !version) {
      throw new TypeError(
        `${path} needs the versions "stable", "canary" and "next". Write it again with ` +
          'tools/docs-site/resolve-versions.ts --output <file>.',
      );
    }
  }
  return { stable, canary, next };
}

/** Versions as release tags, so a channel label and the commands in its pages name one release. */
export function channelTags(versions: readonly string[]): ResolvedChannelTags {
  return resolveChannelFromTags(versions.map((version) => `v${version}`), versions[0]);
}

function readMeta(meta: unknown): PackageMeta {
  const { latest, versions } = (meta ?? {}) as Partial<PackageMeta>;
  if (typeof latest !== 'string' || !/^\d+\.\d+\.\d+$/.test(latest) || !versions) {
    throw new TypeError(
      `${CLI_META_URL} has no stable "latest" version, it has ${JSON.stringify(latest)}. Publish ` +
        'a stable version, or withdraw the prerelease that JSR lists as latest.',
    );
  }
  return { latest, versions };
}

if (import.meta.main) {
  const output = Deno.args[Deno.args.indexOf('--output') + 1];
  if (!Deno.args.includes('--output') || !output) {
    throw new Error('The output file is missing. Add "--output <file>".');
  }
  const versions = await requestDocsVersions();
  await Deno.writeTextFile(output, `${JSON.stringify(versions, null, 2)}\n`);
  console.log(JSON.stringify(versions));
}
