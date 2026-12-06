import { basename, dirname } from '@std/path';
import {
  type FrontendContributionPointer,
  validateFrontendPointerAtGenerateTime,
} from '@netscript/plugin/protocol';
import {
  parsePluginInstallationRecord,
  type PluginInstallationRecord,
} from './plugin-installation-record.ts';
import {
  deriveFrontendHandshakes,
  type FrontendHandshake,
  type RejectedFrontendEnvelope,
  sortFrontendHandshakes,
} from './frontend-handshake-derivation.ts';

export { deriveFrontendHandshakes, sortFrontendHandshakes };
export type {
  FrontendHandshake,
  FrontendHandshakeDerivation,
  RejectedFrontendEnvelope,
} from './frontend-handshake-derivation.ts';

/**
 * Raw installer manifest copy found in the project, or why it could not be parsed.
 *
 * `installation` is the directory the installer wrote the copy into.
 */
export type InstalledInstallerManifest =
  | {
    /** Absolute path of the `scaffold.plugin.json` copy. */
    readonly path: string;
    /** Installation directory name. */
    readonly installation: string;
    /** Parsed JSON value without the host-owned `netscriptInstall` block; validated by the caller. */
    readonly value: unknown;
    /** Raw `netscriptInstall.installation` record, when the copy has one. */
    readonly installationRecord?: unknown;
  }
  | {
    /** Absolute path of the `scaffold.plugin.json` copy. */
    readonly path: string;
    /** Installation directory name. */
    readonly installation: string;
    /** JSON parse failure. */
    readonly parseError: string;
  };

/** A valid frontend pointer declared by one installation. */
export interface DeclaredFrontendPointer {
  /** Host-assigned installation id. */
  readonly installationId: string;
  /** Published package name, kept as provenance. */
  readonly packageName: string;
  /** Installer manifest copy that declared the pointer. */
  readonly manifestPath: string;
  /** Validated pointer. */
  readonly pointer: FrontendContributionPointer;
  /** Host-owned installation record the module is resolved through. */
  readonly installation: PluginInstallationRecord;
}

/** A manifest, pointer, or installation record that cannot be used. */
export interface FrontendPointerProblem {
  /** What is wrong: the manifest JSON, the pointer, or the installation record. */
  readonly kind: 'invalid-manifest' | 'invalid-pointer' | 'invalid-installation';
  /** Installation id from the record, or the installation directory name. */
  readonly installationId: string;
  /** Installer manifest copy the problem was found in. */
  readonly manifestPath: string;
  /** Failure summary naming the installation. */
  readonly message: string;
  /** Individual issues. */
  readonly issues: readonly string[];
}

/** Valid pointers and problems found across installed manifests. */
export interface CollectedFrontendPointers {
  /** Valid pointers, sorted by installation id. */
  readonly pointers: readonly DeclaredFrontendPointer[];
  /** Problems, sorted by installation id. */
  readonly problems: readonly FrontendPointerProblem[];
}

/**
 * Validate the frontend pointer and installation record of every installed manifest copy.
 *
 * A pointer is usable only with a valid host installation record, and installation and mount ids
 * must be unique: a duplicate is reported for every copy that claims it instead of one copy
 * replacing another.
 */
