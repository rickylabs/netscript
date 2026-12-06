/**
 * Scoped, zero-write out-of-process probe for invoking an installed plugin's resource scaffolder
 * and inspecting its exposed contract procedures.
 *
 * Reuses the installation record, package-root containment resolver, consumer lock seeding,
 * permission denial, and nonce-framed stdout protocol established for frontend module probes.
 *
 * @module
 */

import { join } from '@std/path';
import type { ScaffoldArtifact } from '@netscript/plugin/adapter';
import { createPathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import {
  installationSource,
  parsePluginInstallationRecord,
  type PluginInstallationRecord,
} from '../../../../kernel/application/plugin/plugin-installation-record.ts';
import { readInstalledInstallerManifests } from '../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import {
  frontendProbePermissionFlags,
  frontendReadPermissionIssue,
} from '../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import { readConsumerInspectionLock } from '../../../../kernel/adapters/runtime/process/frozen-plugin-inspection.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort, ProcessResult } from '../../../../kernel/ports/process-port.ts';
import { isPlainRecord } from '../../generate/replace-set/replace-set-fs.ts';
import { resolvePluginSubpathSpecifier } from '../../generate/replace-set/subpath-resolver.ts';
import type {
  PluginFrontendStartersProbePort,
  PluginResourceProbePort,
  ProbedPluginResourceEmission,
  ProbePluginFrontendStartersRequest,
  ProbePluginResourceRequest,
} from './contracts.ts';
import {
  renderResourceProbeEntry,
  type RenderResourceProbeEntryOptions,
  RESOURCE_PROBE_RESULT_PREFIX,
  RESOURCE_PROBE_SCHEMA_VERSION,
} from './probe-entry-renderer.ts';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RESOLVE_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 2_000;
const EMPTY_LOCK = '{\n  "version": "5"\n}\n';
const CHILD_ENV = { NO_COLOR: '1' } as const;

/** Dependencies for {@link createPluginResourceProbe} and {@link createPluginFrontendStartersProbe}. */
export interface PluginResourceProbeDependencies {
  readonly fs: FileSystemPort;
  readonly process: ProcessPort;
  readonly denoCommand?: string;
  readonly timeoutMs?: number;
}

interface MatchedInstalledPlugin {
  readonly installation: PluginInstallationRecord;
  readonly manifestPath: string;
}

interface ResolvedPluginProbeContext {
  readonly projectRoot: string;
  readonly adapterSpecifier: string;
  readonly contractsSpecifier?: string;
  readonly readRoot?: string;
  readonly configPath?: string;
  readonly installedVersion: string;
}

/** Create the default scoped read-only plugin resource probe. */
export function createPluginResourceProbe(
  dependencies: PluginResourceProbeDependencies,
): PluginResourceProbePort {
  return async (request: ProbePluginResourceRequest): Promise<ProbedPluginResourceEmission> => {
    const context = await resolvePluginProbeContext(
      request.projectRoot,
      request.plugin,
      dependencies.fs,
    );
    const parsed = await executeScopedProbe(
      context,
      {
        mode: 'single',
        adapterSpecifier: context.adapterSpecifier,
        contractsSpecifier: context.contractsSpecifier,
        resourceName: request.resource,
        target: request.target,
        args: request.args,
        installedVersion: context.installedVersion,
      },
      dependencies,
      request.plugin,
      request.resource,
    );
    if (!isPlainRecord(parsed.emission)) {
      throw new ScaffoldValidationError(
        `Plugin "${request.plugin}" resource probe did not return an emission.`,
      );
    }
    return parseProbedEmission(parsed.emission);
  };
}

/** Create the scoped read-only probe listing every `target: 'frontend'` starter on a plugin. */
export function createPluginFrontendStartersProbe(
  dependencies: PluginResourceProbeDependencies,
): PluginFrontendStartersProbePort {
  return async (
    request: ProbePluginFrontendStartersRequest,
  ): Promise<readonly ProbedPluginResourceEmission[]> => {
    const context = await resolvePluginProbeContext(
      request.projectRoot,
      request.plugin,
      dependencies.fs,
    );
    const parsed = await executeScopedProbe(
      context,
      {
        mode: 'all-frontend',
        adapterSpecifier: context.adapterSpecifier,
        contractsSpecifier: context.contractsSpecifier,
        target: request.target,
        installedVersion: context.installedVersion,
      },
      dependencies,
      request.plugin,
      '<frontend-starters>',
    );
    if (!Array.isArray(parsed.emissions)) {
      throw new ScaffoldValidationError(
        `Plugin "${request.plugin}" starter probe did not return an emissions array.`,
      );
    }
    const emissions: ProbedPluginResourceEmission[] = [];
    for (const item of parsed.emissions) {
      if (!isPlainRecord(item)) {
        throw new ScaffoldValidationError('Plugin starter probe returned a malformed emission.');
      }
      emissions.push(parseProbedEmission(item));
    }
    return emissions;
  };
}

