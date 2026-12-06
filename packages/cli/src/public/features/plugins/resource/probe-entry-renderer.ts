/**
 * Hardened child entry renderer for the read-only plugin resource probe.
 *
 * Captures builtins and consumes the per-run stdin nonce before importing any plugin code,
 * then writes one nonce-framed JSON line describing either one requested resource emission
 * or every `target: 'frontend'` starter emission declared by the plugin.
 *
 * @module
 */

import type { AppTarget } from '@netscript/plugin/protocol';

/** Prefix emitted on stdout before the nonce-framed JSON payload. */
export const RESOURCE_PROBE_RESULT_PREFIX = 'NETSCRIPT_PLUGIN_RESOURCE=';

/** Schema version for the resource probe payload. */
export const RESOURCE_PROBE_SCHEMA_VERSION = 1;

/** Inputs used to render one hardened resource probe entry script. */
export type RenderResourceProbeEntryOptions =
  | {
    readonly mode?: 'single';
    /** Resolved specifier for the plugin's `./adapter` module. */
    readonly adapterSpecifier: string;
    /** Optional resolved specifier for the plugin's `./contracts` module. */
    readonly contractsSpecifier?: string;
    /** Resource name to invoke on the plugin adapter. */
    readonly resourceName: string;
    /** Target frontend application passed to the scaffolder. */
    readonly target: AppTarget;
    /** Extra positional arguments forwarded to `parseInput`. */
    readonly args: readonly string[];
    /** Installed version recorded by the host. */
    readonly installedVersion: string;
  }
  | {
    readonly mode: 'all-frontend';
    /** Resolved specifier for the plugin's `./adapter` module. */
    readonly adapterSpecifier: string;
    /** Optional resolved specifier for the plugin's `./contracts` module. */
    readonly contractsSpecifier?: string;
    /** Target frontend application passed to each frontend starter scaffolder. */
    readonly target: AppTarget;
    /** Installed version recorded by the host. */
    readonly installedVersion: string;
  };

