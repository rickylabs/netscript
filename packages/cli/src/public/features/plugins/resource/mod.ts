/**
 * App-owned plugin starter resources (`plugin resource add --app`) and update drift inspection.
 *
 * @module
 */

export { addPluginResource, type AddPluginResourceDependencies } from './add-plugin-resource.ts';
export type {
  InspectedStarterDrift,
  PluginFrontendStartersProbePort,
  PluginResourceAddInput,
  PluginResourceAddResult,
  PluginResourceProbePort,
  ProbedPluginResourceEmission,
  ProbePluginFrontendStartersRequest,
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
  createPluginFrontendStartersProbe,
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
