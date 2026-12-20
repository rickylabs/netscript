/** Provider assembly: imports real Preact sources, so registration metadata lives in styles.ts. */
import { notificationFixtures } from './utility-notifications.tsx';
import { desktopControlFixtures, desktopControlKeyboard } from './utility-desktop-controls.tsx';
import {
  desktopLifecycleFixtures,
  desktopLifecycleKeyboard,
} from './utility-desktop-lifecycle.tsx';
import { docsCompositionFixtures, docsCompositionKeyboard } from './utility-docs-composition.tsx';
import { docsNavigationFixtures, docsNavigationKeyboard } from './utility-docs-navigation.tsx';
import { docsStructureFixtures, docsStructureKeyboard } from './utility-docs-structure.tsx';
import { aiInteractionFixtures, aiInteractionKeyboard } from './utility-ai-interaction.tsx';
import { aiFixtures, aiKeyboard } from './utility-ai.tsx';
import { dataTableFixtures, dataTableKeyboard } from './utility-data-table.tsx';
import { statsGridFixtures, statsGridKeyboard } from './utility-stats-grid.tsx';
import { shellFixtures, shellKeyboard } from './utility-shell.tsx';
import { resizableFixtures, resizableKeyboard } from './utility-resizable.tsx';
import { nativeLayoutFixtures, nativeLayoutKeyboard } from './utility-native-layout.tsx';
import { pageHeaderFixtures, pageHeaderKeyboard } from './utility-page-header.tsx';
import { commandPaletteFixtures, commandPaletteKeyboard } from './utility-command-palette.tsx';
import { alertFixtures, alertKeyboard } from './utility-alert.tsx';
import { docsPrimitiveFixtures, docsPrimitiveKeyboard } from './utility-docs-primitives.tsx';
import { codeBlockFixtures, codeBlockKeyboard } from './utility-code-block.tsx';
import { displayMotionFixtures, displayMotionKeyboard } from './utility-display-motion.tsx';
import { displayBasicFixtures, displayBasicKeyboard } from './utility-display-basics.tsx';
import { overlayFixtures, overlayKeyboard } from './utility-overlays.tsx';
import { navigationFixtures, navigationKeyboard } from './utility-navigation.tsx';
import { calendarFixtures, calendarKeyboard } from './utility-calendar.tsx';
import { formFixtures, formKeyboard } from './utility-forms.tsx';
import { actionFixtures, actionKeyboard } from './utility-actions.tsx';
import { componentContracts } from '../../contracts.ts';
import { basicFixtures } from './utility-basic.tsx';
import { compositeFixtures } from './utility-composites.tsx';
import { proseFixture, proseKeyboard } from './utility-prose.ts';
import { shopFixtures, shopKeyboard } from './utility-shop.tsx';
import { registryFormFixtures } from './utility-registry-forms.tsx';
import { registryAgentUiFixtures } from './utility-registry-agent-ui.tsx';
import type { ContractStyleProvider } from './style-provider.ts';
import freshUiRegistry from '../../registry.json' with { type: 'json' };
import { getStyleExtensions, validateRegistry } from '../../registry-v2.ts';
import type { RegistryItem } from '../../registry-v2.ts';

const registry = validateRegistry(freshUiRegistry);

function sourceStyleItem(name: string): RegistryItem {
  const item = registry.items.find((candidate) => candidate.name === name);
  if (!item) throw new Error(`Registered source style item ${name} is missing from registry.json`);
  return item;
}

/** Utility's real composition: actual sources, the shared catalog and its registry declarations. */
const utility: ContractStyleProvider = {
  style: 'Utility',
  registryItem: 'style-utility',
  extensions: getStyleExtensions(sourceStyleItem('style-utility')),
  // The canonical catalog itself: comparing it is the identity until a second style lands.
  contracts: componentContracts.components,
  fixtures: [
    ...basicFixtures,
    ...compositeFixtures,
    ...actionFixtures,
    ...formFixtures,
    ...calendarFixtures,
    ...navigationFixtures,
    ...overlayFixtures,
    ...displayBasicFixtures,
    ...displayMotionFixtures,
    ...codeBlockFixtures,
    ...docsPrimitiveFixtures,
    ...alertFixtures,
    ...commandPaletteFixtures,
    ...pageHeaderFixtures,
    ...nativeLayoutFixtures,
    ...resizableFixtures,
    ...shellFixtures,
    ...statsGridFixtures,
    ...dataTableFixtures,
    ...aiFixtures,
    ...aiInteractionFixtures,
    ...docsStructureFixtures,
    ...docsNavigationFixtures,
    ...docsCompositionFixtures,
    ...desktopControlFixtures,
    ...desktopLifecycleFixtures,
    proseFixture,
    ...registryFormFixtures,
    ...registryAgentUiFixtures,
    ...notificationFixtures,
    ...shopFixtures,
  ],
  // Not read by any contract test yet; keyboard behavior is exercised by the gap browser specs.
  keyboard: [
    ...actionKeyboard,
    ...formKeyboard,
    ...calendarKeyboard,
    ...navigationKeyboard,
    ...overlayKeyboard,
    ...displayBasicKeyboard,
    ...displayMotionKeyboard,
    ...codeBlockKeyboard,
    ...docsPrimitiveKeyboard,
    ...alertKeyboard,
    ...commandPaletteKeyboard,
    ...pageHeaderKeyboard,
    ...nativeLayoutKeyboard,
    ...resizableKeyboard,
    ...shellKeyboard,
    ...statsGridKeyboard,
    ...dataTableKeyboard,
    ...aiKeyboard,
    ...aiInteractionKeyboard,
    ...docsStructureKeyboard,
    ...docsNavigationKeyboard,
    ...docsCompositionKeyboard,
    ...desktopControlKeyboard,
    ...desktopLifecycleKeyboard,
    ...proseKeyboard,
    ...shopKeyboard,
  ],
};

/** Exactly one complete provider per registered source style; see `styles.ts`. */
export const contractStyleProviders: readonly ContractStyleProvider[] = [utility];
