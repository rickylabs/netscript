import { Foundations, ISLANDS } from './gap-foundations-fixture.tsx';
import { PageHeaders } from './gap-page-header-fixture.tsx';
import { SecretKvChips } from './gap-secret-kv-chips-fixture.tsx';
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
      <button type='button' id='after'>After components</button>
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
} else {
  // The app-shell fixture owns the whole page (fixed drawer, body scroll lock), so it renders alone;
  // so does the fixed-position toast, whose lifecycle tests patch timers and listeners.
  const fixture = parameters.get('fixture');
  render(
    fixture === 'foundations' ? <Foundations /> : fixture === 'toast' ? <Toasts /> : <Actions />,
    app,
  );
}
