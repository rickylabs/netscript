import { TEMPLATE_KEYS, type TemplateKey } from '../../../assets/manifest.ts';

/** Service, database, background and script files that the analytics starter adds to a project. */
export function analyticsFiles(
  app: string,
  engine: string,
): readonly (readonly [string, TemplateKey])[] {
  return [
    ['contracts/versions/v1/analytics.contract.ts', TEMPLATE_KEYS.analyticsContract],
    ['services/analytics/src/main.ts', TEMPLATE_KEYS.analyticsServiceMain],
    ['services/analytics/src/service.ts', TEMPLATE_KEYS.analyticsServiceSetup],
    ['services/analytics/src/router.ts', TEMPLATE_KEYS.analyticsServiceRouter],
    ['services/analytics/src/routers/v1.ts', TEMPLATE_KEYS.analyticsServiceRouterV1],
    ['services/analytics/src/access_test.ts', TEMPLATE_KEYS.analyticsServiceAccessTest],
    ['services/analytics/src/domain/visitor.ts', TEMPLATE_KEYS.analyticsServiceVisitor],
    ['services/analytics/src/domain/visitor_test.ts', TEMPLATE_KEYS.analyticsServiceVisitorTest],
    ['services/analytics/src/domain/address.ts', TEMPLATE_KEYS.analyticsServiceAddress],
    ['services/analytics/src/domain/address_test.ts', TEMPLATE_KEYS.analyticsServiceAddressTest],
    ['services/analytics/src/domain/user-agent.ts', TEMPLATE_KEYS.analyticsServiceUserAgent],
    [
      'services/analytics/src/domain/user-agent_test.ts',
      TEMPLATE_KEYS.analyticsServiceUserAgentTest,
    ],
    ['services/analytics/src/domain/visits.ts', TEMPLATE_KEYS.analyticsServiceVisits],
    ['services/analytics/src/domain/visits_test.ts', TEMPLATE_KEYS.analyticsServiceVisitsTest],
    ['services/analytics/src/domain/report.ts', TEMPLATE_KEYS.analyticsServiceReport],
    ['services/analytics/src/domain/report_test.ts', TEMPLATE_KEYS.analyticsServiceReportTest],
    ['services/analytics/src/domain/funnel.ts', TEMPLATE_KEYS.analyticsServiceFunnel],
    ['services/analytics/src/domain/funnel_test.ts', TEMPLATE_KEYS.analyticsServiceFunnelTest],
    ['services/analytics/src/application/accounts.ts', TEMPLATE_KEYS.analyticsServiceAccounts],
    ['services/analytics/src/application/errors.ts', TEMPLATE_KEYS.analyticsServiceErrors],
    ['services/analytics/src/application/intake.ts', TEMPLATE_KEYS.analyticsServiceIntake],
    ['services/analytics/src/application/intake_test.ts', TEMPLATE_KEYS.analyticsServiceIntakeTest],
    ['services/analytics/src/application/totals.ts', TEMPLATE_KEYS.analyticsServiceTotals],
    ['services/analytics/src/application/totals_test.ts', TEMPLATE_KEYS.analyticsServiceTotalsTest],
    ['services/analytics/src/application/workspaces.ts', TEMPLATE_KEYS.analyticsServiceWorkspaces],
    [
      'services/analytics/src/application/workspaces_test.ts',
      TEMPLATE_KEYS.analyticsServiceWorkspacesTest,
    ],
    ['services/analytics/src/application/sites.ts', TEMPLATE_KEYS.analyticsServiceSites],
    ['services/analytics/src/application/sites_test.ts', TEMPLATE_KEYS.analyticsServiceSitesTest],
    ['services/analytics/src/application/funnels.ts', TEMPLATE_KEYS.analyticsServiceFunnels],
    ['services/analytics/src/application/reports.ts', TEMPLATE_KEYS.analyticsServiceReports],
    [
      'services/analytics/src/application/reports_test.ts',
      TEMPLATE_KEYS.analyticsServiceReportsTest,
    ],
    [
      'services/analytics/src/adapters/prisma-workspaces.ts',
      TEMPLATE_KEYS.analyticsServiceWorkspaceStore,
    ],
    ['services/analytics/src/adapters/prisma-sites.ts', TEMPLATE_KEYS.analyticsServiceSiteStore],
    ['services/analytics/src/adapters/prisma-events.ts', TEMPLATE_KEYS.analyticsServiceEventStore],
    ['services/analytics/src/adapters/prisma-totals.ts', TEMPLATE_KEYS.analyticsServiceTotalsStore],
    [
      'services/analytics/src/adapters/prisma-reports.ts',
      TEMPLATE_KEYS.analyticsServiceReportStore,
    ],
    [
      'services/analytics/src/adapters/workers-queue.ts',
      TEMPLATE_KEYS.analyticsServiceWorkersQueue,
    ],
    [`database/${engine}/scripts/seed.ts`, TEMPLATE_KEYS.analyticsSeed],
    ['workers/services.ts', TEMPLATE_KEYS.analyticsJobServices],
    ['workers/jobs/store-events.ts', TEMPLATE_KEYS.analyticsStoreEventsJob],
    ['workers/jobs/build-totals.ts', TEMPLATE_KEYS.analyticsBuildTotalsJob],
    ['triggers/totals-schedule.ts', TEMPLATE_KEYS.analyticsTotalsSchedule],
    [`apps/${app}/static/collect.js`, TEMPLATE_KEYS.analyticsCollectScript],
  ];
}
