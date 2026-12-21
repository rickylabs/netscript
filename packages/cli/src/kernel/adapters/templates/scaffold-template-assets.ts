import { TEMPLATE_KEYS, type TemplateKey } from '../../assets/manifest.ts';
import { readTemplateAsset, readTemplateAssetSync } from '../templates/template-asset.ts';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';
import type { TemplatePort } from '../../ports/template-port.ts';

type TemplateUrlMap = Readonly<Record<string, TemplateKey>>;

const APP_TEMPLATE_URLS: TemplateUrlMap = {
  appScaffoldContract: TEMPLATE_KEYS.appScaffoldContract,
  appScaffoldCapabilities: TEMPLATE_KEYS.appScaffoldCapabilities,
  appScaffoldPluginCapabilities: TEMPLATE_KEYS.appScaffoldPluginCapabilities,
  appScaffoldProjections: TEMPLATE_KEYS.appScaffoldProjections,
  appScaffoldOverview: TEMPLATE_KEYS.appScaffoldOverview,
  appScaffoldRecords: TEMPLATE_KEYS.appScaffoldRecords,
  appScaffoldServiceContext: TEMPLATE_KEYS.appScaffoldServiceContext,
  appScaffoldRecordsMemory: TEMPLATE_KEYS.appScaffoldRecordsMemory,
  appScaffoldRecordsDatabase: TEMPLATE_KEYS.appScaffoldRecordsDatabase,
  appCapabilityEmpty: TEMPLATE_KEYS.appCapabilityEmpty,
  appRecordTableIsland: TEMPLATE_KEYS.appRecordTableIsland,
  appRecordTable: TEMPLATE_KEYS.appRecordTable,
  appRecordsRoute: TEMPLATE_KEYS.appRecordsRoute,
  appRecordRoute: TEMPLATE_KEYS.appRecordRoute,
  appSettingsRoute: TEMPLATE_KEYS.appSettingsRoute,
  appSignInRoute: TEMPLATE_KEYS.appSignInRoute,
  appSettingsForm: TEMPLATE_KEYS.appSettingsForm,
  appWorkspaceCommands: TEMPLATE_KEYS.appWorkspaceCommands,
  appWorkspaceCss: TEMPLATE_KEYS.appWorkspaceCss,

  appDesignCssTemplate: TEMPLATE_KEYS.appAssetsDesignCss,
  appDesignComponentsRouteTemplate: TEMPLATE_KEYS.appRoutesDesignComponents,
  appDesignComponentsViewTemplate: TEMPLATE_KEYS.appRoutesDesignComponentsView,
  appDesignCompositionRouteTemplate: TEMPLATE_KEYS.appRoutesDesignComposition,
  appDesignCompositionViewTemplate: TEMPLATE_KEYS.appRoutesDesignCompositionView,
  appDesignIndexRouteTemplate: TEMPLATE_KEYS.appRoutesDesignIndex,
  appDesignLayoutTemplate: TEMPLATE_KEYS.appRoutesDesignLayout,
  appDesignMiddlewareTemplate: TEMPLATE_KEYS.appRoutesDesignMiddleware,
  appDesignRegistryTemplate: TEMPLATE_KEYS.appRoutesDesignSharedRegistry,
  appDesignFloatingSurfaceDemoTemplate: TEMPLATE_KEYS.appRoutesDesignIslandsFloatingSurfaceDemo,
  appDesignFormControlsDemoTemplate: TEMPLATE_KEYS.appRoutesDesignIslandsFormControlsDemo,
  appDesignTokenClipboardTemplate: TEMPLATE_KEYS.appRoutesDesignIslandsTokenClipboard,
  appDesignThemeTemplate: TEMPLATE_KEYS.appRoutesDesignSharedTheme,
  appDesignTokensLibTemplate: TEMPLATE_KEYS.appRoutesDesignSharedTokens,
  appDesignTokensRouteTemplate: TEMPLATE_KEYS.appRoutesDesignTokens,
  appDesignTokensViewTemplate: TEMPLATE_KEYS.appRoutesDesignTokensView,
  appAppTemplate: TEMPLATE_KEYS.appRoutesApp,
  appThemeTemplate: TEMPLATE_KEYS.appTheme,
  appClientTemplate: TEMPLATE_KEYS.appClient,
  appCrudExampleRouteTemplate: TEMPLATE_KEYS.appRoutesExamplesCrud,
  appCrudExampleViewTemplate: TEMPLATE_KEYS.appRoutesExamplesComponentsCrudView,
  appDashboardRouteTemplate: TEMPLATE_KEYS.appRoutesDashboard,
  appDashboardViewTemplate: TEMPLATE_KEYS.appRoutesComponentsDashboardView,
  appExamplesIndexRouteTemplate: TEMPLATE_KEYS.appRoutesExamplesIndex,
  appExamplesViewTemplate: TEMPLATE_KEYS.appRoutesExamplesComponentsExamplesView,
  appOrderExampleRouteTemplate: TEMPLATE_KEYS.appRoutesExamplesOrdersId,
  appHealthRouteTemplate: TEMPLATE_KEYS.appRoutesHealth,
  appHealthSharedTemplate: TEMPLATE_KEYS.appRoutesSharedHealth,
  appHealthViewTemplate: TEMPLATE_KEYS.appRoutesComponentsHealthView,
  appHomeViewTemplate: TEMPLATE_KEYS.appRoutesComponentsHomeView,
  appIndexRouteTemplate: TEMPLATE_KEYS.appRoutesIndex,
  appLayoutTemplate: TEMPLATE_KEYS.appRoutesLayout,
  appMainTemplate: TEMPLATE_KEYS.appMain,
  appNavigationTemplate: TEMPLATE_KEYS.appNavigation,
  appRouterTemplate: TEMPLATE_KEYS.appRouter,
  appMessageTemplate: TEMPLATE_KEYS.appMessage,
  appUiModTemplate: TEMPLATE_KEYS.appComponentsUiMod,
  appUtilsTemplate: TEMPLATE_KEYS.appUtils,
} as const;

