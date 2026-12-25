import { Foundations, ISLANDS } from './gap-foundations-fixture.tsx';
import { PageHeaders } from './gap-page-header-fixture.tsx';
import { SecretKvChips } from './gap-secret-kv-chips-fixture.tsx';
import { DesktopControlsExamples } from './gap-desktop-controls-fixture.tsx';
import { DesktopLifecycleExamples } from './gap-desktop-lifecycle-fixture.tsx';
import { DocsCompositionExamples } from './gap-docs-composition-fixture.tsx';
import {
  ClippedDocsComposition,
  DocsNavigationExamples,
  InsetDesktopContents,
  InsetMobileContents,
  InsetSections,
} from './gap-docs-navigation-fixture.tsx';
import { DocsStructureExamples } from './gap-docs-structure-fixture.tsx';
import { AIInteractionExamples } from './gap-ai-interaction-fixture.tsx';
import { AIExamples } from './gap-ai-fixture.tsx';
import { DataTableExamples } from './gap-data-table-fixture.tsx';
import { StatsGrids } from './gap-stats-grid-fixture.tsx';
import { ContainerLayouts } from './gap-container-layout-fixture.tsx';
import { ShopParts } from './gap-shop-fixture.tsx';
import { ThemeRoles } from './gap-theme-roles-fixture.tsx';
import { ShellExamples } from './gap-shell-fixture.tsx';
import SidebarToggle from '../../packages/fresh-ui/registry/islands/SidebarToggle.tsx';
import { DialogOwnership } from './gap-dialog-ownership-fixture.tsx';
import { Resizables } from './gap-resizable-fixture.tsx';
import { NativeLayouts } from './gap-native-layout-fixture.tsx';
import { CommandPalettes } from './gap-command-palette-fixture.tsx';
import { ProseExamples } from './gap-prose-fixture.tsx';
import { Alerts } from './gap-alert-fixture.tsx';
import { DocsPrimitives } from './gap-docs-primitives-fixture.tsx';
import { CodeBlocks } from './gap-code-block-fixture.tsx';
import { DisplayMotion } from './gap-display-motion-fixture.tsx';
import { DisplayBasics } from './gap-display-basics-fixture.tsx';
import { Overlays } from './gap-overlays-fixture.tsx';
import { Navigation } from './gap-navigation-fixture.tsx';
import { Calendars } from './gap-calendar-fixture.tsx';
import { Forms } from './gap-forms-fixture.tsx';
import { FloatingSurfaces } from './gap-floating-fixture.tsx';
import { NestedMenus } from './gap-nested-menu-fixture.tsx';
import { LinkPreviews } from './gap-link-preview-fixture.tsx';
import { Toasts } from './gap-toast-fixture.tsx';
import { h, hydrate, render, type VNode } from 'preact';
import { useState } from 'preact/hooks';
import { ButtonGroup } from '../../packages/fresh-ui/registry/components/ui/button-group.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { Toggle } from '../../packages/fresh-ui/registry/components/ui/toggle.tsx';
import { ToggleGroup } from '../../packages/fresh-ui/registry/components/ui/toggle-group.tsx';

const parameters = new URLSearchParams(location.search);
const direction = parameters.get('dir') === 'rtl' ? 'rtl' : 'ltr';
document.documentElement.dir = direction;
document.documentElement.dataset.scheme = parameters.get('scheme') === 'dark' ? 'dark' : 'light';