export function collectFrontendPointers(
  manifests: readonly InstalledInstallerManifest[],
): CollectedFrontendPointers {
  const candidates: DeclaredFrontendPointer[] = [];
  const problems: FrontendPointerProblem[] = [];
  for (const manifest of manifests) {
    if ('parseError' in manifest) {
      problems.push({
        kind: 'invalid-manifest',
        installationId: manifest.installation,
        manifestPath: manifest.path,
        message:
          `Installed manifest ${manifest.path} (installation "${manifest.installation}") is not valid JSON.`,
        issues: [manifest.parseError],
      });
      continue;
    }
    const result = validateFrontendPointerAtGenerateTime(manifest.value, readPluginName(manifest));
    if (result.ok && !result.pointer) continue;
    const record = manifest.installationRecord === undefined
      ? undefined
      : parsePluginInstallationRecord(manifest.installationRecord);
    const installationId = record?.ok ? record.record.installationId : manifest.installation;
    if (!result.ok) {
      problems.push({
        kind: 'invalid-pointer',
        installationId,
        manifestPath: manifest.path,
        message: result.error.message,
        issues: result.error.issues.map((issue) => `${issue.path}: ${issue.message}`),
      });
      continue;
    }
    if (!record?.ok) {
      problems.push(installationProblem(manifest, record?.issues));
      continue;
    }
    const manifestName = isRecord(manifest.value) ? manifest.value.name : undefined;
    if (typeof manifestName === 'string' && manifestName !== record.record.packageName) {
      problems.push(installationProblem(manifest, [
        `installation.packageName: expected ${manifestName} (the installed manifest name), found ${record.record.packageName}`,
      ]));
      continue;
    }
    candidates.push({
      installationId,
      packageName: record.record.packageName,
      manifestPath: manifest.path,
      pointer: result.pointer!,
      installation: record.record,
    });
  }
  const pointers: DeclaredFrontendPointer[] = [];
  for (const candidate of candidates) {
    const clashes = candidates.filter((other) =>
      other !== candidate && (other.installationId === candidate.installationId ||
        other.installation.mountId === candidate.installation.mountId)
    );
    if (clashes.length === 0) {
      pointers.push(candidate);
      continue;
    }
    problems.push({
      kind: 'invalid-installation',
      installationId: candidate.installationId,
      manifestPath: candidate.manifestPath,
      message: `Installation "${candidate.installationId}" (${candidate.packageName}) at ${
        dirname(candidate.manifestPath)
      } shares its installation or mount id with ${
        clashes.map((other) => dirname(other.manifestPath)).join(', ')
      }.`,
      issues: ['installation ids and mount ids must be unique; remove or rename one installation'],
    });
  }
  const byId = (left: { installationId: string }, right: { installationId: string }) =>
    compareCodeUnits(left.installationId, right.installationId);
  return { pointers: pointers.sort(byId), problems: problems.sort(byId) };
}

function installationProblem(
  manifest: { readonly path: string; readonly installation: string; readonly value: unknown },
  issues: readonly string[] | undefined,
): FrontendPointerProblem {
  const name = manifest.installation;
  const reinstall =
    `reinstall to record the installation (\`netscript plugin install --name ${name} …\`)`;
  return {
    kind: 'invalid-installation',
    installationId: name,
    manifestPath: manifest.path,
    message: issues === undefined
      ? `Plugin "${
        readPluginName(manifest)
      }" (installation "${name}") declares a frontend pointer but ${manifest.path} has no installation record; ${reinstall}.`
      : `Plugin "${
        readPluginName(manifest)
      }" (installation "${name}") has an invalid installation record in ${manifest.path}; ${reinstall}.`,
    issues: issues ?? [],
  };
}

/** Whether two sorted handshake lists are equal. */
export function sameFrontendHandshakes(
  left: readonly FrontendHandshake[],
  right: readonly FrontendHandshake[],
): boolean {
  return left.length === right.length &&
    left.every((entry, index) =>
      entry.family === right[index]?.family && entry.major === right[index]?.major
    );
}

/** Format handshakes for diagnostics, such as `app@1, devtools@1`. */
export function formatFrontendHandshakes(handshakes: readonly FrontendHandshake[]): string {
  return handshakes.length === 0
    ? '(none)'
    : handshakes.map((entry) => `${entry.family}@${entry.major}`).join(', ');
}

/** Project-relative path of the generated frontend handshake cache. */
export const FRONTEND_HANDSHAKE_CACHE_PATH = '.netscript/generated/frontend.handshake.json';

/** Version of the frontend handshake cache file format. */
export const FRONTEND_HANDSHAKE_CACHE_VERSION = 1 as const;

/** Handshakes recorded for one installation when plugin output was generated. */
export interface FrontendHandshakeCacheEntry {
  /** Published package name of the installation, kept as provenance. */
  readonly packageName: string;
  /** Pointer export recorded at generation time. */
  readonly export: string;
  /** Pointer framework recorded at generation time. */
  readonly framework: FrontendContributionPointer['framework'];
  /** Handshakes read from the module at generation time. */
  readonly handshakes: readonly FrontendHandshake[];
}

/** Generated record of every frontend module's handshakes. */
export interface FrontendHandshakeCache {
  /** Cache file format version. */
  readonly schemaVersion: typeof FRONTEND_HANDSHAKE_CACHE_VERSION;
  /** Entries keyed by host-assigned installation id. */
  readonly plugins: Readonly<Record<string, FrontendHandshakeCacheEntry>>;
}

