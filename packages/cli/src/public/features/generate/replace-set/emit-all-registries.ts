/**
 * Shared CLI lifecycle coordinator for transactional `app` and `devtools` registry generation.
 *
 * Invoked by `generate plugins`, `plugin install`, `plugin update`, and `plugin remove`.
 * Probes installed frontend envelopes once, then runs the transactional `app` and/or `devtools`
 * emitters whenever an installed plugin declares a matching family, the projection directory
 * already exists on disk, or a stranded crash-recovery backup exists under `.staging/` (so
 * removing the last contributor or recovering a crash during empty-set emission always converges
 * cleanly with zero dangling imports, while non-frontend projects see zero extra writes).
 *
 * @module
 */

import { DEVTOOLS_FAILURE_POLICY, failsInstall } from '@netscript/devtools-core';
import {
  createPathContainment,
  type PathContainment,
} from '../../../../kernel/application/paths/path-containment.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { ProcessPort } from '../../../../kernel/ports/process-port.ts';
import type { InstalledInstallerManifest } from '../../../../kernel/application/plugin/frontend-handshake.ts';
import type { ProbedFrontendModule } from '../../../../kernel/application/plugin/frontend-handshake-sync.ts';
import type {
  GenerateContributionRegistriesResult,
  ReplaceSetCheckRunner,
  TransactionalReplaceSetResult,
} from './contracts.ts';
import { discoverInstalledFrontendEnvelopes } from './envelope-loader.ts';
import {
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  emitAppFrontendRegistry,
  FrontendEmissionError,
} from '../frontend/mod.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  emitDevtoolsAdvisoryLifecycle,
  emitDevtoolsRegistry,
  type EmitDevToolsRegistryDependencies,
  pluginHasDevtoolsEnvelope,
} from '../devtools/mod.ts';

const DEFAULT_STAGING_PARENT_DIR = '.netscript/generated/.staging';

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
   * `DEVTOOLS_FAILURE_POLICY` (`exclude-and-diagnose`), excluding only offending installations
   * into `devtools.diagnosis.json` and proceeding with the valid remainder. Explicit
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
    const stranded = await detectStrandedStagingFamilies(project, dependencies.fs);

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
    const hasDevtoolsEnvelope = discovered.plugins.some(pluginHasDevtoolsEnvelope);

    const emitterDeps: EmitDevToolsRegistryDependencies = {
      fs: dependencies.fs,
      process: dependencies.process,
      checkRunner: dependencies.checkRunner,
      denoCommand: dependencies.denoCommand,
    };

    const warnings: string[] = [];
    let app: TransactionalReplaceSetResult | undefined;
    if (hasAnyPointer || hasExistingApp || stranded.app) {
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
    if (hasDevtoolsEnvelope || hasExistingDevtools || stranded.devtools) {
      const advisoryLifecycle = input.mode === 'lifecycle' &&
        !failsInstall(DEVTOOLS_FAILURE_POLICY, 'load-failure');
      const emittedDevtools = advisoryLifecycle
        ? await emitDevtoolsAdvisoryLifecycle(
          input.projectRoot,
          discovered.plugins,
          input.dryRun,
          emitterDeps,
        )
        : await emitDevtoolsRegistry(
          {
            projectRoot: input.projectRoot,
            plugins: discovered.plugins,
            dryRun: input.dryRun,
          },
          emitterDeps,
        );
      devtools = emittedDevtools.transaction;
      warnings.push(...emittedDevtools.warnings);
    }

    return {
      ...(app ? { app } : {}),
      ...(devtools ? { devtools } : {}),
      warnings,
    };
  };
}

async function detectStrandedStagingFamilies(
  project: PathContainment,
  fs: FileSystemPort,
): Promise<{ readonly app: boolean; readonly devtools: boolean }> {
  const stagingParent = await project.resolve(DEFAULT_STAGING_PARENT_DIR);
  if (!await fs.exists(stagingParent.path)) {
    return { app: false, devtools: false };
  }
  const info = await fs.stat(stagingParent.path);
  if (!info.isDirectory) {
    return { app: false, devtools: false };
  }
  const entries = await fs.readDir(stagingParent.path);
  let app = false;
  let devtools = false;
  for (const entry of entries) {
    if (entry.name.startsWith('app-') && entry.name.endsWith('.backup')) {
      app = true;
    } else if (entry.name.startsWith('devtools-') && entry.name.endsWith('.backup')) {
      devtools = true;
    }
  }
  return { app, devtools };
}
