import { renderDoctorReport } from '../../../../kernel/presentation/output/render-doctor-report.ts';
/** Host-owned installed-name plugin update and regeneration flow. */
import { Command } from '@cliffy/command';
import { join } from '@std/path';
import { outputText } from '../../../../kernel/presentation/output/default-output.ts';
import { type ProjectRootResolver, requireProjectRoot } from '../../../presentation/support.ts';
import { installPlugin, type InstallPluginDependencies } from '../install/install-plugin.ts';
import { resolveWalkerEmissions } from '../host/trigger-walker.ts';
import type { GeneratePluginRegistriesCommandDependencies } from '../../generate/plugins/generate-plugin-registries-command.ts';
import { IoError } from '../../../../kernel/domain/errors/cli-exit-error.ts';
import type { ProjectStagePort } from '../../../../kernel/ports/project-stage-port.ts';
import type { PluginFrontendStartersProbePort } from '../resource/contracts.ts';
import { createPluginFrontendStartersProbe } from '../resource/probe-plugin-resource.ts';
import { inspectPluginStarterDrift } from '../resource/starter-drift.ts';

export interface UpdatePluginCommandDependencies {
  readonly resolveProjectRoot: ProjectRootResolver;
  readonly installPluginDependencies: InstallPluginDependencies;
  readonly registryDependencies: GeneratePluginRegistriesCommandDependencies;
  readonly projectStage: ProjectStagePort;
  readonly probeFrontendStarters?: PluginFrontendStartersProbePort;
  readonly print?: (message: string) => void;
}

interface UpdateOptions {
  readonly projectRoot?: string;
}

/** Create `plugin update <installed-name>`. */
export function createUpdatePluginCommand(
  dependencies: UpdatePluginCommandDependencies,
) {
  const print = dependencies.print ?? outputText;
  return new Command().name('update').description(
    'Re-pin and regenerate an installed plugin',
  )
    .arguments('<name:string>')
    .option('--project-root <path:string>', 'Project root directory')
    .action(async (options: UpdateOptions, name: string): Promise<void> => {
      const projectRoot = await requireProjectRoot(
        dependencies.resolveProjectRoot,
        options.projectRoot,
      );
      const generator = dependencies.registryDependencies;
      const stage = await dependencies.projectStage.stage(projectRoot);
      try {
        const result = await installPlugin({
          kind: name,
          pluginName: name,
          serviceReferences: [],
          pluginReferences: [],
          noDb: false,
          includeSamples: false,
          skipConfirmation: true,
          ci: true,
          projectRoot: stage.root,
          overwrite: true,
        }, {
          ...dependencies.installPluginDependencies,
          generateFrontendRegistries: undefined,
        });
        const emissions = await resolveWalkerEmissions({
          projectRoot: stage.root,
          walker: generator.walker,
          extractor: generator.extractor,
          emitter: generator.emitter,
        });
        for (const emission of emissions) {
          await generator.fs.writeFile(
            join(stage.root, emission.path),
            emission.text,
          );
        }
        await stage.commit();
        let contributionWarnings: readonly string[] = [];
        try {
          const contributions = await generator.generateFrontendRegistries?.({
            projectRoot,
            dryRun: false,
            mode: 'lifecycle',
          });
          contributionWarnings = contributions?.warnings ?? [];
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new IoError(
            1,
            `Plugin "${name}" update was already applied to the project, but frontend/DevTools ` +
              `contribution registry regeneration failed (${detail}). ` +
              'Fix the contribution issue and re-run `netscript generate plugins`.',
            { cause: error },
          );
        }
        for (const warning of contributionWarnings) {
          print(`Warning: ${warning}`);
        }
        renderDoctorReport(result.browserAuthReport, print);
        const packageName = result.resolvedPlugin?.package.packageSpecifier;
        const version = result.resolvedPlugin?.version ?? 'local';
        if (packageName) {
          const probeFrontendStarters = dependencies.probeFrontendStarters ??
            (dependencies.installPluginDependencies.processRunner
              ? createPluginFrontendStartersProbe({
                fs: dependencies.installPluginDependencies.fs,
                process: dependencies.installPluginDependencies.processRunner,
              })
              : undefined);
          const starterReports = await inspectPluginStarterDrift({
            projectRoot,
            packageName,
            pluginIdentifier: name,
            expectedVersion: result.resolvedPlugin?.version,
            pluginNamespaceDir: name,
            probeFrontendStarters,
            fs: dependencies.installPluginDependencies.fs,
          });
          for (const starter of starterReports) {
            if (starter.status === 'drifted') {
              const reason = starter.reason ?? 'local-edit';
              if (starter.provenance) {
                const versionNote = !starter.versionMatches && starter.expectedVersion
                  ? `, installed ${starter.expectedVersion}`
                  : '';
                print(
                  `Starter drift (preserved, not overwritten): ${starter.path} ` +
                    `(${starter.plugin} ${starter.resource}@${starter.provenance.version}, ${reason}${versionNote})`,
                );
              } else {
                print(
                  `Starter drift (preserved, not overwritten): ${starter.path} ` +
                    `(${starter.plugin} ${starter.resource}, ${reason})`,
                );
              }
            } else if (!starter.versionMatches && starter.expectedVersion) {
              const recordedVersion = starter.provenance?.version ?? 'unknown';
              print(
                `Starter version mismatch (unedited, preserved): ${starter.path} ` +
                  `(${starter.plugin} ${starter.resource}@${recordedVersion}, installed ${starter.expectedVersion})`,
              );
            } else {
              const recordedVersion = starter.provenance?.version ?? 'unknown';
              print(
                `Starter clean (unedited): ${starter.path} ` +
                  `(${starter.plugin} ${starter.resource}@${recordedVersion})`,
              );
            }
          }
        }
        print(
          `Updated ${name} to ${version}; generated ${emissions.length} registries.`,
        );
      } finally {
        await stage.dispose();
      }
    });
}
