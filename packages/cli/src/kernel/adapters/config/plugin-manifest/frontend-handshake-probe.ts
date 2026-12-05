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
const RUNNER = new URL('./frontend-handshake-probe-runner.ts', import.meta.url).href;
/** Plain diagnostics: child errors are quoted into generation and doctor messages. */
const CHILD_ENV = { NO_COLOR: '1' } as const;

/**
 * Permission flags for the execution step. Nothing is granted except, for a local package, reads
 * of that package's own root: the generated entry imports the frontend module statically, so
 * loading its graph needs no permission, and module code that reads other files or the
 * environment, opens a socket, writes, spawns, or calls FFI or system APIs fails instead.
 */
export function frontendProbePermissionFlags(readRoot?: string): readonly string[] {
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
  /** Runner module override for contract tests. */
  readonly runnerSpecifier?: string;
}

/**
 * Read a frontend module's handshakes in bounded child processes.
 *
 * Every child works on a scratch lock seeded from the consumer lock, when one exists, so the
 * consumer lock is never written and its integrity hashes are always enforced.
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
 */
export async function probeFrontendHandshakes(
  projectRoot: string,
  target: FrontendModuleTarget,
  process: ProcessPort,
  options: FrontendHandshakeProbeOptions = {},
): Promise<FrontendHandshakeProbeResult> {
  const deno = options.denoCommand ?? 'deno';
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const scratch = await Deno.makeTempDir({ prefix: 'netscript-frontend-handshake-' });
  try {
    const lockPath = join(scratch, 'deno.lock');
    await Deno.writeFile(lockPath, await seedLock(projectRoot), { createNew: true });
    const entryPath = join(scratch, 'probe-entry.ts');
    await Deno.writeTextFile(
      entryPath,
      renderProbeEntry(options.runnerSpecifier ?? RUNNER, target.specifier),
      { createNew: true },
    );
    const config = target.configPath ? ['--config', target.configPath] : ['--no-config'];
    const graph = ['--lock=' + lockPath, '--node-modules-dir=none', ...config];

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

/** Render the generated probe entry: the runner first, then the frontend module, both static. */
export function renderProbeEntry(runnerSpecifier: string, moduleSpecifier: string): string {
  return [
    `import { reportFrontendHandshakes } from ${JSON.stringify(runnerSpecifier)};`,
    `import * as frontendModule from ${JSON.stringify(moduleSpecifier)};`,
    'reportFrontendHandshakes(frontendModule);',
    '',
  ].join('\n');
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
  const derived = deriveFrontendHandshakes({
    default: value.handshakes.map((contract) => ({ contract })),
  });
  const rejected = readRejected(value.rejected);
  if (value.handshakes.length === 0 && rejected) {
    return { status: 'derived', handshakes: [], rejected };
  }
  if (!derived.ok || derived.rejected.length > 0 || !rejected) {
    return failed('Probe result is malformed.');
  }
  return { status: 'derived', handshakes: derived.handshakes, rejected };
}

function readRejected(value: unknown): readonly RejectedFrontendEnvelope[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rejected: RejectedFrontendEnvelope[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) || typeof entry.index !== 'number' || typeof entry.message !== 'string' ||
      (entry.family !== null && typeof entry.family !== 'string')
    ) return undefined;
    rejected.push({ index: entry.index, family: entry.family, message: entry.message });
  }
  return rejected;
}

async function seedLock(projectRoot: string): Promise<Uint8Array> {
  try {
    return await readConsumerInspectionLock(projectRoot);
  } catch {
    // No usable consumer lock yet (a first generation): resolve into an empty scratch lock.
    return new TextEncoder().encode(EMPTY_LOCK);
  }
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