/** Render a cache with stable key order and a trailing newline. */
export function renderFrontendHandshakeCache(cache: FrontendHandshakeCache): string {
  const plugins = Object.fromEntries(
    Object.keys(cache.plugins).sort(compareCodeUnits).map((name) => {
      const entry = cache.plugins[name];
      return [name, {
        packageName: entry.packageName,
        export: entry.export,
        framework: entry.framework,
        handshakes: sortFrontendHandshakes(entry.handshakes).map((handshake) => ({
          family: handshake.family,
          major: handshake.major,
        })),
      }];
    }),
  );
  return `${
    JSON.stringify({ schemaVersion: FRONTEND_HANDSHAKE_CACHE_VERSION, plugins }, null, 2)
  }\n`;
}

/** Parse a cache file, or return `undefined` when it is not a valid cache. */
export function parseFrontendHandshakeCache(text: string): FrontendHandshakeCache | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value.schemaVersion !== FRONTEND_HANDSHAKE_CACHE_VERSION) {
    return undefined;
  }
  if (!isRecord(value.plugins)) return undefined;
  const plugins: Record<string, FrontendHandshakeCacheEntry> = {};
  for (const [name, entry] of Object.entries(value.plugins)) {
    if (
      !isRecord(entry) || typeof entry.packageName !== 'string' ||
      typeof entry.export !== 'string' || entry.framework !== 'fresh'
    ) {
      return undefined;
    }
    if (!Array.isArray(entry.handshakes)) return undefined;
    const derived = entry.handshakes.length === 0
      ? { ok: true as const, handshakes: [], rejected: [] }
      : deriveFrontendHandshakes({
        default: entry.handshakes.map((contract) => ({ contract })),
      });
    if (!derived.ok || derived.rejected.length > 0) return undefined;
    plugins[name] = {
      packageName: entry.packageName,
      export: entry.export,
      framework: entry.framework,
      handshakes: derived.handshakes,
    };
  }
  return { schemaVersion: FRONTEND_HANDSHAKE_CACHE_VERSION, plugins };
}

/**
 * Families whose malformed envelopes are excluded and diagnosed instead of failing generation.
 *
 * RFC 0010 §2.5: `devtools` is advisory (`exclude-and-diagnose`); `app` fails generation. An
 * envelope whose family cannot be read cannot be shown to be advisory, so it fails generation too.
 */
export const ADVISORY_FRONTEND_FAMILIES: ReadonlySet<string> = new Set(['devtools']);

/** Split rejected envelopes into those that block generation and those that are only diagnosed. */
export function partitionRejectedEnvelopes(rejected: readonly RejectedFrontendEnvelope[]): {
  readonly blocking: readonly RejectedFrontendEnvelope[];
  readonly advisory: readonly RejectedFrontendEnvelope[];
} {
  const blocking: RejectedFrontendEnvelope[] = [];
  const advisory: RejectedFrontendEnvelope[] = [];
  for (const entry of rejected) {
    (entry.family !== null && ADVISORY_FRONTEND_FAMILIES.has(entry.family) ? advisory : blocking)
      .push(entry);
  }
  return { blocking, advisory };
}

/** Describe a rejected envelope with its family, such as `devtools envelope 1: …`. */
export function describeRejectedEnvelope(entry: RejectedFrontendEnvelope): string {
  return `${entry.family ?? 'unattributed'} envelope ${entry.index}: ${entry.message}`;
}

/** What the cache path currently holds. */
export type FrontendHandshakeCacheRead =
  | { readonly status: 'absent' }
  | { readonly status: 'present'; readonly text: string }
  | { readonly status: 'unsafe'; readonly reason: string };

/** Contained storage for the generated frontend handshake cache. */
export interface FrontendHandshakeCacheStore {
  /** Read the cache without following links. */
  read(projectRoot: string): Promise<FrontendHandshakeCacheRead>;
  /** Publish new content atomically; throws {@linkcode FrontendHandshakeCacheUnsafeError}. */
  write(projectRoot: string, content: string): Promise<void>;
  /** Remove the cache file only; throws {@linkcode FrontendHandshakeCacheUnsafeError}. */
  remove(projectRoot: string): Promise<'removed' | 'absent'>;
}

/** The cache path is linked, not a regular file, or otherwise unsafe to write. */
export class FrontendHandshakeCacheUnsafeError extends Error {
  /** Create the error for a project-relative cache path. */
  constructor(readonly path: string, readonly reason: string) {
    super(`Refusing to use the frontend handshake cache at ${path}: ${reason}.`);
    this.name = 'FrontendHandshakeCacheUnsafeError';
  }
}

function readPluginName(manifest: { readonly path: string; readonly value: unknown }): string {
  const name = isRecord(manifest.value) ? manifest.value.name : undefined;
  return typeof name === 'string' && name.length > 0 ? name : basename(dirname(manifest.path));
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
