// deno-fmt-ignore-file The line breaks of the region belong to the page.
import {
  type DatabaseSpaceContribution,
  definePlugin,
  type SdkClientContributionReference,
} from '@netscript/plugin/config';
import { workersPlugin } from '@netscript/plugin-workers';

declare const billingClient: SdkClientContributionReference;
declare const billingSpace: DatabaseSpaceContribution;

// #region sample
export const billingPlugin = definePlugin('@acme/plugin-billing', '1.0.0')
  .withFrontend({ export: './frontend', framework: 'fresh' }) //@pages
  .withSdkClients([billingClient]) //@sdk
  .withService({ name: 'billing-api', entrypoint: './services/main.ts' }) //@api
  .withBackgroundProcessor({ name: 'invoice-sender', entrypoint: './bin/send.ts' }) //@worker
  .withStreamTopics([{ name: 'billing.invoices', subject: 'billing.invoices.*' }]) //@stream
  .withDatabaseSpaces([billingSpace]) //@tables
  .withRuntimeConfigTopics([{ name: 'billing' }]) //@settings
  .withDoctor('./doctor.ts') //@checks
  .withDependencies({ workers: workersPlugin }) //@needs
  .build();
// #endregion
