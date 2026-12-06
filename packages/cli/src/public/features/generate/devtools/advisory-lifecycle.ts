/**
 * RFC 0005 advisory-install (`exclude-and-diagnose`) lifecycle emitter for the DevTools family.
 *
 * In lifecycle commands (`plugin install`, `plugin update`, `plugin remove`), a broken DevTools
 * contribution or type-failing module never fails the command and never freezes the whole family:
 * offending installations are attributed, excluded, recorded in `devtools.diagnosis.json` using
 * `@netscript/devtools-core`'s `LoadFailureDiagnosis` shape, and the transactional swap proceeds
 * with the remaining valid DevTools contributions (so newly installed valid plugins land and
 * removed plugins leave zero orphans). Containment, swap, and other transaction failures still
 * propagate and roll back wholesale.
 *
 * @module
 */

import {
  DEVTOOLS_FAILURE_POLICY,
  DEVTOOLS_FAMILY,
  type LoadFailureDiagnosis,
} from '@netscript/devtools-core';
import { PathContainmentError } from '../../../../kernel/domain/errors/path-containment-error.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import { type LoadedPluginEnvelopes, ReplaceSetTypeCheckError } from '../replace-set/contracts.ts';
import { isPlainRecord } from '../replace-set/replace-set-fs.ts';
import {
  type AttributedDevToolsDiagnosis,
  DevToolsEmissionError,
  type EmitDevToolsRegistryDependencies,
  type EmitDevToolsRegistryResult,
} from './contracts.ts';
import { emitDevtoolsRegistry } from './emit-devtools-registry.ts';
import { resolveDevToolsPlan } from './resolve-devtools.ts';

const MAX_DIAGNOSIS_MESSAGE_LENGTH = 1_500;
const MAX_WARNING_SUMMARY_LENGTH = 400;

interface ExcludedDevToolsOffender {
  readonly plugin: LoadedPluginEnvelopes;
  readonly diagnosis: AttributedDevToolsDiagnosis;
  readonly warning: string;
}

/** Return `true` when at least one exported envelope targets the DevTools family. */
export function pluginHasDevtoolsEnvelope(plugin: LoadedPluginEnvelopes): boolean {
  return plugin.envelopes.some((envelope) => {
    if (!isPlainRecord(envelope)) return false;
    const contract = envelope.contract;
    return isPlainRecord(contract) && contract.family === DEVTOOLS_FAMILY.family;
  });
}

/**
 * Emit the DevTools replace-set under RFC 0005 `exclude-and-diagnose` lifecycle policy.
 *
 * Attributes any `DevToolsEmissionError` or DevTools `ReplaceSetTypeCheckError` to the offending
 * installation(s), excludes only those installations into `devtools.diagnosis.json` (`load-failure`),
 * and re-emits the valid remainder cleanly.
 */
export async function emitDevtoolsAdvisoryLifecycle(
  projectRoot: string,
  plugins: readonly LoadedPluginEnvelopes[],
  dryRun: boolean,
  emitterDeps: EmitDevToolsRegistryDependencies,
): Promise<EmitDevToolsRegistryResult> {
  let remaining = [...plugins];
  const excludedIds = new Set<string>();
  const excludedDiagnoses: AttributedDevToolsDiagnosis[] = [];
  const exclusionWarnings: string[] = [];
  const maxAttempts = plugins.length + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await emitDevtoolsRegistry(
        {
          projectRoot,
          plugins: remaining,
          extraDiagnoses: excludedDiagnoses,
          extraWarnings: exclusionWarnings,
          dryRun,
        },
        emitterDeps,
      );
    } catch (error) {
      let offenders: readonly ExcludedDevToolsOffender[] = [];
      if (error instanceof DevToolsEmissionError) {
        offenders = await identifyDevToolsEmissionOffenders(
          projectRoot,
          remaining,
          error,
          emitterDeps,
        );
      } else if (error instanceof ReplaceSetTypeCheckError && error.family === 'devtools') {
        offenders = await isolateDevToolsTypeCheckOffenders(
          projectRoot,
          remaining,
          error,
          emitterDeps,
        );
      } else {
        // Containment, swap, and other emitter/transaction failures remain fatal (RFC 0005 §6).
        throw error;
      }

      const newlyExcluded = offenders.filter((offender) =>
        !excludedIds.has(offender.plugin.identity.installationId)
      );
      if (newlyExcluded.length === 0) throw error;
      for (const offender of newlyExcluded) {
        excludedIds.add(offender.plugin.identity.installationId);
        excludedDiagnoses.push(offender.diagnosis);
        exclusionWarnings.push(offender.warning);
      }
      remaining = remaining.filter((plugin) => !excludedIds.has(plugin.identity.installationId));
    }
  }

  return await emitDevtoolsRegistry(
    {
      projectRoot,
      plugins: [],
      extraDiagnoses: excludedDiagnoses,
      extraWarnings: exclusionWarnings,
      dryRun,
    },
    emitterDeps,
  );
}