const EXAMPLE_SERVICE_APP_TEMPLATE_URLS: TemplateUrlMap = {
  appExampleServiceQueryTemplate: TEMPLATE_KEYS.appRoutesExamplesServiceLibServiceQuery,
  appTelemetryExampleIndexTemplate: TEMPLATE_KEYS.appRoutesExamplesTelemetryIndex,
  appTelemetryExampleViewTemplate: TEMPLATE_KEYS.appRoutesExamplesTelemetryComponentsTelemetryView,
  appTelemetryExampleSharedTemplate: TEMPLATE_KEYS.appRoutesExamplesTelemetrySharedTelemetryTrace,
} as const;

const ROOT_TEMPLATE_URLS: TemplateUrlMap = {
  bareMetalDeployWorkflowTemplate: TEMPLATE_KEYS.workspaceGithubWorkflowsDeployBareMetal,
  composeGhcrDeployWorkflowTemplate: TEMPLATE_KEYS.workspaceGithubWorkflowsDeployComposeGhcr,
  denoDeployWorkflowTemplate: TEMPLATE_KEYS.workspaceGithubWorkflowsDeployDenoDeploy,
  gitignoreTemplate: TEMPLATE_KEYS.workspaceGitignore,
} as const;

const ASPIRE_HELPER_TEMPLATE_URLS: TemplateUrlMap = {
  apphostTemplate: TEMPLATE_KEYS.aspireHelpersApphost,
  installationSecretTemplate: TEMPLATE_KEYS.aspireHelpersInstallationSecret,
  apphostReadinessTemplate: TEMPLATE_KEYS.aspireHelpersApphostReadiness,
  apphostPostgresReadinessTemplate: TEMPLATE_KEYS.aspireHelpersApphostPostgresReadiness,
  aspireCompatTemplate: TEMPLATE_KEYS.aspireHelpersAspireCompat,
  configureDashboardTemplate: TEMPLATE_KEYS.aspireHelpersConfigureDashboard,
  runToolTemplate: TEMPLATE_KEYS.aspireHelpersRunTool,
} as const;

