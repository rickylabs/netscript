import { TEMPLATE_KEYS, type TemplateKey } from '../../../assets/manifest.ts';

/** Files that the finance starter adds to the ordinary scaffold. */
export function financeFiles(
  _app: string,
  engine: string,
): readonly (readonly [string, TemplateKey])[] {
  return [
    ['contracts/versions/v1/finance.contract.ts', TEMPLATE_KEYS.financeContract],
    [
      'services/finance/src/adapters/drizzle-db.ts',
      engine === 'postgres'
        ? TEMPLATE_KEYS.starterDrizzleDbPostgres
        : TEMPLATE_KEYS.starterDrizzleDbSqlite,
    ],
    ['services/finance/src/adapters/mail.ts', TEMPLATE_KEYS.starterMail],
    ['services/finance/src/main.ts', TEMPLATE_KEYS.financeServiceMain],
    ['services/finance/src/service.ts', TEMPLATE_KEYS.financeServiceSetup],
    ['services/finance/src/router.ts', TEMPLATE_KEYS.financeServiceRouter],
    ['services/finance/src/routers/v1.ts', TEMPLATE_KEYS.financeServiceRouterV1],
    ['services/finance/src/domain/permissions.ts', TEMPLATE_KEYS.financeServiceDomainPermissions],
    ['services/finance/src/domain/money.ts', TEMPLATE_KEYS.financeServiceDomainMoney],
    ['services/finance/src/domain/csv.ts', TEMPLATE_KEYS.financeServiceDomainCsv],
    ['services/finance/src/domain/webhook-url.ts', TEMPLATE_KEYS.financeServiceDomainWebhookUrl],
    ['services/finance/src/domain/expenses.ts', TEMPLATE_KEYS.financeServiceDomainExpenses],
    ['services/finance/src/application/errors.ts', TEMPLATE_KEYS.financeServiceErrors],
    ['services/finance/src/application/accounts.ts', TEMPLATE_KEYS.financeServiceAccounts],
    ['services/finance/src/application/roles.ts', TEMPLATE_KEYS.financeServiceRoles],
    ['services/finance/src/application/invoices.ts', TEMPLATE_KEYS.financeServiceInvoices],
    ['services/finance/src/application/expenses.ts', TEMPLATE_KEYS.financeServiceExpenses],
    ['services/finance/src/application/payments.ts', TEMPLATE_KEYS.financeServicePayments],
    ['services/finance/src/application/imports.ts', TEMPLATE_KEYS.financeServiceImports],
    ['services/finance/src/application/webhooks.ts', TEMPLATE_KEYS.financeServiceWebhooks],
    ['services/finance/src/application/reports.ts', TEMPLATE_KEYS.financeServiceReports],
    ['services/finance/src/adapters/drizzle-audit.ts', TEMPLATE_KEYS.financeServiceAuditStore],
    ['services/finance/src/adapters/drizzle-accounts.ts', TEMPLATE_KEYS.financeServiceAccountStore],
    ['services/finance/src/adapters/drizzle-roles.ts', TEMPLATE_KEYS.financeServiceRoleStore],
    ['services/finance/src/adapters/drizzle-invoices.ts', TEMPLATE_KEYS.financeServiceInvoiceStore],
    ['services/finance/src/adapters/drizzle-expenses.ts', TEMPLATE_KEYS.financeServiceExpenseStore],
    ['services/finance/src/adapters/drizzle-payments.ts', TEMPLATE_KEYS.financeServicePaymentStore],
    ['services/finance/src/adapters/drizzle-imports.ts', TEMPLATE_KEYS.financeServiceImportStore],
    ['services/finance/src/adapters/drizzle-webhooks.ts', TEMPLATE_KEYS.financeServiceWebhookStore],
    ['services/finance/src/adapters/drizzle-reports.ts', TEMPLATE_KEYS.financeServiceReportStore],
    ['services/finance/src/adapters/sign-in.ts', TEMPLATE_KEYS.financeServiceSignIn],
    ['services/finance/src/adapters/workers-queue.ts', TEMPLATE_KEYS.financeServiceWorkersQueue],
    ['services/finance/src/tests/access_test.ts', TEMPLATE_KEYS.financeServiceAccessTest],
    ['services/finance/src/tests/domain_test.ts', TEMPLATE_KEYS.financeServiceDomainTest],
    ['services/finance/src/tests/expenses_test.ts', TEMPLATE_KEYS.financeServiceExpensesTest],
    ['services/finance/src/tests/imports_test.ts', TEMPLATE_KEYS.financeServiceImportsTest],
    ['services/finance/src/tests/roles_test.ts', TEMPLATE_KEYS.financeServiceRolesTest],
    [
      'services/finance/src/tests/sign_in_policy_test.ts',
      TEMPLATE_KEYS.financeServiceSignInPolicyTest,
    ],
    [`database/${engine}/scripts/seed.ts`, TEMPLATE_KEYS.financeSeed],
    ['starter/setup.ts', TEMPLATE_KEYS.financeSetup],
    [
      'starter/steps.ts',
      engine === 'postgres'
        ? TEMPLATE_KEYS.starterSetupStepsPostgres
        : TEMPLATE_KEYS.starterSetupStepsSqlite,
    ],
    ['starter/README.md', TEMPLATE_KEYS.financeReadme],
    ['starter/resources/workers/services.ts', TEMPLATE_KEYS.financeJobServices],
    [
      'starter/resources/workers/jobs/expense-approval.ts',
      TEMPLATE_KEYS.financeExpenseApprovalJob,
    ],
    ['starter/resources/workers/jobs/import-records.ts', TEMPLATE_KEYS.financeImportRecordsJob],
    ['starter/resources/workers/jobs/export-records.ts', TEMPLATE_KEYS.financeExportRecordsJob],
    ['starter/resources/workers/jobs/deliver-webhook.ts', TEMPLATE_KEYS.financeDeliverWebhookJob],
    [
      'starter/resources/sagas/expense-approval/expense-approval-saga.ts',
      TEMPLATE_KEYS.financeExpenseApprovalSaga,
    ],
    [
      'starter/resources/sagas/expense-approval/expense-approval.config.ts',
      TEMPLATE_KEYS.financeExpenseApprovalConfig,
    ],
    [
      'starter/resources/triggers/unfinished-approvals-schedule.ts',
      TEMPLATE_KEYS.financeUnfinishedApprovalsSchedule,
    ],
    [
      'starter/resources/triggers/retry-webhooks-schedule.ts',
      TEMPLATE_KEYS.financeRetryWebhooksSchedule,
    ],
  ];
}
