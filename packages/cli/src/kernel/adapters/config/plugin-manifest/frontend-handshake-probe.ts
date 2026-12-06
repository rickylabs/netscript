import { join } from '@std/path';
import type { ProcessPort, ProcessResult } from '../../../ports/process-port.ts';
import type {
  FrontendHandshakeProbeResult,
  FrontendModuleTarget,
} from '../../../application/plugin/frontend-handshake-sync.ts';
import {
  deriveFrontendHandshakes,
  type RejectedFrontendEnvelope,
} from '../../../application/plugin/frontend-handshake-derivation.ts';
import { readConsumerInspectionLock } from '../../runtime/process/frozen-plugin-inspection.ts';

const RESULT_PREFIX = 'NETSCRIPT_FRONTEND_HANDSHAKE=';
const RESULT_SCHEMA_VERSION = 2;
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_RESOLVE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_MESSAGE_LENGTH = 2_000;
const EMPTY_LOCK = '{\n  "version": "5"\n}\n';
const CAPACITY_EXCEEDED = 'Process output capacity exceeded.';
const DERIVATION = new URL(
  '../../../application/plugin/frontend-handshake-derivation.ts',
  import.meta.url,
).href;
/** Plain diagnostics: child errors are quoted into generation and doctor messages. */
const CHILD_ENV = { NO_COLOR: '1' } as const;

/**
 * Why a path cannot be granted in a Deno permission list, if it cannot. Deno splits such a list
 * on commas, so `--allow-read=/srv/pkg,/etc` would grant `/etc` as well.
 */
export function frontendReadPermissionIssue(path: string): string | undefined {
  return path.includes(',')
    ? `Cannot scope frontend module read permission to ${path}: Deno permission lists cannot ` +
      'contain a comma.'
    : undefined;
}

/**
 * Permission flags for the execution step. Nothing is granted except, for a local package, reads
 * of that package's own root: the generated entry imports only modules whose specifiers are
 * known before it runs, so loading the graph needs no permission, and module code that reads other
 * files or the environment, opens a socket, writes, spawns, or calls FFI or system APIs fails
 * instead. A read root that cannot be listed exactly throws.
 */
export function frontendProbePermissionFlags(readRoot?: string): readonly string[] {
  const issue = readRoot === undefined ? undefined : frontendReadPermissionIssue(readRoot);
  if (issue) throw new Error(issue);
  return [
    readRoot === undefined ? '--deny-read' : `--allow-read=${readRoot}`,
    '--deny-write',
    '--deny-net',
    '--deny-env',
    '--deny-run',
    '--deny-ffi',
    '--deny-sys',
    '--no-prompt',
  ];
}

/** Options for the bounded frontend handshake probe. */
export interface FrontendHandshakeProbeOptions {
  /** Execution-step timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** Dependency-resolution timeout in milliseconds. */
  readonly resolveTimeoutMs?: number;
  /**
   * `fetch` resolves the module graph before execution (generation); `cached-only` runs only
   * against already-cached modules and never touches the network (diagnosis).
   */
  readonly resolution?: 'fetch' | 'cached-only';
  /** Maximum captured bytes per output stream for each child. */
  readonly maxOutputBytes?: number;
  /** Deno executable used for the children. */
  readonly denoCommand?: string;
}

/**
 * Read a frontend module's handshakes in bounded child processes.
 *
 * Every child works on a scratch lock seeded from the consumer lock, so the consumer lock is never
 * written and its integrity hashes are always enforced. Only a project without a lock (a first
 * generation, or `"lock": false`) starts from an empty one; a consumer lock that cannot be read
 * safely, such as a linked path or an invalid configuration, fails the probe. Vendoring is always
 * off, so a package configuration's `"vendor": true` never writes a `vendor/` directory.
 *
 * - `fetch` (generation): a first child resolves the module graph into the scratch lock without
 *   executing module code; the second child then runs `--cached-only --frozen` against it.
 * - `cached-only` (diagnosis): no resolution child. The run is `--cached-only --frozen=false`, so
 *   graph entries the consumer lock does not list (the frontend module's own dependencies) are
 *   added to the scratch copy, while an uncached module still fails and a hash mismatch against
 *   the consumer lock still fails.
 *
 * The execution child runs a generated entry with every permission denied (a local package may
 * read its own root). The result is framed with a per-run nonce delivered on stdin, so plugin
 * output cannot be mistaken for it, and it is accepted only when the child exits with code 0.
 * See {@link renderProbeEntry} for how the entry keeps the nonce away from plugin code.
 */
