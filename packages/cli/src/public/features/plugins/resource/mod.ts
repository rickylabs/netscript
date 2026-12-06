/**
 * App-owned plugin starter resources (`plugin resource add --app`) and update drift inspection.
 *
 * @module
 */

export { addPluginResource, type AddPluginResourceDependencies } from './add-plugin-resource.ts';
export type {
  InspectedStarterDrift,
  PluginResourceAddInput,
  PluginResourceAddResult,
  PluginResourceProbePort,
  ProbedPluginResourceEmission,
  ProbePluginResourceRequest,
  ResolvedAppTarget,
  StarterFileOutcome,
  StarterFileStatus,
} from './contracts.ts';
export {
  createPluginResourceCommand,
  type PluginResourceCommandDependencies,
} from './plugin-resource-command.ts';
export {
  createPluginResourceProbe,
  type PluginResourceProbeDependencies,
} from './probe-plugin-resource.ts';
export {
  type DiscoveredWorkspaceApp,
  discoverWorkspaceAppRoots,
  isAppTargetValue,
  resolveAppTarget,
} from './resolve-app-target.ts';
export {
  inspectPluginStarterDrift,
  type InspectPluginStarterDriftOptions,
} from './starter-drift.ts';