async function identifyDevToolsEmissionOffenders(
  projectRoot: string,
  remaining: readonly LoadedPluginEnvelopes[],
  error: DevToolsEmissionError,
  emitterDeps: EmitDevToolsRegistryDependencies,
): Promise<readonly ExcludedDevToolsOffender[]> {
  const byId = new Map(remaining.map((plugin) => [plugin.identity.installationId, plugin]));
  const attributedIds = error.attribution?.installationIds ?? [];
  const matchedPlugins = attributedIds
    .map((id) => byId.get(id))
    .filter((plugin): plugin is LoadedPluginEnvelopes => plugin !== undefined);

  if (matchedPlugins.length > 0) {
    const sanitized = sanitizeDevtoolsDiagnostic(error.message);
    return matchedPlugins.map((plugin) =>
      buildExcludedOffender(plugin, {
        fullyQualifiedId: error.attribution?.fullyQualifiedId,
        module: error.attribution?.module ?? plugin.entrypointSpecifier,
        message: sanitized,
      })
    );
  }

  // Fallback when an error carried no explicit attribution: isolate per-installation via dry-run.
  const isolated: ExcludedDevToolsOffender[] = [];
  for (const candidate of remaining.filter(pluginHasDevtoolsEnvelope)) {
    try {
      await emitDevtoolsRegistry(
        { projectRoot, plugins: [candidate], dryRun: true },
        emitterDeps,
      );
    } catch (candidateError) {
      if (candidateError instanceof PathContainmentError) throw candidateError;
      if (
        candidateError instanceof DevToolsEmissionError ||
        (candidateError instanceof ReplaceSetTypeCheckError && candidateError.family === 'devtools')
      ) {
        const message = sanitizeDevtoolsDiagnostic(
          candidateError instanceof ReplaceSetTypeCheckError
            ? candidateError.diagnostic
            : candidateError.message,
        );
        isolated.push(
          buildExcludedOffender(candidate, {
            fullyQualifiedId: candidateError instanceof DevToolsEmissionError
              ? candidateError.attribution?.fullyQualifiedId
              : undefined,
            module: candidateError instanceof DevToolsEmissionError
              ? candidateError.attribution?.module ?? candidate.entrypointSpecifier
              : candidate.entrypointSpecifier,
            message,
          }),
        );
      } else {
        throw candidateError;
      }
    }
  }
  if (isolated.length > 0) return isolated;

  const fallbackMessage = sanitizeDevtoolsDiagnostic(error.message);
  return remaining.filter(pluginHasDevtoolsEnvelope).map((plugin) =>
    buildExcludedOffender(plugin, {
      module: plugin.entrypointSpecifier,
      message: fallbackMessage,
    })
  );
}

async function isolateDevToolsTypeCheckOffenders(
  projectRoot: string,
  remaining: readonly LoadedPluginEnvelopes[],
  combinedError: ReplaceSetTypeCheckError,
  emitterDeps: EmitDevToolsRegistryDependencies,
): Promise<readonly ExcludedDevToolsOffender[]> {
  const candidates = remaining.filter(pluginHasDevtoolsEnvelope);
  const offenders: ExcludedDevToolsOffender[] = [];

  for (const candidate of candidates) {
    try {
      await emitDevtoolsRegistry(
        { projectRoot, plugins: [candidate], dryRun: true },
        emitterDeps,
      );
    } catch (candidateError) {
      if (candidateError instanceof PathContainmentError) throw candidateError;
      if (
        candidateError instanceof ReplaceSetTypeCheckError && candidateError.family === 'devtools'
      ) {
        const detail = await matchFailingContribution(
          candidate,
          candidateError.diagnostic,
          emitterDeps.fs,
        );
        offenders.push(
          buildExcludedOffender(candidate, {
            fullyQualifiedId: detail.fullyQualifiedId,
            module: detail.module,
            message: sanitizeDevtoolsDiagnostic(candidateError.diagnostic),
          }),
        );
      } else if (candidateError instanceof DevToolsEmissionError) {
        offenders.push(
          buildExcludedOffender(candidate, {
            fullyQualifiedId: candidateError.attribution?.fullyQualifiedId,
            module: candidateError.attribution?.module ?? candidate.entrypointSpecifier,
            message: sanitizeDevtoolsDiagnostic(candidateError.message),
          }),
        );
      } else {
        throw candidateError;
      }
    }
  }

  if (offenders.length > 0) return offenders;

  // Cross-plugin type-check conflict: prefer installations whose specifiers appear in the diagnostic.
  const sanitized = sanitizeDevtoolsDiagnostic(combinedError.diagnostic);
  const pathMatched: ExcludedDevToolsOffender[] = [];
  for (const candidate of candidates) {
    const detail = await matchFailingContribution(
      candidate,
      combinedError.diagnostic,
      emitterDeps.fs,
    );
    if (detail.matchedInDiagnostic) {
      pathMatched.push(
        buildExcludedOffender(candidate, {
          fullyQualifiedId: detail.fullyQualifiedId,
          module: detail.module,
          message: sanitized,
        }),
      );
    }
  }
  if (pathMatched.length > 0) return pathMatched;

  return candidates.map((candidate) =>
    buildExcludedOffender(candidate, {
      module: candidate.entrypointSpecifier,
      message: sanitized,
    })
  );
}

