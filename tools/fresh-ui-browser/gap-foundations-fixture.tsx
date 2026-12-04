import { useState } from 'preact/hooks';
import {
  defineIconSet,
  Icon,
  ICON_SETS,
  IconProvider,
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

function LoadingButton({ label, size }: { label: string; size: 'sm' | 'md' }) {
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <div data-fixture={`loading-${size}`}>
      <Button
        size={size}
        type='submit'
        loading={busy}
        icon={<Icon name='plus' size={size === 'sm' ? 14 : 16} />}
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

function FoundationContent() {
  return (
    <>
      <h1>Foundation fixtures</h1>
      <section aria-label='Loading buttons' id='loading-buttons'>
        <form onSubmit={(event) => event.preventDefault()}>
          <LoadingButton label='Save' size='md' />
          <LoadingButton label='Apply' size='sm' />
        </form>
        <Spinner label='Loading report' />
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
    </>
  );
}

/** Real SidebarShell + SidebarToggle owner, with Button/Spinner/Icon foundation fixtures. */
export function Foundations() {
  return (
    <SidebarShell
      pathname='/orders'
      brand={<span>Fixture workspace</span>}
      navLabel='Workspace navigation'
      navigation={[
        {
          label: 'Workspace',
          items: [
            { href: '#overview', label: 'Overview' },
            { href: '#orders', label: 'Orders', isActive: () => true },
          ],
        },
        { label: 'Account', items: [{ href: '#settings', label: 'Settings' }] },
      ]}
      topbarStart={<SidebarToggle />}
      topbarEnd={<a href='#help'>Help</a>}
    >
      <FoundationContent />
    </SidebarShell>
  );
}
