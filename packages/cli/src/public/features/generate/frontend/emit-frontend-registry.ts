/**
 * Transactional `app` frontend registry emitter.
 *
 * Discovers installed plugin envelopes (or consumes pre-loaded envelopes), validates and
 * collision-checks them, renders the deterministic 6+1 replace-set, and commits via the shared
 * L12 transactional replace-set helper.
 *
 * @module
 */

import { discoverInstalledFrontendEnvelopes } from '../replace-set/envelope-loader.ts';
import { executeTransactionalReplaceSet } from '../replace-set/replace-set-transaction.ts';
import {
  DEFAULT_APP_FRONTEND_TARGET_DIR,
  type EmitAppFrontendDependencies,
  type EmitAppFrontendInput,
  type EmitAppFrontendResult,
  FrontendEmissionError,
} from './contracts.ts';
import { renderAppFrontendReplaceSet } from './render-frontend.ts';
import { resolveAppFrontendPlan } from './resolve-frontend.ts';

/**
 * Emit the `app` frontend replace-set transactionally:
 * discover -> resolve & collision-check -> render -> stage -> `deno check` -> atomic swap or skip.
 */
export async function emitAppFrontendRegistry(
  input: EmitAppFrontendInput,
  dependencies: EmitAppFrontendDependencies,
): Promise<EmitAppFrontendResult> {
  const plugins = input.plugins ?? await loadOrFailDiscovery(input.projectRoot, dependencies);
  const plan = await resolveAppFrontendPlan(plugins, input.host ?? {}, dependencies.fs);
  const files = renderAppFrontendReplaceSet(plan);
  const transaction = await executeTransactionalReplaceSet(
    {
      family: 'app',
      projectRoot: input.projectRoot,
      targetDir: input.targetDir ?? DEFAULT_APP_FRONTEND_TARGET_DIR,
      stagingParentDir: input.stagingParentDir,
      checkFileName: 'frontend.check.ts',
      files,
      dryRun: input.dryRun,
    },
    {
      fs: dependencies.fs,
      process: dependencies.process,
      checkRunner: dependencies.checkRunner,
      fileOps: dependencies.fileOps,
      denoCommand: dependencies.denoCommand,
      hooks: dependencies.hooks,
    },
  );
  const contributionCount = plan.routes.length + plan.zones.length + plan.descriptors.length +
    plan.islands.length + plan.nav.length + plan.procedures.length +
    plan.a2uiCatalogs.length + plan.mcpAppResources.length;
  return {
    transaction,
    diagnoses: plan.diagnoses,
    warnings: plan.warnings,
    contributionCount,
  };
}

async function loadOrFailDiscovery(
  projectRoot: string,
  dependencies: EmitAppFrontendDependencies,
) {
  const discovered = await discoverInstalledFrontendEnvelopes(projectRoot, {
    fs: dependencies.fs,
    process: dependencies.process,
    readInstalledManifests: dependencies.readInstalledManifests,
    denoCommand: dependencies.denoCommand,
  });
  const errors = [
    ...discovered.pointerProblems.map((problem) =>
      `${problem.message}${problem.issues.length ? ` (${problem.issues.join('; ')})` : ''}`
    ),
    ...discovered.probeFailures.map((failure) =>
      `Installation "${failure.installationId}" (${failure.packageName}): ${failure.message}`
    ),
  ];
  if (errors.length > 0) {
    throw new FrontendEmissionError(
      'invalid-manifest',
      `App frontend discovery failed:\n${errors.map((line) => `  - ${line}`).join('\n')}`,
    );
  }
  return discovered.plugins;
}
