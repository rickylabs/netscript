/**
 * Shared out-of-process envelope loader (RFC 0005 §9 INV-9).
 *
 * Reuses `#2834`'s installation-record module resolution and permission-denied nonce-framed
 * subprocess discipline so neither the `app` emitter nor the `devtools` emitter executes
 * contributor code in the CLI host process.
 *
 * @module
 */

import { join } from '@std/path';
import type { ContributionIdentity } from '@netscript/devtools-core';
import type { ProcessPort, ProcessResult } from '../../../../kernel/ports/process-port.ts';
import { createPathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import { collectFrontendPointers } from '../../../../kernel/application/plugin/frontend-handshake.ts';
import type { FrontendModuleTarget } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { readInstalledInstallerManifests } from '../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import { resolveInstalledFrontendModule } from '../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import {
  frontendProbePermissionFlags,
  frontendReadPermissionIssue,
} from '../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { readConsumerInspectionLock } from '../../../../kernel/adapters/runtime/process/frozen-plugin-inspection.ts';
import type {
  DiscoveredFrontendEnvelopes,
  EnvelopeDiscoveryDependencies,
  LoadedPluginEnvelopes,
} from './contracts.ts';

export { resolvePluginSubpathSpecifier } from './subpath-resolver.ts';

const RESULT_PREFIX = 'NETSCRIPT_FRONTEND_ENVELOPES=';
const RESULT_SCHEMA_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RESOLVE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 2_000;
const EMPTY_LOCK = '{\n  "version": "5"\n}\n';
const CHILD_ENV = { NO_COLOR: '1' } as const;

/**
 * Discover every installed plugin's frontend envelopes out-of-process.
 *
 * Reads installed `scaffold.plugin.json` manifests, validates pointers and installation records,
 * resolves each `./frontend` module through its host installation record, and loads the exported
 * envelopes in a bounded, permission-denied child Deno process.
 */
export async function discoverInstalledFrontendEnvelopes(
  projectRoot: string,
  dependencies: EnvelopeDiscoveryDependencies,
): Promise<DiscoveredFrontendEnvelopes> {
  const project = await createPathContainment(projectRoot, { fs: dependencies.fs });
  const manifests = await (dependencies.readInstalledManifests ??
    ((root: string) => readInstalledInstallerManifests(root, dependencies.fs)))(
      project.root.physicalPath,
    );
  const { pointers, problems } = collectFrontendPointers(manifests);
  const plugins: LoadedPluginEnvelopes[] = [];
  const probeFailures: {
    readonly installationId: string;
    readonly packageName: string;
    readonly message: string;
  }[] = [];

  for (const declared of pointers) {
    const target = await resolveInstalledFrontendModule(project.root.physicalPath, declared);
    if ('error' in target) {
      probeFailures.push({
        installationId: declared.installationId,
        packageName: declared.packageName,
        message: `frontend export ${declared.pointer.export}: ${target.error}`,
      });
      continue;
    }
    const probed = await probeEnvelopesOutOfProcess(
      project.root.physicalPath,
      target,
      dependencies.process,
      dependencies.denoCommand,
    );
    if (!probed.ok) {
      probeFailures.push({
        installationId: declared.installationId,
        packageName: declared.packageName,
        message: `frontend export ${declared.pointer.export}: ${probed.message}`,
      });
      continue;
    }
    const firstKind = readPluginKind(probed.envelopes) ?? declared.installation.installationId;
    const identity: ContributionIdentity = {
      packageName: declared.packageName,
      pluginKind: firstKind,
      installationId: declared.installation.installationId,
      mountId: declared.installation.mountId,
    };
    plugins.push({
      identity,
      declared,
      entrypointSpecifier: target.specifier,
      envelopes: probed.envelopes,
    });
  }

  return {
    plugins: plugins.sort((left, right) =>
      compareCodeUnits(left.identity.installationId, right.identity.installationId)
    ),
    pointerProblems: problems,
    probeFailures,
  };
}

async function probeEnvelopesOutOfProcess(
  projectRoot: string,
  target: FrontendModuleTarget,
  process: ProcessPort,
  denoCommand?: string,
): Promise<
  { readonly ok: true; readonly envelopes: readonly unknown[] } | {
    readonly ok: false;
    readonly message: string;
  }
> {
  const deno = denoCommand ?? Deno.execPath();
  const issue = target.readRoot === undefined
    ? undefined
    : frontendReadPermissionIssue(target.readRoot);
  if (issue) return { ok: false, message: issue };
  let lock: Uint8Array;
  try {
    const current = await readConsumerInspectionLock(projectRoot);
    lock = current.status === 'present' ? current.bytes : new TextEncoder().encode(EMPTY_LOCK);
  } catch (error) {
    return { ok: false, message: `The consumer lock cannot be read: ${describe(error)}` };
  }
  const scratch = await Deno.makeTempDir({ prefix: 'netscript-frontend-envelopes-' });
  try {
    const lockPath = join(scratch, 'deno.lock');
    await Deno.writeFile(lockPath, lock, { createNew: true });
    const entryPath = join(scratch, 'envelope-probe-entry.js');
    await Deno.writeTextFile(entryPath, renderEnvelopeProbeEntry(target.specifier), {
      createNew: true,
    });
    const config = target.configPath ? ['--config', target.configPath] : ['--no-config'];
    const graph = [`--lock=${lockPath}`, '--node-modules-dir=none', '--vendor=false', ...config];

    const resolved = await process.exec(deno, ['cache', ...graph, entryPath], {
      cwd: scratch,
      env: CHILD_ENV,
      timeoutMs: DEFAULT_RESOLVE_TIMEOUT_MS,
      maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
    });
    if (resolved.timedOut) {
      return {
        ok: false,
        message: `Resolving the module graph timed out after ${DEFAULT_RESOLVE_TIMEOUT_MS} ms.`,
      };
    }
    if (resolved.code !== 0) {
      return {
        ok: false,
        message: `Could not resolve the module graph: ${describeFailure(resolved)}`,
      };
    }

    const nonce = createNonce();
    const result = await process.exec(
      deno,
      [
        'run',
        '--no-check',
        '--cached-only',
        '--frozen',
        ...graph,
        ...frontendProbePermissionFlags(target.readRoot),
        entryPath,
      ],
      {
        cwd: scratch,
        env: CHILD_ENV,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
        stdin: `${nonce}\n`,
      },
    );
    if (result.timedOut) {
      return { ok: false, message: `Envelope probe timed out after ${DEFAULT_TIMEOUT_MS} ms.` };
    }
    return interpretEnvelopeProbe(result, nonce);
  } finally {
    await Deno.remove(scratch, { recursive: true }).catch(() => undefined);
  }
}

function renderEnvelopeProbeEntry(moduleSpecifier: string): string {
  return `// Generated frontend envelope probe entry. Plugin code runs only after this preamble.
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

const mod = await import(${JSON.stringify(moduleSpecifier)});
let payload;
if (!mod || typeof mod !== 'object' || !Object.hasOwn(mod, 'default')) {
  payload = { schemaVersion: ${RESULT_SCHEMA_VERSION}, status: 'failed', message: 'The frontend module has no default export.' };
} else {
  const exported = mod.default;
  const list = Array.isArray(exported) ? exported : [exported];
  if (list.length === 0) {
    payload = { schemaVersion: ${RESULT_SCHEMA_VERSION}, status: 'failed', message: 'The frontend module exports an empty envelope list.' };
  } else {
    payload = { schemaVersion: ${RESULT_SCHEMA_VERSION}, status: 'ok', envelopes: list.map(sanitize) };
  }
}
let body;
try {
  body = stringify(payload);
} catch {
  body = undefined;
}
if (typeof body !== 'string') exit(73);
const bytes = encode('\\n' + ${JSON.stringify(RESULT_PREFIX)} + nonce + '=' + body + '\\n');
const total = lengthOf(bytes);
const buffer = bufferOf(bytes);
const start = offsetOf(bytes);
let offset = 0;
while (offset < total) offset += write(new Bytes(buffer, start + offset, total - offset));
exit(payload.status === 'ok' ? 0 : 72);

function sanitize(value) {
  if (value === null || value === undefined) return value;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return value;
  if (kind === 'number') return Number.isFinite(value) ? value : { __nsNonFiniteNumber: String(value) };
  if (kind === 'function' || kind === 'symbol' || kind === 'bigint') return undefined;
  if (Array.isArray(value)) return value.map(sanitize);
  if (typeof value === 'object') {
    const std = Object.getOwnPropertyDescriptor(value, '~standard');
    if (std && 'value' in std && std.value && typeof std.value === 'object') {
      const vendor = typeof std.value.vendor === 'string' ? std.value.vendor : 'unknown';
      const version = typeof std.value.version === 'number' ? std.value.version : 1;
      return { '~standard': { vendor, version } };
    }
    const out = {};
    for (const key of Object.keys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc || !('value' in desc)) continue;
      const sanitized = sanitize(desc.value);
      if (sanitized !== undefined) out[key] = sanitized;
    }
    return out;
  }
  return undefined;
}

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
    try { stdin.close(); } catch { /* already closed */ }
  }
  return decode(chunk.subarray(0, length)).trim();
}
`;
}

function interpretEnvelopeProbe(
  result: ProcessResult,
  nonce: string,
): { readonly ok: true; readonly envelopes: readonly unknown[] } | {
  readonly ok: false;
  readonly message: string;
} {
  const prefix = `${RESULT_PREFIX}${nonce}=`;
  const line = result.stdout.split('\n').findLast((candidate) => candidate.startsWith(prefix));
  if (!line) {
    return { ok: false, message: `The frontend module did not load: ${describeFailure(result)}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(prefix.length));
  } catch {
    return { ok: false, message: 'Envelope probe output is not valid JSON.' };
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== RESULT_SCHEMA_VERSION) {
    return { ok: false, message: 'Envelope probe output has an unsupported schema version.' };
  }
  if (parsed.status === 'failed') {
    return {
      ok: false,
      message: typeof parsed.message === 'string' ? parsed.message : 'Envelope probe failed.',
    };
  }
  if (parsed.status !== 'ok' || !Array.isArray(parsed.envelopes) || result.code !== 0) {
    return { ok: false, message: `Envelope probe failed with exit code ${result.code}.` };
  }
  return { ok: true, envelopes: parsed.envelopes };
}

function readPluginKind(envelopes: readonly unknown[]): string | undefined {
  for (const envelope of envelopes) {
    if (isRecord(envelope) && typeof envelope.pluginKind === 'string' && envelope.pluginKind) {
      return envelope.pluginKind;
    }
  }
  return undefined;
}

function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function describeFailure(result: ProcessResult): string {
  const text = result.stderr.trim() || result.stdout.trim() ||
    `exited with code ${result.code} and no output`;
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