export async function probeFrontendHandshakes(
  projectRoot: string,
  target: FrontendModuleTarget,
  process: ProcessPort,
  options: FrontendHandshakeProbeOptions = {},
): Promise<FrontendHandshakeProbeResult> {
  const deno = options.denoCommand ?? 'deno';
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const issue = target.readRoot === undefined
    ? undefined
    : frontendReadPermissionIssue(target.readRoot);
  if (issue) return failed(issue);
  let lock: Uint8Array;
  try {
    lock = await seedLock(projectRoot);
  } catch (error) {
    return failed(`The consumer lock cannot be read: ${describe(error)}`);
  }
  const scratch = await Deno.makeTempDir({ prefix: 'netscript-frontend-handshake-' });
  try {
    const lockPath = join(scratch, 'deno.lock');
    await Deno.writeFile(lockPath, lock, { createNew: true });
    const entryPath = join(scratch, 'probe-entry.js');
    await Deno.writeTextFile(entryPath, renderProbeEntry(target.specifier), { createNew: true });
    const config = target.configPath ? ['--config', target.configPath] : ['--no-config'];
    const graph = ['--lock=' + lockPath, '--node-modules-dir=none', '--vendor=false', ...config];

    const fetch = (options.resolution ?? 'fetch') === 'fetch';
    if (fetch) {
      const resolveTimeoutMs = options.resolveTimeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
      const resolved = await process.exec(deno, ['cache', ...graph, entryPath], {
        cwd: scratch,
        env: CHILD_ENV,
        timeoutMs: resolveTimeoutMs,
        maxOutputBytes,
      });
      if (resolved.timedOut) {
        return failed(`Resolving the module graph timed out after ${resolveTimeoutMs} ms.`);
      }
      if (resolved.code !== 0) {
        return failed(`Could not resolve the module graph: ${describeFailure(resolved)}`);
      }
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const nonce = createNonce();
    const result = await process.exec(deno, [
      'run',
      '--no-check',
      '--cached-only',
      fetch ? '--frozen' : '--frozen=false',
      ...graph,
      ...frontendProbePermissionFlags(target.readRoot),
      entryPath,
    ], { cwd: scratch, env: CHILD_ENV, timeoutMs, maxOutputBytes, stdin: `${nonce}\n` });
    if (result.timedOut) return failed(`Timed out after ${timeoutMs} ms.`);
    return interpretProbeResult(result, nonce);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

/**
 * Render the generated probe entry, the only module that evaluates before plugin code.
 *
 * The entry has no static imports, so its body runs first. It captures every builtin the result
 * path uses, reads and checks the nonce, and closes stdin before it loads anything else. Only then
 * does it import the derivation module and the frontend module, both through specifiers fixed in
 * the source, so `deno cache` resolves them and loading them needs no permission. The payload is
 * serialized before the nonce is joined to it, and the framed line is encoded and written only
 * through the captured builtins, so plugin code that patches prototypes or globals never receives
 * the nonce.
 *
 * A local package configuration's import map applies to the derivation import too. A module it
 * substitutes runs after stdin is closed, so it has no more authority than the package's own
 * default export, and the parent re-validates every payload.
 */
export function renderProbeEntry(moduleSpecifier: string): string {
  return `// Generated frontend handshake probe entry. Plugin code runs only after this preamble.
const encoder = new TextEncoder();
const encode = encoder.encode.bind(encoder);
const decoder = new TextDecoder();
const decode = decoder.decode.bind(decoder);
const stdin = Deno.stdin;
const write = Deno.stdout.writeSync.bind(Deno.stdout);
const exit = Deno.exit;
const stringify = JSON.stringify;
const Bytes = Uint8Array;
const typedArray = Object.getPrototypeOf(Bytes.prototype);
const getter = (key) =>
  Function.prototype.call.bind(Object.getOwnPropertyDescriptor(typedArray, key).get);
const lengthOf = getter('length');
const bufferOf = getter('buffer');
const offsetOf = getter('byteOffset');

const nonce = readNonce();
if (!/^[0-9a-f]{32}$/.test(nonce)) exit(70);

const { deriveFrontendHandshakes } = await import(${JSON.stringify(DERIVATION)});
const frontendModule = await import(${JSON.stringify(moduleSpecifier)});
const derived = deriveFrontendHandshakes(frontendModule);
const ok = derived.ok === true;
let body;
try {
  body = stringify(ok
    ? { schemaVersion: ${RESULT_SCHEMA_VERSION}, status: 'derived', handshakes: derived.handshakes, rejected: derived.rejected }
    : { schemaVersion: ${RESULT_SCHEMA_VERSION}, status: 'failed', message: derived.message });
} catch {
  body = undefined;
}
if (typeof body !== 'string') exit(73);
const bytes = encode('\\n' + ${JSON.stringify(RESULT_PREFIX)} + nonce + '=' + body + '\\n');
// No destructuring or prototype lookups from here on: plugin code may have replaced them.
const total = lengthOf(bytes);
const buffer = bufferOf(bytes);
const start = offsetOf(bytes);
let offset = 0;
while (offset < total) offset += write(new Bytes(buffer, start + offset, total - offset));
exit(ok ? 0 : 72);

function readNonce() {
  const chunk = new Bytes(128);
  let length = 0;
  try {
    while (length < chunk.length) {
      const read = stdin.readSync(chunk.subarray(length));
      if (read === null) break;
      length += read;
      if (chunk.subarray(0, length).includes(10)) break;
    }
  } finally {
    try {
      stdin.close();
    } catch {
      // Already closed.
    }
  }
  return decode(chunk.subarray(0, length)).trim();
}
`;
}

/**
 * Interpret the execution child's output. Only the line framed with this run's nonce counts, a
 * `derived` result requires exit code 0, and output beyond the cap is a failure.
 */
export function interpretProbeResult(
  result: ProcessResult,
  nonce: string,
): FrontendHandshakeProbeResult {
  if (result.code !== 0 && result.stderr === CAPACITY_EXCEEDED) {
    return failed('The frontend module wrote more output than the probe allows.');
  }
  const framed = readFramedPayload(result.stdout, nonce);
  if (!framed) {
    return failed(`The frontend module did not load: ${describeFailure(result)}`);
  }
  if (framed.status === 'derived' && result.code !== 0) {
    return failed(`The probe exited with code ${result.code} after reporting handshakes.`);
  }
  return framed;
}

function readFramedPayload(
  stdout: string,
  nonce: string,
): FrontendHandshakeProbeResult | undefined {
  const prefix = `${RESULT_PREFIX}${nonce}=`;
  const line = stdout.split('\n').findLast((candidate) => candidate.startsWith(prefix));
  if (!line) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line.slice(prefix.length));
  } catch {
    return failed('Probe result is not valid JSON.');
  }
  if (!isRecord(value) || value.schemaVersion !== RESULT_SCHEMA_VERSION) {
    return failed('Probe result has an unsupported schema version.');
  }
  if (value.status === 'failed') {
    return failed(typeof value.message === 'string' ? value.message : 'Probe failed.');
  }
  if (value.status !== 'derived' || !Array.isArray(value.handshakes)) {
    return failed('Probe result has an unsupported status.');
  }
  const rejected = readRejected(value.rejected);
  if (!rejected) return failed('Probe result is malformed.');
  if (value.handshakes.length === 0) {
    // A derivation always yields at least one handshake or one rejected envelope.
    return rejected.length > 0
      ? { status: 'derived', handshakes: [], rejected }
      : failed('Probe result is malformed.');
  }
  const derived = deriveFrontendHandshakes({
    default: value.handshakes.map((contract) => ({ contract })),
  });
  if (!derived.ok || derived.rejected.length > 0) return failed('Probe result is malformed.');
  return { status: 'derived', handshakes: derived.handshakes, rejected };
}

function readRejected(value: unknown): readonly RejectedFrontendEnvelope[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rejected: RejectedFrontendEnvelope[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) || !Number.isInteger(entry.index) || (entry.index as number) < 0 ||
      typeof entry.message !== 'string' ||
      (entry.family !== null && typeof entry.family !== 'string')
    ) return undefined;
    rejected.push({ index: entry.index as number, family: entry.family, message: entry.message });
  }
  return rejected;
}

async function seedLock(projectRoot: string): Promise<Uint8Array> {
  const lock = await readConsumerInspectionLock(projectRoot);
  // Deno uses no lock without a project configuration or with `"lock": false`.
  return lock.status === 'present' ? lock.bytes : new TextEncoder().encode(EMPTY_LOCK);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeFailure(result: ProcessResult): string {
  const text = result.stderr.trim() || result.stdout.trim() ||
    `exited with code ${result.code} and no output`;
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text;
}

function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function failed(message: string): FrontendHandshakeProbeResult {
  return { status: 'failed', message };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
