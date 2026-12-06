/**
 * Static doctor adapter and its public protocol vocabulary for the workers plugin.
 *
 * @module
 */
export { workersAdapterPlugin } from './src/adapter/plugin.ts';
export type {
  AppTarget,
  DoctorCheck,
  DoctorCheckSpec,
  DoctorReport,
  DoctorSpec,
  FileSystemPort,
  FrontendFramework,
  InfoSpec,
  InstallSpec,
  InstallStarterResource,
  InstallStarterSamplesPolicy,
  ItemScaffoldContext,
  ItemScaffolder,
  NetScriptPlugin,
  PluginCliArgs,
  PluginCliResult,
  PluginCommandConfig,
  PluginCommandContext,
  PluginCommandSpec,
  PluginCommandValue,
  PluginResource,
  RemoveSpec,
  ScaffoldArtifact,
  ScaffoldArtifactBody,
  UpdateSpec,
} from '@netscript/plugin/adapter';
