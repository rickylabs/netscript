const JSR_REGISTRY_BASE_URL = 'https://jsr.io';

export const PACKAGE_BACKED_DOCTOR_UNPUBLISHED_EXIT_CODE = 78;
export const PACKAGE_BACKED_DOCTOR_UNPUBLISHED_MESSAGE =
  'Package-backed plugin doctor excluded: the pinned NetScript version is not published on JSR or its published manifest predates the current plugin schema.';

/** Last published JSR version whose plugin-workers manifest still declared `databaseSchemas`. */
export const PRE_DRIZZLE_PUBLISHED_PLUGIN_VERSION = '0.0.12' as const;

const REQUIRED_PACKAGES = [
  '@netscript/config',
  '@netscript/plugin-workers',
  '@netscript/plugin-streams',
] as const;

const PRE_DRIZZLE_DATABASE_SCHEMAS_DIAGNOSTIC =
  /^- Plugin "[^"]+" declares unknown contribution key "databaseSchemas"\.$/;

/** Return fixture packages whose exact pinned version is absent from JSR. */
export async function findUnpublishedFixturePackages(
  version: string,
  fetcher: typeof fetch = fetch,
): Promise<readonly string[]> {
  const checks = await Promise.all(REQUIRED_PACKAGES.map(async (packageName) => {
    const response = await fetcher(
      `${JSR_REGISTRY_BASE_URL}/${packageName}/${version}_meta.json`,
    );
    if (response.status === 404) return packageName;
    if (!response.ok) {
      throw new Error(
        `JSR availability check failed for ${packageName}@${version}: HTTP ${response.status}.`,
      );
    }
    return undefined;
  }));
  return checks.filter((packageName): packageName is typeof REQUIRED_PACKAGES[number] =>
    packageName !== undefined
  );
}

/** Input checked when deciding if a local-CLI failure is strictly the 0.0.12 manifest break. */
export interface PreDrizzleExclusionCheck {
  readonly cliEntrypoint: string;
  readonly packageVersion: string;
  readonly priorFailureCount: number;
  readonly exitCode: number;
  readonly output: string;
}

/**
 * Return `true` only when an unreleased local CLI fails `generate aspire` with exit 76
 * against the pre-Drizzle `0.0.12` JSR release, with zero prior failures and every reported
 * composition diagnostic being the removed `databaseSchemas` contribution key.
 */
export function isPreDrizzleDatabaseSchemasOnlyFailure(
  input: PreDrizzleExclusionCheck,
): boolean {
  if (/^jsr:@netscript\/cli@/.test(input.cliEntrypoint)) return false;
  if (input.packageVersion !== PRE_DRIZZLE_PUBLISHED_PLUGIN_VERSION) return false;
  if (input.priorFailureCount > 0) return false;
  if (input.exitCode !== 76) return false;

  const lines = input.output.split(/\r?\n/).map((line) => line.trim());
  const headerIndex = lines.findIndex((line) => line.includes('Invalid plugin composition:'));
  if (headerIndex === -1) return false;

  const diagnostics: string[] = [];
  for (let index = headerIndex + 1; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.startsWith('- ')) {
      diagnostics.push(line);
    } else if (diagnostics.length > 0) {
      break;
    }
  }
  return diagnostics.length > 0 &&
    diagnostics.every((line) => PRE_DRIZZLE_DATABASE_SCHEMAS_DIAGNOSTIC.test(line));
}
