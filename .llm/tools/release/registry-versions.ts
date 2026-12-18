import { JSR_REGISTRY_BASE_URL } from './config/endpoints.ts';

export function validateStableTarget(version: string): void {
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)) {
    throw new Error(
      `Canary target must be a stable semantic version without a prerelease or build suffix: ${version}`,
    );
  }
}

export async function readRegistryVersions(
  packageName: string,
  fetcher: typeof fetch = fetch,
): Promise<readonly string[] | null> {
  const response = await fetcher(`${JSR_REGISTRY_BASE_URL}/${packageName}/meta.json`, {
    headers: { accept: 'application/json' },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `JSR metadata lookup failed for ${packageName}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  const metadata: unknown = await response.json();
  if (!isJsonObject(metadata) || !isJsonObject(metadata.versions)) {
    throw new Error(`JSR metadata for ${packageName} is missing a versions object.`);
  }
  return Object.keys(metadata.versions);
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
