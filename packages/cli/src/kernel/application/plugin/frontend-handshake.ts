import { basename, dirname } from '@std/path';
import {
  type FrontendContributionPointer,
  validateFrontendPointerAtGenerateTime,
} from '@netscript/plugin/protocol';
import {
  deriveFrontendHandshakes,
  type FrontendHandshake,
  sortFrontendHandshakes,
} from './frontend-handshake-derivation.ts';

export { deriveFrontendHandshakes, sortFrontendHandshakes };
export type {
  FrontendHandshake,
  FrontendHandshakeDerivation,
} from './frontend-handshake-derivation.ts';

/** Raw installer manifest copy found in the project. */
export interface InstalledInstallerManifest {
  /** Absolute path of the `scaffold.plugin.json` copy. */
  readonly path: string;
  /** Parsed JSON value; validated by the caller. */
  readonly value: unknown;
}

/** A valid frontend pointer declared by an installed plugin. */
export interface DeclaredFrontendPointer {
  /** Published plugin package name. */
  readonly pluginName: string;
  /** Installer manifest copy that declared the pointer. */
  readonly manifestPath: string;
  /** Validated pointer. */
  readonly pointer: FrontendContributionPointer;
  /** Bare module specifier the pointer resolves to, such as `@acme/plugin-crons/frontend`. */
  readonly moduleSpecifier: string;
}

/** A frontend pointer that failed generate-time validation. */
export interface FrontendPointerProblem {
  /** Plugin that declared the pointer. */
  readonly pluginName: string;
  /** Installer manifest copy that declared the pointer. */
  readonly manifestPath: string;
  /** Failure summary naming the plugin. */
  readonly message: string;
  /** Individual validation issues. */
  readonly issues: readonly string[];
}

/** Valid pointers and validation problems found across installed manifests. */
export interface CollectedFrontendPointers {
  /** Valid pointers, sorted by plugin name. */
  readonly pointers: readonly DeclaredFrontendPointer[];
  /** Invalid pointers, sorted by plugin name. */
  readonly problems: readonly FrontendPointerProblem[];
}

/** Validate the frontend pointer of every installed manifest copy. */
export function collectFrontendPointers(
  manifests: readonly InstalledInstallerManifest[],
): CollectedFrontendPointers {
  const pointers: DeclaredFrontendPointer[] = [];
  const problems: FrontendPointerProblem[] = [];
  for (const manifest of manifests) {
    const pluginName = readPluginName(manifest);
    const result = validateFrontendPointerAtGenerateTime(manifest.value, pluginName);
    if (!result.ok) {
      problems.push({
        pluginName,
        manifestPath: manifest.path,
        message: result.error.message,
        issues: result.error.issues.map((issue) => `${issue.path}: ${issue.message}`),
      });
      continue;
    }
    if (!result.pointer) continue;
    pointers.push({
      pluginName,
      manifestPath: manifest.path,
      pointer: result.pointer,
      moduleSpecifier: frontendModuleSpecifier(pluginName, result.pointer),
    });
  }
  const byName = (left: { pluginName: string }, right: { pluginName: string }) =>
    compareCodeUnits(left.pluginName, right.pluginName);
  return { pointers: pointers.sort(byName), problems: problems.sort(byName) };
}

/** Bare module specifier for a pointer: the package name joined with its export subpath. */
export function frontendModuleSpecifier(
  pluginName: string,
  pointer: FrontendContributionPointer,
): string {
  return `${pluginName}${pointer.export.slice(1)}`;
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

/** Handshakes recorded for one plugin when plugin output was generated. */
export interface FrontendHandshakeCacheEntry {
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
  /** Entries keyed by plugin package name. */
  readonly plugins: Readonly<Record<string, FrontendHandshakeCacheEntry>>;
}

/** Render a cache with stable key order and a trailing newline. */
export function renderFrontendHandshakeCache(cache: FrontendHandshakeCache): string {
  const plugins = Object.fromEntries(
    Object.keys(cache.plugins).sort(compareCodeUnits).map((name) => {
      const entry = cache.plugins[name];
      return [name, {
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
    if (!isRecord(entry) || typeof entry.export !== 'string' || entry.framework !== 'fresh') {
      return undefined;
    }
    const derived = deriveFrontendHandshakes({
      default: Array.isArray(entry.handshakes)
        ? entry.handshakes.map((contract) => ({ contract }))
        : undefined,
    });
    if (!derived.ok) return undefined;
    plugins[name] = {
      export: entry.export,
      framework: entry.framework,
      handshakes: derived.handshakes,
    };
  }
  return { schemaVersion: FRONTEND_HANDSHAKE_CACHE_VERSION, plugins };
}

function readPluginName(manifest: InstalledInstallerManifest): string {
  const name = isRecord(manifest.value) ? manifest.value.name : undefined;
  return typeof name === 'string' && name.length > 0 ? name : basename(dirname(manifest.path));
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
