/**
 * Public entrypoint for the transactional DevTools contribution-registry emitter.
 *
 * @module
 */

export {
  type AttributedDevToolsDiagnosis,
  DEFAULT_DEVTOOLS_ROUTE_BASE,
  DEFAULT_DEVTOOLS_TARGET_DIR,
  DEVTOOLS_FILENAMES,
  DevToolsEmissionError,
  type DevToolsEmitterHostConfig,
  type DevToolsErrorAttribution,
  type EmitDevToolsRegistryDependencies,
  type EmitDevToolsRegistryInput,
  type EmitDevToolsRegistryResult,
  type ResolvedDevToolsItem,
  type ResolvedDevToolsPlan,
  type ResolvedDevToolsProcedure,
} from './contracts.ts';
export { buildDevToolsHostDescriptor, resolveDevToolsPlan } from './resolve-devtools.ts';
export { renderDevToolsReplaceSet } from './render-devtools.ts';
export { emitDevtoolsRegistry } from './emit-devtools-registry.ts';
export { emitDevtoolsAdvisoryLifecycle, pluginHasDevtoolsEnvelope } from './advisory-lifecycle.ts';
