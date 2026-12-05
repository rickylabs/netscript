import { h, type VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  defineIconSet,
  Icon,
  ICON_SETS,
  IconProvider,
  type IconSet,
} from '../../packages/fresh-ui/primitives.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { SidebarShell } from '../../packages/fresh-ui/registry/components/ui/sidebar-shell.tsx';
import { Spinner } from '../../packages/fresh-ui/registry/components/ui/spinner.tsx';
import SidebarToggle from '../../packages/fresh-ui/registry/islands/SidebarToggle.tsx';

/** App-owned glyphs on their own grid, as a consumer icon set would ship them. */
const appIconSet = defineIconSet({
  id: 'fixture-app',
  viewBox: '0 0 16 16',
  strokeLinecap: 'butt',
  strokeLinejoin: 'miter',
  glyphs: { check: ['M2.5 8.5 6 12l7.5-8'] },
});

const STROKE_SIZES = [14, 16, 20, 24] as const;

/**
 * Island following the documented IconProvider pattern: Preact context does not cross the Fresh
 * server-to-island boundary, so the island takes its icon set as a serializable prop and provides
 * it inside itself. Without `iconSet` it relies on context alone (the negative control).
 */
function IconSetIsland({ label, iconSet }: { label: string; iconSet?: IconSet }): VNode {
  const [rendered, setRendered] = useState(false);
  const icons = (
    <>
      <Icon name='check' aria-label={`${label} server check`} />
      {rendered && <Icon name='check' aria-label={`${label} client check`} />}
      <button type='button' onClick={() => setRendered(true)}>Render {label} icon</button>
    </>
  );
  return (
    <span data-icon-island={label}>
      {iconSet ? <IconProvider iconSet={iconSet}>{icons}</IconProvider> : icons}
    </span>
  );
}

/** Island components hydrated by `?ssr=1`, keyed by their `data-island` name. */
export const ISLANDS = { SidebarToggle, IconSetIsland } as const;

type IslandName = keyof typeof ISLANDS;
type IslandProps<N extends IslandName> = Parameters<(typeof ISLANDS)[N]>[0];

/** Fresh-style island root: serialized props beside server markup; `display: contents` is inert. */
function Island<N extends IslandName>({ name, props }: { name: N; props: IslandProps<N> }) {
  const component = ISLANDS[name] as (props: IslandProps<N>) => VNode;
  return (
    <div data-island={name} data-props={JSON.stringify(props)} style={{ display: 'contents' }}>
      {h(component, props)}
    </div>
  );
}

function LoadingButton({ label, size }: { label: string; size: 'sm' | 'md' | 'lg' }) {
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <div data-fixture={`loading-${size}`}>
      <Button
        size={size}
        type='submit'
        loading={busy}
        icon={<Icon name='plus' />}
        onClick={() => {
          setCount((value) => value + 1);
          setBusy(true);
        }}
      >
        {label}
      </Button>
      <output aria-label={`${label} activations`}>{count}</output>
      <button type='button' onClick={() => setBusy(false)}>Finish {label}</button>
    </div>
  );
}

/** One text field and its submit Button: Enter submits implicitly through the default button. */
function ImplicitSubmitForm() {
  const [busy, setBusy] = useState(false);
  return (
    <div data-fixture='implicit-submit'>
      <form aria-label='Find order' onSubmit={(event) => event.preventDefault()}>
        <label>
          Order number <input name='order' type='text' />
        </label>
        <Button type='submit' loading={busy}>Find order</Button>
      </form>
      <button type='button' onClick={() => setBusy(true)}>Start finding</button>
      <button type='button' onClick={() => setBusy(false)}>Finish finding</button>
    </div>
  );
}

