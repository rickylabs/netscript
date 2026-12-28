import type { ScaffoldResult } from '../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../domain/scaffold/scaffold-options.ts';
import type { Starter, StarterId } from '../../domain/scaffold/starters.ts';
import { scaffoldAnalytics } from './analytics/scaffold-analytics.ts';
import { scaffoldAssistant } from './assistant/scaffold-assistant.ts';
import { scaffoldFinance } from './finance/scaffold-finance.ts';
import { scaffoldShop } from './shop/scaffold-shop.ts';
import type { StarterWriterPorts } from './starter-project.ts';

/** Write the files of one starter into an already scaffolded workspace. */
export type StarterWriter = (
  ports: StarterWriterPorts,
  options: ValidatedInitOptions,
) => Promise<ScaffoldResult>;

const WRITERS: Readonly<Record<StarterId, StarterWriter>> = {
  shop: scaffoldShop,
  assistant: scaffoldAssistant,
  analytics: scaffoldAnalytics,
  finance: scaffoldFinance,
};

/** Compose the selected starter after the unchanged default scaffold phases. */
export function scaffoldStarter(
  ports: StarterWriterPorts,
  starter: Starter,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  return WRITERS[starter.id](ports, options);
}
