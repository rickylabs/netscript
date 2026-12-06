/**
 * Transactional DevTools contribution-registry emitter.
 *
 * Composes shared out-of-process envelope discovery, `@netscript/devtools-core` ordering and
 * diagnosis resolution, deterministic 6-file rendering, and the shared L12 transactional
 * replace-set helper.
 *
 * @module
 */

import { discoverInstalledFrontendEnvelopes } from '../replace-set/envelope-loader.ts';
import { executeTransactionalReplaceSet } from '../replace-set/replace-set-transaction.ts';
import {
  DEFAULT_DEVTOOLS_TARGET_DIR,
  DevToolsEmissionError,
  type EmitDevToolsRegistryDependencies,
  type EmitDevToolsRegistryInput,
  type EmitDevToolsRegistryResult,
} from './contracts.ts';
import { renderDevToolsReplaceSet } from './render-devtools.ts';
import { resolveDevToolsPlan } from './resolve-devtools.ts';

/**
 * Emit the DevTools contribution registry transactionally:
 * discover -> resolve & validate (incl. L6 `order` range) -> render -> stage -> `deno check`
 * (`devtools.check.ts`) -> two-rename swap or skip / rollback.
 */
export async function emitDevtoolsRegistry(
  input: EmitDevToolsRegistryInput,
  dependencies: EmitDevToolsRegistryDependencies,
): Promise<EmitDevToolsRegistryResult> {
  const plugins = input.plugins ?? await loadInstalledPlugins(input.projectRoot, dependencies);
  const plan = await resolveDevToolsPlan(plugins, input.host ?? {}, dependencies.fs, {
    diagnoses: input.extraDiagnoses,
    warnings: input.extraWarnings,
  });
  const files = renderDevToolsReplaceSet(plan);
  const transaction = await executeTransactionalReplaceSet(
    {
      family: 'devtools',
      projectRoot: input.projectRoot,
      targetDir: input.targetDir ?? DEFAULT_DEVTOOLS_TARGET_DIR,
      stagingParentDir: input.stagingParentDir,
      checkFileName: 'devtools.check.ts',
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
  return {
    transaction,
    diagnoses: plan.diagnoses,
    warnings: plan.warnings,
    contributionCount: plan.contributions.length,
  };
}

async function loadInstalledPlugins(
  projectRoot: string,
  dependencies: EmitDevToolsRegistryDependencies,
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
    throw new DevToolsEmissionError(
      'invalid-manifest',
      `DevTools envelope discovery failed:\n${errors.map((line) => `  - ${line}`).join('\n')}`,
    );
  }
  return discovered.plugins;
}
