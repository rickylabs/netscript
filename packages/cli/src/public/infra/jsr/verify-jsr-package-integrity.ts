import { JsrRequestError, readJsrResource } from './read-jsr-resource.ts';
import type { DbEngine } from '../../../kernel/domain/db-engine.ts';
import type { ValidatedPluginDescriptor } from '../../features/plugins/install/jsr-plugin-validator-port.ts';

const DRIZZLE_SPACE_FILES: ReadonlySet<string> = new Set([
  'schema.ts',
  'dto.ts',
  'migrations.generated.ts',
  'space.generated.ts',
]);

function pluginSpaceDialectDir(engine: DbEngine): string {
  return engine === 'turso' ? 'sqlite' : engine;
}

/** Fetcher used to read published package files for integrity verification. */
export interface JsrPackageFileFetcher {
  /** Fetch a published package file as raw bytes. */
  fetchFile(url: string): Promise<Uint8Array>;
}

/** Published Drizzle database space file resolved from a validated JSR package descriptor. */
export interface JsrPackageSchemaFragment {
  /** Slash-normalized package path from JSR version metadata. */
  readonly path: string;
  /** UTF-8 file content fetched from the published package. */
  readonly content: string;
}

/** Result returned by package integrity verification. */
export type JsrPackageIntegrityResult =
  | { readonly ok: true; readonly checkedFiles: readonly string[] }
  | {
    readonly ok: false;
    readonly path: string;
    readonly expected: string;
    readonly actual: string;
  };

/** Verify published JSR package files against `_meta.json` sha256 checksums. */
export async function verifyJsrPackageIntegrity(
  descriptor: ValidatedPluginDescriptor,
  fetcher: JsrPackageFileFetcher = new WebJsrPackageFileFetcher(),
): Promise<JsrPackageIntegrityResult> {
  const checkedFiles: string[] = [];
  for (const [path, expected] of Object.entries(descriptor.versionMetadata.files)) {
    const bytes = await fetcher.fetchFile(jsrPackageFileUrl(descriptor, path));
    const actual = await sha256Checksum(bytes);
    if (actual !== expected) {
      return { ok: false, path, expected, actual };
    }
    checkedFiles.push(path);
  }
  return { ok: true, checkedFiles };
}

/** Fetch-backed package file reader for JSR package contents. */
export class WebJsrPackageFileFetcher implements JsrPackageFileFetcher {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  /** Fetch a published package file as bytes. */
  async fetchFile(url: string): Promise<Uint8Array> {
    const response = await readJsrResource(
      url,
      { headers: { Accept: 'application/octet-stream' } },
      this.fetcher,
    );
    if (!response.ok) {
      throw new JsrRequestError(url, response.attempts, response.status, { retryable: false });
    }
    return response.bytes;
  }
}

/** Fetch published Drizzle space files below the package's `database/<dialect>/` directory. */
export async function fetchJsrPackageSchemaFragments(
  descriptor: ValidatedPluginDescriptor,
  engine: DbEngine = 'postgres',
  fetcher: JsrPackageFileFetcher = new WebJsrPackageFileFetcher(),
): Promise<readonly JsrPackageSchemaFragment[]> {
  const dialectDir = pluginSpaceDialectDir(engine);
  const prefix = `database/${dialectDir}/`;
  const spaceFiles = Object.entries(descriptor.versionMetadata.files)
    .map(([metadataPath, expected]) => ({
      metadataPath,
      path: normalizeJsrPackagePath(metadataPath),
      expected,
    }))
    .filter(({ path }) => {
      if (!path.startsWith(prefix)) return false;
      const rel = path.slice(prefix.length);
      return DRIZZLE_SPACE_FILES.has(rel);
    })
    .sort((left, right) => left.path.localeCompare(right.path));

  return await Promise.all(spaceFiles.map(async ({ metadataPath, path, expected }) => {
    if (typeof expected !== 'string' || expected.length === 0) {
      throw new Error(
        `Plugin package integrity check failed for ${descriptor.package.packageSpecifier}: ` +
          `${metadataPath}; expected checksum is missing.`,
      );
    }
    const bytes = await fetcher.fetchFile(jsrPackageFileUrl(descriptor, path));
    const actual = await sha256Checksum(bytes);
    if (actual !== expected) {
      throw new Error(
        `Plugin package integrity check failed for ${descriptor.package.packageSpecifier}: ` +
          `${metadataPath}; expected ${expected}; actual ${actual}.`,
      );
    }
    return { path, content: new TextDecoder().decode(bytes) };
  }));
}

/** Build the searched package location shown when a declared Drizzle space cannot resolve. */
export function jsrPackageSchemaSearchPath(
  descriptor: ValidatedPluginDescriptor,
  engine: DbEngine = 'postgres',
): string {
  const dialectDir = pluginSpaceDialectDir(engine);
  return `jsr:${descriptor.package.packageSpecifier}@${descriptor.version}/database/${dialectDir}/space.generated.ts`;
}

function jsrPackageFileUrl(descriptor: ValidatedPluginDescriptor, path: string): string {
  const cleanPath = normalizeJsrPackagePath(path);
  const pkg = descriptor.package;
  return `https://jsr.io/@${pkg.scope}/${pkg.packageName}/${descriptor.version}/${cleanPath}`;
}

function normalizeJsrPackagePath(path: string): string {
  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  return cleanPath.replaceAll('\\', '/');
}

async function sha256Checksum(bytes: Uint8Array): Promise<string> {
  const input = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(input).set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return `sha256-${hex(new Uint8Array(digest))}`;
}

function hex(bytes: Uint8Array): string {
  let output = '';
  for (const byte of bytes) {
    output += byte.toString(16).padStart(2, '0');
  }
  return output;
}