function FoundationContent() {
  return (
    <>
      <h1>Foundation fixtures</h1>
      <section aria-label='Loading buttons' id='loading-buttons'>
        <form onSubmit={(event) => event.preventDefault()}>
          <LoadingButton label='Save' size='md' />
          <LoadingButton label='Apply' size='sm' />
          <LoadingButton label='Create' size='lg' />
        </form>
        <Spinner label='Loading report' />
      </section>
      <section aria-label='Implicit submission' id='implicit-submit'>
        <ImplicitSubmitForm />
      </section>
      <section aria-label='Icon strokes' id='icon-strokes'>
        {STROKE_SIZES.map((size) => (
          <span key={size} data-stroke-size={size} style={{ display: 'inline-flex' }}>
            <Icon name='minus' size={size} />
          </span>
        ))}
      </section>
      <section aria-label='Icon sets' id='icon-sets'>
        <Icon name='check' aria-label='Default check' />
        <Icon name='check' iconSet={ICON_SETS.sharp} aria-label='Sharp check' />
        <IconProvider iconSet={appIconSet}>
          <Icon name='check' aria-label='App check' size={16} />
          <Icon name='search' aria-label='Fallback search' />
          <Icon name='check' iconSet={ICON_SETS.geometric} title='Geometric check' />
          <Icon name='bell' data-testid='decorative-bell' />
        </IconProvider>
      </section>
      <section aria-label='Icon dots' id='icon-dots'>
        <Icon name='info' iconSet={ICON_SETS.geometric} size={24} aria-label='Geometric info' />
      </section>
      <section aria-label='Icon islands' id='icon-islands'>
        {/* Server-side provider: reaches island markup during SSR, never the hydrated island. */}
        <IconProvider iconSet={appIconSet}>
          <Island name='IconSetIsland' props={{ label: 'Prop set', iconSet: appIconSet }} />
          <Island name='IconSetIsland' props={{ label: 'Context only' }} />
        </IconProvider>
      </section>
    </>
  );
}

type FixturePage = 'home' | 'billing';

function currentPage(): FixturePage {
  if (typeof location === 'undefined') return 'home';
  return new URLSearchParams(location.search).get('page') === 'billing' ? 'billing' : 'home';
}

/** Real SidebarShell + SidebarToggle owner, with Button/Spinner/Icon foundation fixtures. */
export function Foundations() {
  const [page, setPage] = useState<FixturePage>(currentPage);
  const [toggleMounted, setToggleMounted] = useState(true);

  useEffect(() => {
    // A client router standing in for Fresh partial navigation: a route link pushes a real history
    // entry and replaces the whole shell, unmounting the old SidebarToggle island with it.
    const navigate = (event: MouseEvent) => {
      const link = event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href^="?fixture=foundations"]')
        : null;
      if (!link || event.defaultPrevented) return;
      event.preventDefault();
      history.pushState(null, '', link.href);
      setPage(currentPage());
    };
    const syncPage = () => setPage(currentPage());
    // Test hook: drop only the toggle island while the shell stays mounted.
    const unmountToggle = () => setToggleMounted(false);
    document.addEventListener('click', navigate);
    globalThis.addEventListener('popstate', syncPage);
    globalThis.addEventListener('fixture:unmount-sidebar-toggle', unmountToggle);
    return () => {
      document.removeEventListener('click', navigate);
      globalThis.removeEventListener('popstate', syncPage);
      globalThis.removeEventListener('fixture:unmount-sidebar-toggle', unmountToggle);
    };
  }, []);

  const billing = page === 'billing';
  return (
    <SidebarShell
      key={page}
      pathname={billing ? '/billing' : '/orders'}
      brand={<span>Fixture workspace</span>}
      navLabel='Workspace navigation'
      navigation={[
        {
          label: 'Workspace',
          items: [
            { href: '#overview', label: 'Overview' },
            { href: '#orders', label: 'Orders', isActive: () => !billing },
          ],
        },
        {
          label: 'Account',
          items: [
            { href: '#settings', label: 'Settings' },
            {
              href: '?fixture=foundations&page=billing',
              label: 'Billing',
              isActive: () => billing,
            },
          ],
        },
      ]}
      topbarStart={toggleMounted ? <Island name='SidebarToggle' props={{}} /> : null}
      topbarEnd={<a href='#help'>Help</a>}
    >
      {billing ? <h1>Billing</h1> : <FoundationContent />}
    </SidebarShell>
  );
}