function Actions() {
  const [count, setCount] = useState(0);
  const items = [
    { value: 'all', label: 'All' },
    { value: 'disabled', label: 'Disabled', disabled: true },
    { value: 'open', label: 'Open' },
    { value: 'closed', label: 'Closed' },
  ];
  return (
    <main>
      <h1>Action components</h1>
      <section aria-label='Button group' id='button-group'>
        <ButtonGroup aria-label='Document actions'>
          <Button onClick={() => setCount(count + 1)}>Save</Button>
          <Button>Cancel</Button>
        </ButtonGroup>
        <output aria-label='Saves'>{count}</output>
      </section>
      <section aria-label='Toggle' id='toggle'>
        <Toggle>Bold</Toggle>
        <Toggle disabled>Locked</Toggle>
      </section>
      <section aria-label='Single selection' id='toggle-group'>
        <ToggleGroup label='Status' items={items} defaultValue={['all']} variant='segmented' />
      </section>
      <section aria-label='Multiple selection' id='toggle-multiple'>
        <ToggleGroup label='Formatting' type='multiple' items={items} defaultValue={['all']} />
      </section>
      <section aria-label='Vertical selection' id='toggle-vertical'>
        <ToggleGroup label='Vertical' orientation='vertical' items={items} />
      </section>
      <section aria-label='Sizes' id='sizes'>
        {(['sm', 'md', 'lg'] as const).map((size) => (
          <Toggle key={size} variant='outline' size={size} selected>{size}</Toggle>
        ))}
      </section>
      <Button type='button' id='after'>After components</Button>
      <Forms />
      <Calendars />
      <Navigation />
      <Overlays />
      <DisplayBasics />
      <DisplayMotion />
      <CodeBlocks />
      <DocsPrimitives />
      <Alerts />
      <ProseExamples />
      <CommandPalettes />
      <PageHeaders />
      <SecretKvChips />
      <NativeLayouts />
      <Resizables />
      <DialogOwnership />
    </main>
  );
}
const app = document.getElementById('app')!;
if (parameters.get('fixture') === 'foundations' && parameters.get('ssr') === '1') {
  // Fresh semantics: the page stays server markup and only island roots hydrate, from serialized
  // props, so Preact context from the server tree never reaches them.
  for (const root of app.querySelectorAll<HTMLElement>('[data-island]')) {
    const island = ISLANDS[root.dataset.island as keyof typeof ISLANDS] as (
      props: Record<string, unknown>,
    ) => VNode;
    hydrate(h(island, JSON.parse(root.dataset.props ?? '{}')), root);
  }
} else if (parameters.get('fixture') === 'foundations') {
  // The app-shell fixture owns the whole page (fixed drawer, body scroll lock), so it renders alone.
  render(<Foundations />, app);
} else if (parameters.get('fixture') === 'link-preview') {
  // Its first contact is a part of the tests, so nothing else may listen for the pointer.
  render(<LinkPreviews />, app);
} else if (parameters.get('fixture') === 'floating') {
  // Its menus open against the edges of the page, so it has the page for itself.
  render(<FloatingSurfaces />, app);
} else if (parameters.get('fixture') === 'nested-menus') {
  // Its menus open against the edges of the page, so it has the page for itself.
  render(<NestedMenus />, app);
} else if (parameters.get('fixture') === 'toast') {
  // So does the fixed-position toast, whose lifecycle tests patch timers and listeners.
  render(<Toasts />, app);
} else if (location.pathname === '/docs-composition-shell') {
  hydrate(<DocsCompositionExamples embedded />, document.getElementById('composition-island')!);
} else if (location.pathname === '/desktop-controls') {
  hydrate(<DesktopControlsExamples />, app);
} else if (location.pathname === '/desktop-lifecycle') {
  hydrate(<DesktopLifecycleExamples />, app);
} else if (location.pathname === '/desktop-controls-static') {
  // Preserve native SSR disclosure and every enabled action Tab stop.
} else if (location.pathname === '/docs-composition-static') {
  // This static route intentionally retains its useful server-rendered native controls.
} else if (location.pathname === '/docs-composition') {
  render(
    <main>
      <DocsCompositionExamples />
    </main>,
    document.body,
  );
} else if (location.pathname === '/docs-navigation-inset-static') {
  hydrate(<InsetDesktopContents />, document.getElementById('inset-desktop-island')!);
  hydrate(<InsetMobileContents />, document.getElementById('inset-mobile-island')!);
  hydrate(<InsetSections />, document.getElementById('inset-sections-island')!);
} else if (location.pathname === '/docs-navigation-composition') {
  render(<ClippedDocsComposition />, document.body);
} else if (location.pathname === '/shell-static') {
  hydrate(<SidebarToggle />, document.getElementById('standalone-toggle')!);
} else if (location.pathname === '/ai-interaction-static') {
  hydrate(<AIInteractionExamples />, document.body);
} else if (location.pathname === '/docs-navigation') {
  render(<DocsNavigationExamples />, document.body);
} else if (location.pathname === '/docs-structure') {
  render(<DocsStructureExamples />, document.body);
} else if (location.pathname === '/ai-interaction') {
  render(<AIInteractionExamples />, document.body);
} else if (location.pathname === '/ai-static') {
  hydrate(<AIExamples />, document.body);
} else if (location.pathname === '/ai') {
  render(<AIExamples />, document.body);
} else if (location.pathname === '/data-table') {
  render(<DataTableExamples />, app);
} else if (location.pathname === '/stats-grid') {
  render(<StatsGrids />, app);
} else if (location.pathname === '/container-layout') {
  render(<ContainerLayouts />, app);
} else if (location.pathname === '/shop') {
  render(<ShopParts />, app);
} else if (location.pathname === '/theme-roles') {
  render(<ThemeRoles />, app);
} else if (location.pathname === '/shell') {
  document.body.style.padding = '0';
  render(<ShellExamples />, app);
} else render(<Actions />, app);
