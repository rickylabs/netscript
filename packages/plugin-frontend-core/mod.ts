/**
 * `@netscript/plugin-frontend-core`: frontend contracts for NetScript plugins, the `app` payload
 * family on the shared contribution spine.
 *
 * A plugin describes its UI as data. {@linkcode defineFrontend} compiles routes, typed zone views,
 * schema descriptors, islands, nav entries, procedure requests, A2UI v1.0 catalogs, and MCP App
 * resources into one validated `app` envelope; {@linkcode defineAppDescriptor} builds a descriptor
 * whose schema carries canonical `x-ns-ui` hints for the host to render. Data loaders are
 * framework-free ({@linkcode PortableRouteLoader}), secrets cross to the browser only as
 * presence-only {@linkcode RedactedSecretHandle}s, and the host reads installations through the
 * {@linkcode FrontendPluginCatalog} contract.
 *
 * The spine (`ContributionEnvelope`, `ContributionIdentity`, `orderContributions`, the six-state
 * diagnosis taxonomy) is re-exported from `@netscript/devtools-core` unchanged. The package holds
 * types and pure functions only, with no renderer, framework, or IO dependency.
 *
 * @example Declare a plugin's frontend
 * ```ts
 * import { defineAppDescriptor, defineFrontend } from '@netscript/plugin-frontend-core';
 *
 * const settings = defineAppDescriptor({
 *   id: 'settings',
 *   apiMajor: 1,
 *   title: 'Settings',
 *   zone: 'pipeline.inspector.sections/v1',
 *   schema: { type: 'object', properties: { url: { type: 'string', 'x-ns-ui': { editable: true } } } },
 * });
 * const frontend = defineFrontend({ pluginKind: 'webhooks', descriptors: [settings] });
 * console.log(frontend.contract); // { family: 'app', major: 1 }
 * ```
 *
 * @module
 */

export * from './src/contracts/v1/mod.ts';