const RESOURCE_SLICE_TEMPLATE_URLS: TemplateUrlMap = {
  routeContractTemplate: TEMPLATE_KEYS.resourceSliceIndexRoute,
  pageTemplate: TEMPLATE_KEYS.resourceSliceIndex,
  layoutTemplate: TEMPLATE_KEYS.resourceSliceIndexLayout,
  viewTemplate: TEMPLATE_KEYS.resourceSliceComponentsResourceView,
  islandTemplate: TEMPLATE_KEYS.resourceSliceIslandsResourceIsland,
  loadersTemplate: TEMPLATE_KEYS.resourceSliceSharedResourceLoaders,
  formComponentTemplate: TEMPLATE_KEYS.resourceSliceComponentsResourceForm,
  formContractTemplate: TEMPLATE_KEYS.resourceSliceLibResourceForm,
  summaryComponentTemplate: TEMPLATE_KEYS.resourceSliceComponentsResourceSummary,
  partialRouteTemplate: TEMPLATE_KEYS.resourceSlicePartialsSummary,
  streamIslandTemplate: TEMPLATE_KEYS.resourceSliceIslandsResourceStream,
} as const;

type TemplateMap<T extends Record<string, TemplateKey>> = {
  readonly [Key in keyof T]: string;
};

export type AppScaffoldTemplateAssets = TemplateMap<typeof APP_TEMPLATE_URLS>;
export type ExampleServiceAppTemplateAssets = TemplateMap<
  typeof EXAMPLE_SERVICE_APP_TEMPLATE_URLS
>;
export type RootScaffoldTemplateAssets = TemplateMap<typeof ROOT_TEMPLATE_URLS>;
export type AspireHelperTemplateAssets = TemplateMap<
  typeof ASPIRE_HELPER_TEMPLATE_URLS
>;
export type ResourceSliceTemplateAssets = TemplateMap<
  typeof RESOURCE_SLICE_TEMPLATE_URLS
>;

async function loadTemplateMap<T extends Record<string, TemplateKey>>(
  urls: T,
): Promise<TemplateMap<T>> {
  const entries = await Promise.all(
    Object.entries(urls).map(async (
      [name, url],
    ) => [name, await readTemplateAsset(url)]),
  );
  return Object.fromEntries(entries) as TemplateMap<T>;
}

export async function loadAppScaffoldTemplateAssets(): Promise<
  AppScaffoldTemplateAssets
> {
  return await loadTemplateMap(APP_TEMPLATE_URLS);
}

export async function loadExampleServiceAppTemplateAssets(): Promise<
  ExampleServiceAppTemplateAssets
> {
  return await loadTemplateMap(EXAMPLE_SERVICE_APP_TEMPLATE_URLS);
}

export async function loadRootScaffoldTemplateAssets(): Promise<
  RootScaffoldTemplateAssets
> {
  return await loadTemplateMap(ROOT_TEMPLATE_URLS);
}

export async function loadAspireHelperTemplateAssets(): Promise<
  AspireHelperTemplateAssets
> {
  return await loadTemplateMap(ASPIRE_HELPER_TEMPLATE_URLS);
}

export async function loadResourceSliceTemplateAssets(): Promise<
  ResourceSliceTemplateAssets
> {
  return await loadTemplateMap(RESOURCE_SLICE_TEMPLATE_URLS);
}

/** Load the canonical resource-slice family for synchronous command composition. */
export function loadResourceSliceTemplateAssetsSync(): ResourceSliceTemplateAssets {
  return Object.fromEntries(
    Object.entries(RESOURCE_SLICE_TEMPLATE_URLS).map(([name, url]) => [
      name,
      readTemplateAssetSync(url),
    ]),
  ) as ResourceSliceTemplateAssets;
}

/** Format rendered resource leaves before ownership markers hash their bodies. */
export function createResourceSliceTemplateRenderer(
  delegate: TemplatePort,
  formatter: GeneratedSourceFormatterPort,
): TemplatePort {
  return {
    engine: `${delegate.engine}+generated-format`,
    async render(template, context) {
      const rendered = await delegate.render(template, context);
      return await formatter.formatContent('resource-slice.tsx', rendered);
    },
    async renderFile(templatePath, context) {
      const rendered = await delegate.renderFile(templatePath, context);
      return await formatter.formatContent(templatePath, rendered);
    },
  };
}
