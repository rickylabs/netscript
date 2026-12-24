import type { DbEngineChoice } from '../db-engine.ts';
import { ScaffoldValidationError } from '../errors.ts';
import type { InitOptions } from './scaffold-options.ts';

/** Identifiers of the starters that the CLI can write. */
export type StarterId = 'shop' | 'assistant' | 'analytics' | 'finance';

/** A complete application that `netscript init --from` creates. */
export interface Starter {
  /** Stable name accepted by `--from`. */
  readonly id: StarterId;
  /** Starting theme from the theme builder. An explicit --preset always wins. */
  readonly preset: string;
  /** Product name used by the storefront and the workspace navigation. */
  readonly brand: string;
  /** Earlier names that `--from` still accepts. */
  readonly aliases: readonly string[];
  /** Name shown to people. */
  readonly name: string;
  /** One sentence that says what the application contains. */
  readonly description: string;
  /** Supported database engines. The first one is the default. */
  readonly databases: readonly [DbEngineChoice, ...DbEngineChoice[]];
  /** The service and the domain model that the ordinary scaffold writes for the starter. */
  readonly service: { readonly name: string; readonly model: string };
}

/** An online shop for one seller or more. */
export const SHOP_STARTER: Starter = {
  id: 'shop',
  brand: 'Forma',
  preset:
    'ns2_studio-utility.primary-a33b19.gray-sand.ground-paper.body-dm-sans.heading-instrument-sans.chart-marks-solid.chart-axis-left.chart-readout-card.chart-curve-smooth',
  aliases: ['showcase'],
  name: 'Shop',
  description:
    'An online shop with a storefront, a checkout, a back office and an order assistant.',
  databases: ['sqlite', 'postgres'],
  service: { name: 'shop', model: 'Order' },
};

/** An AI assistant that keeps chats, notes and tasks. */
export const ASSISTANT_STARTER: Starter = {
  id: 'assistant',
  brand: 'Cove',
  preset:
    'ns2_studio-cloud.primary-08705b.gray-mist.ground-soft.body-figtree.heading-dm-sans.chart-marks-solid.chart-grid-lines',
  aliases: [],
  name: 'Assistant',
  description: 'An AI assistant with chats, notes, planned tasks and changes that you approve.',
  databases: ['sqlite', 'postgres'],
  service: { name: 'assistant', model: 'Thread' },
};

/** Web analytics for several workspaces with their own websites. */
export const ANALYTICS_STARTER: Starter = {
  id: 'analytics',
  brand: 'Relay',
  preset:
    'ns2_studio-ledger.primary-4542c6.gray-slate.ground-soft.body-inter.number-font-geist.chart-axis-left.chart-readout-card.chart-curve-smooth',
  aliases: [],
  name: 'Analytics',
  description: 'Web analytics without cookies, for several workspaces with members and websites.',
  databases: ['sqlite', 'postgres'],
  service: { name: 'analytics', model: 'Site' },
};

/** Finance back office with invoices, expense approvals, custom roles, webhooks, and audit log. */
export const FINANCE_STARTER: Starter = {
  id: 'finance',
  brand: 'Alder',
  preset:
    'ns2_studio-cloud.primary-0f624c.gray-stone.ground-soft.body-ibm-plex-sans.heading-instrument-sans.number-font-ibm-plex-sans.corners-medium.density-comfortable.avatars-tone.steps-circles.chart-marks-solid.chart-grid-dashed.chart-readout-dark.chart-time-area.chart-share-bubbles.chart-ranking-trends.chart-spread-dots.shadows-none.lines-clear',
  aliases: [],
  name: 'Finance',
  description:
    'A finance back office with invoices, expense approvals, payments, custom roles, webhooks and an append-only audit log.',
  databases: ['sqlite', 'postgres'],
  service: { name: 'finance', model: 'Invoice' },
};

/** Apply the fixed choices of a starter before the ordinary scaffold validation. */
export function applyStarter(starter: Starter, options: InitOptions): InitOptions {
  const { databases, service } = starter;
  if (options.noAspire) {
    throw new ScaffoldValidationError(
      `The starter "${starter.id}" needs Aspire. Remove --no-aspire.`,
    );
  }
  if (options.databaseDriver && options.databaseDriver !== 'drizzle') {
    throw new ScaffoldValidationError(
      `The starter "${starter.id}" uses Drizzle. Remove --database-driver ${options.databaseDriver}.`,
    );
  }
  if (options.dbEngine && !databases.includes(options.dbEngine)) {
    throw new ScaffoldValidationError(
      `The starter "${starter.id}" supports ${
        databases.map((engine) => `--db ${engine}`).join(' or ')
      }.`,
    );
  }
  if (
    (options.serviceName && options.serviceName !== service.name) ||
    (options.modelName && options.modelName !== service.model)
  ) {
    throw new ScaffoldValidationError(
      `The starter "${starter.id}" uses the service "${service.name}" with the model ` +
        `"${service.model}". Remove --service-name and --model-name.`,
    );
  }
  return {
    ...options,
    cache: options.cache ?? false,
    databaseDriver: 'drizzle',
    dbEngine: options.dbEngine ?? databases[0],
    includeExampleService: true,
    serviceName: service.name,
    modelName: service.model,
  };
}