async function resolvePluginProbeContext(
  projectRoot: string,
  requestedPlugin: string,
  fs: FileSystemPort,
): Promise<ResolvedPluginProbeContext> {
  const project = await createPathContainment(projectRoot, { fs });
  const matched = await findInstalledPlugin(project.root.physicalPath, requestedPlugin, fs);

  const declared = {
    manifestPath: matched.manifestPath,
    installationId: matched.installation.installationId,
    packageName: matched.installation.packageName,
    installation: matched.installation,
    pointer: { export: './adapter', framework: 'fresh' as const },
  };

  const adapterResolution = await resolvePluginSubpathSpecifier(declared, './adapter', fs);
  if (!adapterResolution.ok) {
    throw new ScaffoldValidationError(
      `Plugin "${requestedPlugin}" (${matched.installation.packageName}) cannot resolve ./adapter: ${adapterResolution.message}`,
    );
  }

  const contractsResolution = await resolvePluginSubpathSpecifier(declared, './contracts', fs);
  const contractsSpecifier = contractsResolution.ok ? contractsResolution.specifier : undefined;

  const source = installationSource(matched.installation);
  if ('issue' in source) {
    throw new ScaffoldValidationError(source.issue);
  }

  let readRoot: string | undefined;
  let configPath: string | undefined;
  if (source.kind === 'local') {
    readRoot = source.root;
    const issue = frontendReadPermissionIssue(readRoot);
    if (issue) throw new ScaffoldValidationError(issue);
    for (const configName of ['deno.json', 'deno.jsonc']) {
      const candidate = join(readRoot, configName);
      if (await fs.exists(candidate)) {
        configPath = candidate;
        break;
      }
    }
  }

  return {
    projectRoot: project.root.physicalPath,
    adapterSpecifier: adapterResolution.specifier,
    contractsSpecifier,
    readRoot,
    configPath,
    installedVersion: matched.installation.version,
  };
}

async function executeScopedProbe(
  context: ResolvedPluginProbeContext,
  entryOptions: RenderResourceProbeEntryOptions,
  dependencies: PluginResourceProbeDependencies,
  pluginLabel: string,
  resourceLabel: string,
): Promise<Readonly<Record<string, unknown>>> {
  const deno = dependencies.denoCommand ?? Deno.execPath();
  const lockBytes = await seedLock(context.projectRoot);
  const scratch = await Deno.makeTempDir({ prefix: 'netscript-plugin-resource-' });
  try {
    const lockPath = join(scratch, 'deno.lock');
    await Deno.writeFile(lockPath, lockBytes, { createNew: true });
    const entryPath = join(scratch, 'probe-resource-entry.js');
    await Deno.writeTextFile(entryPath, renderResourceProbeEntry(entryOptions), {
      createNew: true,
    });

    const configFlags = context.configPath ? ['--config', context.configPath] : ['--no-config'];
    const graphFlags = [
      `--lock=${lockPath}`,
      '--node-modules-dir=none',
      '--vendor=false',
      ...configFlags,
    ];

    const cached = await dependencies.process.exec(deno, ['cache', ...graphFlags, entryPath], {
      cwd: scratch,
      env: CHILD_ENV,
      timeoutMs: DEFAULT_RESOLVE_TIMEOUT_MS,
      maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
    });
    if (cached.timedOut) {
      throw new ScaffoldValidationError(
        `Resolving plugin "${pluginLabel}" adapter timed out after ${DEFAULT_RESOLVE_TIMEOUT_MS} ms.`,
      );
    }
    if (cached.code !== 0) {
      throw new ScaffoldValidationError(
        `Could not resolve plugin "${pluginLabel}" adapter: ${describeFailure(cached)}`,
      );
    }

    const nonce = createNonce();
    const timeoutMs = dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const runResult = await dependencies.process.exec(
      deno,
      [
        'run',
        '--no-check',
        '--cached-only',
        '--frozen',
        ...graphFlags,
        ...frontendProbePermissionFlags(context.readRoot),
        entryPath,
      ],
      {
        cwd: scratch,
        env: CHILD_ENV,
        timeoutMs,
        maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
        stdin: `${nonce}\n`,
      },
    );
    if (runResult.timedOut) {
      throw new ScaffoldValidationError(
        `Plugin "${pluginLabel}" resource generator timed out after ${timeoutMs} ms.`,
      );
    }
    return parseProbeEnvelope(runResult, nonce, pluginLabel, resourceLabel);
  } finally {
    await Deno.remove(scratch, { recursive: true }).catch(() => undefined);
  }
}

