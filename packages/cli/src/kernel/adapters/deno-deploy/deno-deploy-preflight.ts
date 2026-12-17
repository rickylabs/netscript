import { isNitroEntry, NITRO_ENTRYPOINT } from '../../constants/deploy.ts';
import { dirname, join } from '@std/path';

import type { DenoDeployPreflightPort } from '../../domain/deploy/deno-deploy-cli-port.ts';
import type {
  UnstableApiScanInput,
  UnstableApiSource,
} from '../../domain/deploy/unstable-api-guard.ts';

/** Default entrypoint scanned when a target declares none. */
export async function deploymentEntry(
  projectRoot: string,
  explicit?: string,
): Promise<string | undefined> {
  if (explicit !== undefined) return explicit;
  try {
    if ((await Deno.stat(join(projectRoot, NITRO_ENTRYPOINT))).isFile) return NITRO_ENTRYPOINT;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return undefined;
}

/**
 * A custom output directory is deployable as a unit only when its emitted
 * Deno preset metadata identifies this exact entry. Never guess from dist/.
 */
export async function deploymentOutputDirectory(
  projectRoot: string,
  entry: string,
): Promise<string | undefined> {
  const normalized = entry.replaceAll('\\', '/');
  const directory = dirname(dirname(normalized));
  if (isNitroEntry(normalized)) return directory;
  if (!normalized.endsWith('/server/index.mjs')) return;
  try {
    const metadata = JSON.parse(
      await Deno.readTextFile(join(projectRoot, directory, 'nitro.json')),
    );
    if (
      metadata?.preset === 'deno-server' && metadata?.framework?.name === 'nitro' &&
      metadata?.serverEntry === 'server/index.mjs'
    ) {
      return directory;
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound || error instanceof SyntaxError)) throw error;
  }
  return;
}

/**
 * Filesystem reader that feeds the pure unstable-API guard (F-CLI-16 / A11).
 *
 * Reads `deno.json` and the deploy entrypoint from the project root, tolerating
 * missing files, and hands the parsed contents to `scanUnstableApis`. The scan
 * itself stays pure in the domain; this adapter owns the side effects. The read
 * is best-effort (entrypoint + config, not the full transitive graph) — the
 * bound is recorded in arch-debt.
 */
export class DenoDeployPreflightReader implements DenoDeployPreflightPort {
  async readGuardInputs(
    projectRoot: string,
    entrypoint?: string,
  ): Promise<UnstableApiScanInput> {
    const entry = await deploymentEntry(projectRoot, entrypoint) ?? 'main.ts';
    const output = await deploymentOutputDirectory(projectRoot, entry);
    const dir = output ? join(projectRoot, output) : projectRoot;
    const denoJson = await this.#readJson(join(dir, 'deno.json')) ??
      await this.#readJson(join(dir, 'deno.jsonc'));
    const sources = await this.#readSources(projectRoot, entry);
    return { denoJson, sources };
  }

  async #readJson(path: string): Promise<unknown> {
    const text = await this.#readText(path);
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  async #readSources(projectRoot: string, entrypoint: string): Promise<UnstableApiSource[]> {
    const sources: UnstableApiSource[] = [];
    for (const candidate of [entrypoint, join('src', entrypoint)]) {
      const path = join(projectRoot, candidate);
      const content = await this.#readText(path);
      if (content !== undefined) sources.push({ path: candidate, content });
    }
    return sources;
  }

  async #readText(path: string): Promise<string | undefined> {
    try {
      return await Deno.readTextFile(path);
    } catch {
      return undefined;
    }
  }
}
