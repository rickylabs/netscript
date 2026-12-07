/**
 * Shared out-of-process envelope loader for frontend and DevTools contribution registries.
 *
 * Delegates directly to the shared bounded module probe (`probeFrontendModule`) and installation
 * module resolver so neither emitter executes contributor code in the CLI host process, and reuses
 * pre-probed module results when `generate plugins` already probed them during handshake
 * preparation.
 *
 * @module
 */

import type { ContributionIdentity } from '@netscript/devtools-core';
import { createPathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import {
  collectFrontendPointers,
  type DeclaredFrontendPointer,
} from '../../../../kernel/application/plugin/frontend-handshake.ts';
import type { ProbedFrontendModule } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import { readInstalledInstallerManifests } from '../../../../kernel/adapters/plugin/installed-plugin-declarations.ts';
import { resolveInstalledFrontendModule } from '../../../../kernel/adapters/config/plugin-manifest/frontend-module-resolver.ts';
import { probeFrontendModule } from '../../../../kernel/adapters/config/plugin-manifest/frontend-handshake-probe.ts';
import type {
  DiscoveredFrontendEnvelopes,
  EnvelopeDiscoveryDependencies,
  LoadedPluginEnvelopes,
} from './contracts.ts';
import { compareCodeUnits, isPlainRecord } from './replace-set-fs.ts';

export { resolvePluginSubpathSpecifier } from './subpath-resolver.ts';

/** Shared out-of-process probe timeout budget (ms) for generation and doctor diagnostics. */
export const ENVELOPE_PROBE_TIMEOUT_MS = 15_000;
/** Shared out-of-process probe stdout cap (bytes) for generation and doctor diagnostics. */
export const ENVELOPE_PROBE_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

/**
 * Discover every installed plugin's frontend envelopes out-of-process.
 *
 * Reads installed `scaffold.plugin.json` manifests, validates pointers and installation records,
 * reuses any matching pre-probed result from `dependencies.preloadedModules`, and otherwise loads
 * exported envelopes via the shared permission-denied, nonce-framed child probe.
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
    readonly mountId: string;
    readonly packageName: string;
    readonly exportPath: string;
    readonly message: string;
  }[] = [];
  const resolveModule = dependencies.resolveModule ?? resolveInstalledFrontendModule;

  for (const declared of pointers) {
    const preloaded = matchPreloadedModule(
      dependencies.preloadedModules?.get(declared.installationId),
      declared,
    );
    let entrypointSpecifier: string;
    let envelopes: readonly unknown[];
    if (preloaded) {
      entrypointSpecifier = preloaded.target.specifier;
      envelopes = preloaded.envelopes;
    } else {
      const target = await resolveModule(project.root.physicalPath, declared);
      if ('error' in target) {
        probeFailures.push({
          installationId: declared.installationId,
          mountId: declared.installation.mountId,
          packageName: declared.packageName,
          exportPath: declared.pointer.export,
          message: `frontend export ${declared.pointer.export}: ${target.error}`,
        });
        continue;
      }
      const probed = dependencies.probeModule
        ? await dependencies.probeModule(project.root.physicalPath, target)
        : await probeFrontendModule(
          project.root.physicalPath,
          target,
          dependencies.process,
          {
            denoCommand: dependencies.denoCommand,
            resolution: dependencies.resolution,
            timeoutMs: dependencies.timeoutMs ?? ENVELOPE_PROBE_TIMEOUT_MS,
            maxOutputBytes: dependencies.maxOutputBytes ?? ENVELOPE_PROBE_MAX_OUTPUT_BYTES,
          },
        );
      if (probed.status === 'failed') {
        probeFailures.push({
          installationId: declared.installationId,
          mountId: declared.installation.mountId,
          packageName: declared.packageName,
          exportPath: declared.pointer.export,
          message: `frontend export ${declared.pointer.export}: ${probed.message}`,
        });
        continue;
      }
      entrypointSpecifier = target.specifier;
      envelopes = probed.envelopes;
    }

    const firstKind = readPluginKind(envelopes) ?? declared.installation.installationId;
    const identity: ContributionIdentity = {
      packageName: declared.packageName,
      pluginKind: firstKind,
      installationId: declared.installation.installationId,
      mountId: declared.installation.mountId,
    };
    plugins.push({
      identity,
      declared,
      entrypointSpecifier,
      envelopes,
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

function matchPreloadedModule(
  candidate: ProbedFrontendModule | undefined,
  declared: DeclaredFrontendPointer,
): ProbedFrontendModule | undefined {
  if (!candidate) return undefined;
  return candidate.declared.manifestPath === declared.manifestPath &&
      candidate.declared.pointer.export === declared.pointer.export &&
      candidate.declared.installation.source === declared.installation.source
    ? candidate
    : undefined;
}

function readPluginKind(envelopes: readonly unknown[]): string | undefined {
  for (const envelope of envelopes) {
    if (
      isPlainRecord(envelope) && typeof envelope.pluginKind === 'string' && envelope.pluginKind
    ) {
      return envelope.pluginKind;
    }
  }
  return undefined;
}
