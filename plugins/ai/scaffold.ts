/** AI plugin adapter scaffold entrypoint.
 *
 * @module
 */

import {
  createPluginAdapter,
  type PluginScaffoldEntrypoint,
  runPluginScaffoldCli,
} from '@netscript/plugin/adapter';
import { aiAdapterPlugin } from './src/adapter/plugin.ts';
import { mcpToolScaffolder } from './src/adapter/resources/mod.ts';
import { compileAiProjectRegistries } from './src/cli/sync-ai-project.ts';

export type {
  AppTarget,
  FrontendFramework,
  PluginLogger,
  PluginScaffoldEntrypoint,
  ScaffolderContext,
  ScaffoldResult,
} from '@netscript/plugin/adapter';

/** AI adapter scaffold entrypoint. */
const defaultScaffold = createPluginAdapter(aiAdapterPlugin).toScaffold();

/** AI adapter scaffold entrypoint with the opt-in MCP resource and initial registry compilation. */
const scaffold: PluginScaffoldEntrypoint = async (context) => {
  const mcpResources = mcpToolScaffolder.emit({ enabled: context.options.mcp === true });
  const result = mcpResources.length === 0
    ? await defaultScaffold(context)
    : await createPluginAdapter({
      ...aiAdapterPlugin,
      install: {
        ...aiAdapterPlugin.install,
        starterResources: [
          ...aiAdapterPlugin.install.starterResources,
          { scaffolder: mcpToolScaffolder, input: { enabled: true } },
        ],
      },
    }).toScaffold()(context);

  if (context.dryRun || context.options.includeSamples === false) {
    return result;
  }

  const compiled = await compileAiProjectRegistries(context.workspaceRoot);
  const createdFiles = [...result.createdFiles];
  const modifiedFiles = [...result.modifiedFiles];
  for (const outcome of compiled) {
    if (!outcome.changed) continue;
    if (outcome.existedBefore) {
      if (!modifiedFiles.includes(outcome.registryPath)) {
        modifiedFiles.push(outcome.registryPath);
      }
    } else if (!createdFiles.includes(outcome.registryPath)) {
      createdFiles.push(outcome.registryPath);
    }
  }
  const changedByRegistries = createdFiles.length > result.createdFiles.length ||
    modifiedFiles.length > result.modifiedFiles.length;
  return {
    ...result,
    status: result.status === 'skipped' && changedByRegistries ? 'applied' : result.status,
    createdFiles,
    modifiedFiles,
  };
};

export default scaffold;

if (import.meta.main) {
  await runPluginScaffoldCli(scaffold);
}
