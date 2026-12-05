import { join } from '@std/path';
import type { ProcessPort } from '../../../ports/process-port.ts';
import type { FrontendHandshakeProbeResult } from '../../../application/plugin/frontend-handshake-sync.ts';
import { deriveFrontendHandshakes } from '../../../application/plugin/frontend-handshake-derivation.ts';
import { readConsumerInspectionLock } from '../../runtime/process/frozen-plugin-inspection.ts';

const PROBE_RESULT_PREFIX = 'NETSCRIPT_FRONTEND_HANDSHAKE_PROBE=';
const PROBE_SCHEMA_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 5_000;
const CHILD_PROBE = new URL('./frontend-handshake-probe-child.ts', import.meta.url).href;

/** Options for the bounded frontend handshake probe. */
export interface FrontendHandshakeProbeOptions {
  /** Child process timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** Deno executable used for the child. */
  readonly denoCommand?: string;
  /** Child module override for contract tests. */
  readonly childSpecifier?: string;
}

/**
 * Read a frontend module's handshakes in a bounded child process.
 *
 * The child runs against a frozen scratch copy of the consumer lock, cannot write or spawn, and
 * reports only the `(family, major)` pairs of the module's default-exported envelopes.
 */
export async function probeFrontendHandshakes(
  projectRoot: string,
  moduleSpecifier: string,
  process: ProcessPort,
  options: FrontendHandshakeProbeOptions = {},
): Promise<FrontendHandshakeProbeResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let lockBytes: Uint8Array;
  try {
    lockBytes = await readConsumerInspectionLock(projectRoot);
  } catch (error) {
    return {
      status: 'failed',
      message: `Inspection preparation failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
  const scratch = await Deno.makeTempDir({ prefix: 'netscript-frontend-handshake-' });
  try {
    const lockPath = join(scratch, 'deno.lock');
    await Deno.writeFile(lockPath, lockBytes, { createNew: true });
    const args = [
      'run',
      '--no-check',
      `--lock=${lockPath}`,
      '--frozen',
      '--node-modules-dir=none',
      '--allow-read',
      '--allow-env',
      '--allow-net',
      '--deny-write',
      '--deny-run',
      '--no-prompt',
    ];
    const denoConfig = join(projectRoot, 'deno.json');
    if (await isFile(denoConfig)) args.push('--config', denoConfig);
    args.push(options.childSpecifier ?? CHILD_PROBE, moduleSpecifier);

    const result = await process.exec(options.denoCommand ?? 'deno', args, {
      cwd: projectRoot,
      timeoutMs,
    });
    if (result.timedOut) {
      return { status: 'failed', message: `Timed out after ${timeoutMs} ms.` };
    }
    const payload = readProbePayload(result.stdout);
    if (payload) return payload;
    return {
      status: 'failed',
      message: result.stderr.trim() || result.stdout.trim() ||
        `Probe exited with code ${result.code} and no payload.`,
    };
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

/** Parse the child's result line without trusting values produced by imported plugin code. */
export function readProbePayload(stdout: string): FrontendHandshakeProbeResult | undefined {
  const line = stdout.split('\n').findLast((candidate) =>
    candidate.startsWith(PROBE_RESULT_PREFIX)
  );
  if (!line) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line.slice(PROBE_RESULT_PREFIX.length));
  } catch {
    return { status: 'failed', message: 'Probe payload is not valid JSON.' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 'failed', message: 'Probe payload is not an object.' };
  }
  if (Reflect.get(value, 'schemaVersion') !== PROBE_SCHEMA_VERSION) {
    return { status: 'failed', message: 'Probe payload has an unsupported schema version.' };
  }
  const status = Reflect.get(value, 'status');
  if (status === 'failed') {
    const message = Reflect.get(value, 'message');
    return {
      status: 'failed',
      message: typeof message === 'string' ? message : 'Probe failed without a message.',
    };
  }
  if (status !== 'derived') {
    return { status: 'failed', message: 'Probe payload has an unsupported status.' };
  }
  const handshakes = Reflect.get(value, 'handshakes');
  const derived = deriveFrontendHandshakes({
    default: Array.isArray(handshakes) ? handshakes.map((contract) => ({ contract })) : undefined,
  });
  return derived.ok
    ? { status: 'derived', handshakes: derived.handshakes }
    : { status: 'failed', message: `Probe payload is malformed: ${derived.message}` };
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isFile;
  } catch {
    return false;
  }
}