/** Render the isolated probe entry executed in a zero-write child Deno process. */
export function renderResourceProbeEntry(options: RenderResourceProbeEntryOptions): string {
  const contractsImport = options.contractsSpecifier
    ? `const contractsModule = await import(${JSON.stringify(options.contractsSpecifier)});`
    : 'const contractsModule = null;';

  const invocationBody = options.mode === 'all-frontend'
    ? renderAllFrontendBody(options.target, options.installedVersion)
    : renderSingleResourceBody(
      options.resourceName,
      options.target,
      options.args,
      options.installedVersion,
    );

  return `// Generated read-only plugin resource probe. Plugin code runs only after this preamble.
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

let payload;
let ok = false;
try {
  const adapterModule = await import(${JSON.stringify(options.adapterSpecifier)});
  ${contractsImport}
  const plugin = findAdapterPlugin(adapterModule);
  if (!plugin) {
    payload = {
      schemaVersion: ${RESOURCE_PROBE_SCHEMA_VERSION},
      status: 'failed',
      message: 'Adapter module does not export a NetScriptPlugin contract object.',
    };
  } else {
    const resources = Array.isArray(plugin.resources) ? plugin.resources : [];
    const declaredProcedures = Array.isArray(plugin.exposedProcedures)
      ? plugin.exposedProcedures.filter((name) => typeof name === 'string')
      : [];
    const exposedProcedures = declaredProcedures.length > 0
      ? declaredProcedures
      : collectContractProcedures(contractsModule);
    const version =
      typeof plugin.info?.version === 'string' && plugin.info.version.trim().length > 0
        ? plugin.info.version.trim()
        : ${JSON.stringify(options.installedVersion)};
${invocationBody}
  }
} catch (error) {
  payload = {
    schemaVersion: ${RESOURCE_PROBE_SCHEMA_VERSION},
    status: 'failed',
    message: error instanceof Error ? error.message : String(error),
  };
}

let body;
try {
  body = stringify(payload);
} catch {
  body = undefined;
}
if (typeof body !== 'string') exit(73);
const bytes = encode('\\n' + ${
    JSON.stringify(RESOURCE_PROBE_RESULT_PREFIX)
  } + nonce + '=' + body + '\\n');
const total = lengthOf(bytes);
const buffer = bufferOf(bytes);
const start = offsetOf(bytes);
let offset = 0;
while (offset < total) offset += write(new Bytes(buffer, start + offset, total - offset));
exit(ok ? 0 : 72);

async function emitResource(plugin, resource, target, args, exposedProcedures, version) {
  const cliArgs = {
    command: 'add',
    values: [String(resource.name), ...args],
    flags: { app: target.app, framework: target.framework },
  };
  let input;
  if (typeof resource.parseInput === 'function') {
    input = await resource.parseInput(cliArgs);
  } else if (resource.defaultInput !== undefined) {
    input = resource.defaultInput;
  } else {
    throw new TypeError('Resource "' + resource.name + '" requires parseInput or defaultInput.');
  }
  const emitted = resource.scaffolder.emit(input, { target });
  const artifacts = Array.isArray(emitted)
    ? emitted.map((artifact) => ({
      path: String(artifact.path),
      body: { kind: 'text', text: String(artifact.body.text) },
      ...(artifact.databaseMigration === true ? { databaseMigration: true } : {}),
    }))
    : [];
  const requiredProcedures = Array.isArray(resource.requiredProcedures)
    ? resource.requiredProcedures.filter((name) => typeof name === 'string')
    : [];
  return {
    pluginName: String(plugin.name),
    pluginKind: String(plugin.kind),
    pluginVersion: version,
    resourceName: String(resource.name),
    ...(resource.target === 'frontend' ? { resourceTarget: 'frontend' } : {}),
    requiredProcedures,
    exposedProcedures,
    artifacts,
  };
}

function findAdapterPlugin(mod) {
  const candidates = [];
  if (mod && typeof mod === 'object') {
    if ('default' in mod) candidates.push(mod.default);
    for (const key of Object.keys(mod)) {
      if (key !== 'default') candidates.push(mod[key]);
    }
  }
  return candidates.find((candidate) =>
    candidate !== null &&
    typeof candidate === 'object' &&
    typeof candidate.name === 'string' &&
    typeof candidate.kind === 'string' &&
    candidate.install !== null &&
    typeof candidate.install === 'object'
  );
}

function collectContractProcedures(mod) {
  if (!mod || typeof mod !== 'object') return [];
  const names = new Set();
  const visited = new Set();
  const MAX_DEPTH = 8;

  function walkRouter(node, prefix, depth) {
    if (!node || typeof node !== 'object' || Array.isArray(node) || depth > MAX_DEPTH) return;
    if (visited.has(node)) return;
    visited.add(node);
    for (const [key, member] of Object.entries(node)) {
      if (!member || typeof member !== 'object' || Array.isArray(member)) continue;
      const fullName = prefix ? prefix + '.' + key : key;
      if ('~orpc' in member) {
        names.add(fullName);
      } else {
        walkRouter(member, fullName, depth + 1);
      }
    }
  }

  for (const value of Object.values(mod)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    if ('~orpc' in value) continue;
    walkRouter(value, '', 0);
  }
  return [...names].sort();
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

function renderSingleResourceBody(
  resourceName: string,
  target: AppTarget,
  args: readonly string[],
  _installedVersion: string,
): string {
  return `    const resource = resources.find((item) => item && typeof item === 'object' && item.name === ${
    JSON.stringify(resourceName)
  });
    if (!resource) {
      const available = resources
        .map((item) => (item && typeof item.name === 'string' ? item.name : null))
        .filter(Boolean);
      payload = {
        schemaVersion: ${RESOURCE_PROBE_SCHEMA_VERSION},
        status: 'failed',
        message: 'Unknown resource ' + ${JSON.stringify(resourceName)} +
          ' on ' + plugin.name + '. Available resources: ' +
          (available.length ? available.join(', ') : '(none)') + '.',
      };
    } else {
      const emission = await emitResource(
        plugin,
        resource,
        ${JSON.stringify(target)},
        ${JSON.stringify(args)},
        exposedProcedures,
        version,
      );
      payload = {
        schemaVersion: ${RESOURCE_PROBE_SCHEMA_VERSION},
        status: 'ok',
        emission,
      };
      ok = true;
    }`;
}

function renderAllFrontendBody(target: AppTarget, _installedVersion: string): string {
  return `    const frontendResources = resources.filter(
      (item) => item && typeof item === 'object' && item.target === 'frontend',
    );
    const emissions = [];
    for (const resource of frontendResources) {
      try {
        emissions.push(
          await emitResource(
            plugin,
            resource,
            ${JSON.stringify(target)},
            [],
            exposedProcedures,
            version,
          ),
        );
      } catch {
        // Resources that require positional user arguments cannot be synthesized during update.
      }
    }
    payload = {
      schemaVersion: ${RESOURCE_PROBE_SCHEMA_VERSION},
      status: 'ok',
      emissions,
    };
    ok = true;`;
}