async function findInstalledPlugin(
  projectRoot: string,
  requestedPlugin: string,
  fs: FileSystemPort,
): Promise<MatchedInstalledPlugin> {
  const manifests = await readInstalledInstallerManifests(projectRoot, fs);
  const exactIdMatches: MatchedInstalledPlugin[] = [];
  const aliasMatches: MatchedInstalledPlugin[] = [];

  for (const entry of manifests) {
    if ('parseError' in entry) continue;
    const parsedRecord = parsePluginInstallationRecord(entry.installationRecord);
    if (!parsedRecord.ok) continue;
    const record = parsedRecord.record;
    const manifest = isPlainRecord(entry.value) ? entry.value : {};
    const provider = isPlainRecord(manifest.provider) ? manifest.provider : undefined;
    const officialSource = isPlainRecord(manifest.officialSource)
      ? manifest.officialSource
      : undefined;

    if (
      record.installationId === requestedPlugin ||
      record.mountId === requestedPlugin ||
      entry.installation === requestedPlugin
    ) {
      exactIdMatches.push({ installation: record, manifestPath: entry.path });
      continue;
    }

    const aliases = [
      record.packageName,
      typeof manifest.name === 'string' ? manifest.name : undefined,
      typeof provider?.kind === 'string' ? provider.kind : undefined,
      typeof officialSource?.canonicalName === 'string' ? officialSource.canonicalName : undefined,
    ];
    if (aliases.includes(requestedPlugin)) {
      aliasMatches.push({ installation: record, manifestPath: entry.path });
    }
  }

  if (exactIdMatches.length === 1) return exactIdMatches[0];
  if (exactIdMatches.length > 1) {
    throw new ScaffoldValidationError(
      `Multiple installed plugins matched "${requestedPlugin}".`,
    );
  }
  if (aliasMatches.length === 1) return aliasMatches[0];
  if (aliasMatches.length > 1) {
    const ids = aliasMatches.map((item) => item.installation.installationId).sort().join(', ');
    throw new ScaffoldValidationError(
      `Multiple installations match "${requestedPlugin}" (${ids}). Specify the installation id.`,
    );
  }

  throw new ScaffoldValidationError(
    `Installed plugin "${requestedPlugin}" was not found in ${projectRoot}.`,
  );
}

function parseProbeEnvelope(
  result: ProcessResult,
  nonce: string,
  plugin: string,
  resource: string,
): Readonly<Record<string, unknown>> {
  const prefix = `${RESOURCE_PROBE_RESULT_PREFIX}${nonce}=`;
  const line = result.stdout.split('\n').findLast((candidate) => candidate.startsWith(prefix));
  if (!line) {
    throw new ScaffoldValidationError(
      `Plugin "${plugin}" resource "${resource}" failed to emit: ${describeFailure(result)}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(prefix.length));
  } catch {
    throw new ScaffoldValidationError(
      `Plugin "${plugin}" resource probe returned invalid JSON.`,
    );
  }
  if (!isPlainRecord(parsed) || parsed.schemaVersion !== RESOURCE_PROBE_SCHEMA_VERSION) {
    throw new ScaffoldValidationError(
      `Plugin "${plugin}" resource probe returned an unsupported schema version.`,
    );
  }
  if (parsed.status === 'failed') {
    const message = typeof parsed.message === 'string'
      ? parsed.message
      : `Plugin "${plugin}" resource "${resource}" failed.`;
    throw new ScaffoldValidationError(message);
  }
  if (parsed.status !== 'ok' || result.code !== 0) {
    throw new ScaffoldValidationError(
      `Plugin "${plugin}" resource probe exited unexpectedly (code ${result.code}).`,
    );
  }
  return parsed;
}

function parseProbedEmission(raw: Readonly<Record<string, unknown>>): ProbedPluginResourceEmission {
  if (
    typeof raw.pluginName !== 'string' ||
    typeof raw.pluginKind !== 'string' ||
    typeof raw.pluginVersion !== 'string' ||
    typeof raw.resourceName !== 'string' ||
    !Array.isArray(raw.requiredProcedures) ||
    !Array.isArray(raw.exposedProcedures) ||
    !Array.isArray(raw.artifacts)
  ) {
    throw new ScaffoldValidationError('Plugin resource probe returned a malformed emission.');
  }
  const requiredProcedures = raw.requiredProcedures.filter((item): item is string =>
    typeof item === 'string'
  );
  const exposedProcedures = raw.exposedProcedures.filter((item): item is string =>
    typeof item === 'string'
  );
  const artifacts: ScaffoldArtifact[] = [];
  for (const item of raw.artifacts) {
    if (
      !isPlainRecord(item) ||
      typeof item.path !== 'string' ||
      !isPlainRecord(item.body) ||
      item.body.kind !== 'text' ||
      typeof item.body.text !== 'string'
    ) {
      throw new ScaffoldValidationError('Plugin resource probe returned a malformed artifact.');
    }
    artifacts.push({
      path: item.path,
      body: { kind: 'text', text: item.body.text },
      ...(item.databaseMigration === true ? { databaseMigration: true } : {}),
    });
  }

  return {
    pluginName: raw.pluginName,
    pluginKind: raw.pluginKind,
    pluginVersion: raw.pluginVersion,
    resourceName: raw.resourceName,
    ...(raw.resourceTarget === 'frontend' ? { resourceTarget: 'frontend' } : {}),
    requiredProcedures,
    exposedProcedures,
    artifacts,
  };
}

async function seedLock(projectRoot: string): Promise<Uint8Array> {
  const lock = await readConsumerInspectionLock(projectRoot);
  return lock.status === 'present' ? lock.bytes : new TextEncoder().encode(EMPTY_LOCK);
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
