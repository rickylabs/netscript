/**
 * Browser adapters for registered source styles. Plain data, so both the Node Playwright config
 * and the Deno fixture server read it. A registered style without an adapter fails closed.
 */
import {
  type SourceStyleRegistration,
  sourceStyleRegistrations,
} from '../../packages/fresh-ui/tests/contracts/styles.ts';

/** How the fixture server renders one source style. */
export interface BrowserStyleAdapter {
  /** Theme and token sheets under packages/fresh-ui, loaded first. */
  readonly themeFiles: readonly string[];
  /** Directory under packages/fresh-ui whose component sheets load next. */
  readonly componentDir: string;
  /** Support sheets loaded last, as in an installed app. */
  readonly supportFiles: readonly string[];
  /** Fixture bundle built from this style's real sources. */
  readonly bundle: string;
}

/** Utility's real composition is its adapter; no other source style exists yet. */
export const browserStyleAdapters: Readonly<Record<string, BrowserStyleAdapter>> = {
  Utility: {
    themeFiles: [
      'registry/theme/tokens.css',
      'registry/theme/theme-bridge.css',
      'registry/theme/presets/studio-utility.css',
    ],
    componentDir: 'registry/components/ui/',
    // Copied PageHeader/SidebarShell/Breadcrumb depend on this registered layout support item.
    // Its equal-specificity layout rules win when it loads after the component sheets (for
    // example hiding the `.ns-btn` mobile sidebar trigger on desktop).
    supportFiles: ['registry/styles/layouts.css', 'registry/islands/link-preview.css'],
    bundle: 'test-results/gap-fixture.js',
  },
};

/** Return every registered style with its adapter, or throw for a missing or stray adapter. */
export function registeredBrowserStyles(): readonly (SourceStyleRegistration & {
  readonly adapter: BrowserStyleAdapter;
})[] {
  const missing = sourceStyleRegistrations.filter((style) => !browserStyleAdapters[style.id]);
  const stray = Object.keys(browserStyleAdapters).filter((id) =>
    !sourceStyleRegistrations.some((style) => style.id === id)
  );
  if (missing.length || stray.length) {
    throw new Error(
      `Browser style adapters must match registered source styles; missing: ${
        missing.map((style) => style.id).join(', ') || 'none'
      }; unregistered: ${stray.join(', ') || 'none'}`,
    );
  }
  return sourceStyleRegistrations.map((style) => ({
    ...style,
    adapter: browserStyleAdapters[style.id],
  }));
}
