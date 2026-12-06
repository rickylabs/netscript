/**
 * Shared CLI lifecycle coordinator for transactional `app` and `devtools` registry generation.
 *
 * Invoked by `generate plugins`, `plugin install`, `plugin update`, and `plugin remove`.
 * Probes installed frontend envelopes once, then runs the transactional `app` and/or `devtools`
 * emitters whenever an installed plugin declares a matching family OR the projection directory
 * already exists on disk (so removing the last contributor always regenerates a deterministic
 * empty replace-set with zero dangling imports, while non-frontend projects see zero extra writes).
 *
 * @module
 */

import { DEVTOOLS_FAILURE_POLICY, DEVTOOLS_FAMILY, failsInstall } from '@netscript/devtools-core';
import { createPathContainment } from '../../../../kernel/application/paths/path-containment.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type { InstalledInstallerManifest } from '../../../../kernel/application/plugin/frontend-handshake.ts';
import type { ProbedFrontendModule } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import {
  type GenerateContributionRegistriesResult,
  type ReplaceSetCheckRunner,
  ReplaceSetTypeCheckError,
  type TransactionalReplaceSetResult,
} from './contracts.ts';
import { discoverInstalledFrontendEnvelopes } from './envelope-loader.ts';
import {
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  emitAppFrontendRegistry,
  FrontendEmissionError,
} from '../frontend/mod.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  DevToolsEmissionError,
  emitDevtoolsRegistry,
} from '../devtools/mod.ts';

/** Invocation mode governing family failure policy handling. */
export type ContributionRegistryGenerationMode = 'generate' | 'lifecycle';

/** Input for regenerating project contribution registries. */
export interface GenerateContributionRegistriesInput {
  /** Project root directory. */
  readonly projectRoot: string;
  /** When `true`, stage and type-check without swapping live files. */
  readonly dryRun: boolean;
  /**
   * Lifecycle commands (`install`, `update`, `remove`) pass `'lifecycle'` so DevTools obeys
   * `DEVTOOLS_FAILURE_POLICY` (`exclude-and-diagnose`) without failing the command. Explicit
   * `generate plugins` defaults to `'generate'`.
   */
  readonly mode?: ContributionRegistryGenerationMode;
  /** Optional pre-probed frontend modules from handshake preparation to avoid probing twice. */
  readonly preloadedModules?: ReadonlyMap<string, ProbedFrontendModule>;
}

/** Function signature wired into CLI lifecycle commands (`generate`, `install`, `update`, `remove`). */
export type GenerateContributionRegistries = (
  input: GenerateContributionRegistriesInput,
) => Promise<GenerateContributionRegistriesResult>;

/** Dependencies for {@link createContributionRegistryGenerator}. */
export interface ContributionRegistryGeneratorDependencies {
  readonly fs: FileSystemPort;
  readonly process: ProcessPort;
  readonly readInstalledManifests?: (
    projectRoot: string,
  ) => Promise<readonly InstalledInstallerManifest[]>;
  readonly checkRunner?: ReplaceSetCheckRunner;
  readonly denoCommand?: string;
}

/** Create the shared lifecycle generator for both `app` frontend and `devtools` replace-sets. */
export function createContributionRegistryGenerator(
  dependencies: ContributionRegistryGeneratorDependencies,
): GenerateContributionRegistries {
  return async (
    input: GenerateContributionRegistriesInput,
  ): Promise<GenerateContributionRegistriesResult> => {
    const project = await createPathContainment(input.projectRoot, { fs: dependencies.fs });
    const appDir = await project.resolve(DEFAULT_APP_FRONTEND_TARGET_DIR);
    const devtoolsDir = await project.resolve(DEFAULT_DEVTOOLS_TARGET_DIR);
    const hasExistingApp = await dependencies.fs.exists(appDir.path);
    const hasExistingDevtools = await dependencies.fs.exists(devtoolsDir.path);

    const discovered = await discoverInstalledFrontendEnvelopes(input.projectRoot, {
      fs: dependencies.fs,
      process: dependencies.process,
      readInstalledManifests: dependencies.readInstalledManifests,
      preloadedModules: input.preloadedModules,
      denoCommand: dependencies.denoCommand,
    });
    const discoveryErrors = [
      ...discovered.pointerProblems.map((problem) =>
        `${problem.message}${problem.issues.length ? ` (${problem.issues.join('; ')})` : ''}`
      ),
      ...discovered.probeFailures.map((failure) =>
        `Installation "${failure.installationId}" (${failure.packageName}): ${failure.message}`
      ),
    ];
    if (discoveryErrors.length > 0) {
      throw new FrontendEmissionError(
        'invalid-manifest',
        `Frontend contribution discovery failed:\n${
          discoveryErrors.map((line) => `  - ${line}`).join('\n')
        }`,
      );
    }

    const hasAnyPointer = discovered.plugins.length > 0;
    const hasDevtoolsEnvelope = discovered.plugins.some((plugin) =>
      plugin.envelopes.some((envelope) =>
        envelope !== null &&
        typeof envelope === 'object' &&
        !Array.isArray(envelope) &&
        typeof Reflect.get(envelope, 'contract') === 'object' &&
        Reflect.get(envelope, 'contract') !== null &&
        Reflect.get(Reflect.get(envelope, 'contract') as object, 'family') ===
          DEVTOOLS_FAMILY.family
      )
    );

    const emitterDeps = {
      fs: dependencies.fs,
      process: dependencies.process,
      checkRunner: dependencies.checkRunner,
      denoCommand: dependencies.denoCommand,
    };

    const warnings: string[] = [];
    let app: TransactionalReplaceSetResult | undefined;
    if (hasAnyPointer || hasExistingApp) {
      const emittedApp = await emitAppFrontendRegistry(
        {
          projectRoot: input.projectRoot,
          plugins: discovered.plugins,
          dryRun: input.dryRun,
        },
        emitterDeps,
      );
      app = emittedApp.transaction;
      warnings.push(...emittedApp.warnings);
    }

    let devtools: TransactionalReplaceSetResult | undefined;
    if (hasDevtoolsEnvelope || hasExistingDevtools) {
      const advisoryLifecycle = input.mode === 'lifecycle' &&
        !failsInstall(DEVTOOLS_FAILURE_POLICY, 'load-failure');
      try {
        const emittedDevtools = await emitDevtoolsRegistry(
          {
            projectRoot: input.projectRoot,
            plugins: discovered.plugins,
            dryRun: input.dryRun,
          },
          emitterDeps,
        );
        devtools = emittedDevtools.transaction;
        warnings.push(...emittedDevtools.warnings);
      } catch (error) {
        const isDevtoolsContributionFailure = error instanceof DevToolsEmissionError ||
          (error instanceof ReplaceSetTypeCheckError && error.family === 'devtools');
        if (advisoryLifecycle && isDevtoolsContributionFailure) {
          warnings.push(
            `DevTools contribution emission excluded under policy "${DEVTOOLS_FAILURE_POLICY}"; ` +
              `previous DevTools registry preserved: ${error.message}`,
          );
        } else {
          throw error;
        }
      }
    }

    return {
      ...(app ? { app } : {}),
      ...(devtools ? { devtools } : {}),
      warnings,
    };
  };
}