async function matchFailingContribution(
  candidate: LoadedPluginEnvelopes,
  diagnostic: string,
  fs: FileSystemPort,
): Promise<{
  readonly fullyQualifiedId?: string;
  readonly module: string;
  readonly matchedInDiagnostic: boolean;
}> {
  try {
    const plan = await resolveDevToolsPlan([candidate], {}, fs);
    for (const item of plan.contributions) {
      const specifiers = [
        item.moduleSpecifier,
        item.loaderSpecifier,
        ...item.islandSpecifiers,
        ...item.cssSpecifiers,
      ].filter((spec): spec is string => typeof spec === 'string' && spec.length > 0);
      for (const spec of specifiers) {
        if (diagnosticMentionsSpecifier(diagnostic, spec)) {
          return {
            fullyQualifiedId: item.fullyQualifiedId,
            module: spec,
            matchedInDiagnostic: true,
          };
        }
      }
    }
    for (const proc of plan.procedures) {
      if (diagnosticMentionsSpecifier(diagnostic, proc.resolvedModuleSpecifier)) {
        return {
          module: proc.resolvedModuleSpecifier,
          matchedInDiagnostic: true,
        };
      }
    }
    const first = plan.contributions[0];
    return {
      fullyQualifiedId: first?.fullyQualifiedId,
      module: first?.moduleSpecifier ?? candidate.entrypointSpecifier,
      matchedInDiagnostic: diagnosticMentionsSpecifier(diagnostic, candidate.entrypointSpecifier),
    };
  } catch {
    return {
      module: candidate.entrypointSpecifier,
      matchedInDiagnostic: diagnosticMentionsSpecifier(diagnostic, candidate.entrypointSpecifier),
    };
  }
}

function diagnosticMentionsSpecifier(diagnostic: string, specifier: string): boolean {
  if (diagnostic.includes(specifier)) return true;
  if (specifier.startsWith('file://')) {
    const pathPart = specifier.slice('file://'.length);
    if (pathPart.length > 0 && diagnostic.includes(pathPart)) return true;
  }
  return false;
}

function buildExcludedOffender(
  plugin: LoadedPluginEnvelopes,
  detail: {
    readonly fullyQualifiedId?: string;
    readonly module?: string;
    readonly message: string;
  },
): ExcludedDevToolsOffender {
  const loadFailure: LoadFailureDiagnosis = {
    state: 'load-failure',
    ...(detail.fullyQualifiedId ? { fullyQualifiedId: detail.fullyQualifiedId } : {}),
    ...(detail.module ? { module: detail.module } : {}),
    message: detail.message,
  };
  const diagnosis: AttributedDevToolsDiagnosis = {
    installationId: plugin.identity.installationId,
    mountId: plugin.identity.mountId,
    packageName: plugin.identity.packageName,
    ...(detail.fullyQualifiedId ? { fullyQualifiedId: detail.fullyQualifiedId } : {}),
    diagnosis: loadFailure,
  };
  const target = detail.fullyQualifiedId
    ? `DevTools contribution "${detail.fullyQualifiedId}" from installation "${plugin.identity.installationId}" (${plugin.identity.packageName})`
    : `DevTools contribution from installation "${plugin.identity.installationId}" (${plugin.identity.packageName})`;
  const warning =
    `${target} was excluded under policy "${DEVTOOLS_FAILURE_POLICY}" and recorded in devtools.diagnosis.json: ${
      summarizeDiagnostic(detail.message)
    }`;
  return { plugin, diagnosis, warning };
}

function sanitizeDevtoolsDiagnostic(raw: string): string {
  const normalized = raw
    .replaceAll(
      /\.netscript\/generated\/\.staging\/devtools-[^\s/]+\//g,
      '.netscript/generated/devtools/',
    )
    .trim();
  return normalized.length > MAX_DIAGNOSIS_MESSAGE_LENGTH
    ? `${normalized.slice(0, MAX_DIAGNOSIS_MESSAGE_LENGTH)}…`
    : normalized;
}

function summarizeDiagnostic(sanitized: string): string {
  const lines = sanitized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) =>
      line.length > 0 && !line.startsWith('Check ') && line !== 'error: Type checking failed.'
    );
  const compact = (lines.length > 0 ? lines.join(' | ') : sanitized).replaceAll(/\s+/g, ' ').trim();
  return compact.length > MAX_WARNING_SUMMARY_LENGTH
    ? `${compact.slice(0, MAX_WARNING_SUMMARY_LENGTH)}…`
    : compact;
}
