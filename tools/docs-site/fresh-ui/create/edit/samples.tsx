/** One small real component for each value of a setting. */
import type { ComponentChildren, VNode } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ActionMenu } from '@netscript/fresh-ui/interactive';
import { Icon, ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';
import { AlertDialog } from '@app/components/ui/alert-dialog.tsx';
import { Avatar } from '@app/components/ui/avatar.tsx';
import { Badge } from '@app/components/ui/badge.tsx';
import { Button } from '@app/components/ui/button.tsx';
import { Calendar } from '@app/components/ui/calendar.tsx';
import { Checkbox } from '@app/components/ui/checkbox.tsx';
import { EmptyState } from '@app/components/ui/empty-state.tsx';
import { FormField } from '@app/components/ui/form-field.tsx';
import { InlineNotice } from '@app/components/ui/inline-notice.tsx';
import { Input } from '@app/components/ui/input.tsx';
import { MenuItems } from '@app/components/ui/menu-items.tsx';
import { Pagination } from '@app/components/ui/pagination.tsx';
import { Progress } from '@app/components/ui/progress.tsx';
import { RadioGroup } from '@app/components/ui/radio-group.tsx';
import { Stepper } from '@app/components/ui/stepper.tsx';
import { Switch } from '@app/components/ui/switch.tsx';
import { ToggleGroup } from '@app/components/ui/toggle-group.tsx';
import {
  COMPONENT_FORMS,
  type FormName,
} from '../../../../../packages/fresh-ui/src/tokens/theme/component-forms.ts';
import type { ChartSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import type { ThemeSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/theme-code.ts';
import { loadStylesheet } from '../../preview-stylesheet.ts';
import { lazy, settingFacts } from '../load.ts';

const isForm = (name: string): name is FormName => Object.hasOwn(COMPONENT_FORMS, name);
const isChart = (name: string): boolean => name.startsWith('chart-');

const charts = lazy(async () => {
  const [module] = await Promise.all([
    import('./chart-samples.tsx'),
    loadStylesheet('more-charts.css'),
  ]);
  return module;
});

/** Load what the samples of a setting need. */
export async function prepareSamples(setting: string): Promise<void> {
  if (isChart(setting)) await charts.get();
  if (isForm(setting)) await loadStylesheet('forms.css');
}

/** The width that a sample is drawn at. It gets smaller to fit its cell. */
const ROOMS: Readonly<Record<string, number>> = {
  fields: 196,
  choices: 170,
  tabs: 190,
  menus: 170,
  dialogs: 230,
  messages: 210,
  steps: 190,
  dates: 172,
  empty: 190,
  meters: 110,
  paging: 150,
  'chart-grid': 104,
  'chart-highlight': 150,
};
const CHART_ROOM = 190;
export function roomOf(name: string): string | undefined {
  const room = ROOMS[name] ?? (isChart(name) ? CHART_ROOM : undefined);
  return room === undefined ? undefined : `${room}px`;
}

const Line = ({ children }: { children: ComponentChildren }): VNode => (
  <div class='tb-row'>{children}</div>
);

/** A button that looks as if the keyboard stands on it. */
function Focused(): VNode {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => host.current!.firstElementChild!.setAttribute('data-state', 'focus'));
  return (
    <div class='tb-row tb-focus' ref={host}>
      <Button>Save</Button>
    </div>
  );
}

/** The first row is the current one, because some forms differ only there. */
function Menu(): VNode {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() =>
    host.current!.querySelector('.ns-menu-items__item')!.setAttribute('aria-selected', 'true')
  );
  return (
    <div class='shop-still-menu' ref={host}>
      <ActionMenu.Root open={false} onOpenChange={() => {}}>
        <ActionMenu.Content class='ns-menu-items__content' aria-label='' inert>
          <MenuItems
            onClose={() => {}}
            items={[
              { id: 'edit', label: 'Edit order', shortcut: 'E' },
              { id: 'copy', label: 'Copy order', shortcut: 'C' },
              { id: 'cancel', label: 'Cancel', shortcut: 'X', intent: 'destructive' },
            ]}
          />
        </ActionMenu.Content>
      </ActionMenu.Root>
    </div>
  );
}

const FORMS: Readonly<Record<FormName, (value: string) => VNode>> = {
  // The icon and the key show the forms that place them.
  buttons: () => (
    <Line>
      <Button data-shortcut='S' icon={<Icon name='check' />}>Save</Button>
      <Button variant='outline'>Edit</Button>
    </Line>
  ),
  focus: () => <Focused />,
  fields: (value) => (
    <FormField label='City' name={`tb-city-${value}`}>
      <Input id={`tb-city-${value}`} name={`tb-city-${value}`} defaultValue='Geneva' />
    </FormField>
  ),
  checks: () => (
    <Line>
      <Checkbox defaultChecked>Paid</Checkbox>
      <Checkbox>Open</Checkbox>
    </Line>
  ),
  switches: () => (
    <Line>
      <Switch defaultChecked>{null}</Switch>
      <Switch>{null}</Switch>
    </Line>
  ),
  choices: (value) => (
    <RadioGroup
      name={`tb-sample-${value}`}
      legend=''
      defaultValue='priority'
      options={[{ value: 'economy', label: 'Economy' }, { value: 'priority', label: 'Priority' }]}
    />
  ),
  tabs: () => (
    <ToggleGroup
      label=''
      variant='segmented'
      size='sm'
      value={['all']}
      items={[
        { value: 'all', label: 'All' },
        { value: 'paid', label: 'Paid' },
        { value: 'sent', label: 'Sent' },
      ]}
    />
  ),
  // A dot or a bar takes the place of the icon.
  badges: (value) => (
    <Badge
      variant='success'
      preferDot
      iconStart={/^(?:dot|bar)$/.test(value) ? undefined : <Icon name='check' />}
    >
      Paid
    </Badge>
  ),
  menus: () => <Menu />,
  dialogs: () => (
    <div class='shop-stage tb-dialog'>
      <AlertDialog
        open={false}
        onOpenChange={() => {}}
        triggerLabel=''
        title='Refund the set?'
        description=''
        cancelLabel='Cancel'
        actionLabel='Refund'
      />
    </div>
  ),
  messages: () => (
    <InlineNotice variant='success' title='SO-10480 shipped'>Aiko has the link.</InlineNotice>
  ),
  paging: () => (
    <Pagination aria-label=''>
      <Pagination.Actions>
        <Pagination.Link href='#'>1</Pagination.Link>
        <Pagination.Link href='#' current>2</Pagination.Link>
        <Pagination.Link href='#'>3</Pagination.Link>
      </Pagination.Actions>
    </Pagination>
  ),
  meters: () => <Progress label='Stock' value={64} />,
  steps: () => (
    <Stepper
      aria-label=''
      steps={[
        { id: 'cart', title: 'Cart', status: 'complete' },
        { id: 'delivery', title: 'Delivery', status: 'current' },
        { id: 'pay', title: 'Pay', status: 'upcoming' },
      ]}
    />
  ),
  dates: () => (
    <div class='tb-week'>
      <Calendar
        mode='range'
        defaultMonth='2026-12-01'
        defaultValue={['2026-12-08', '2026-12-10']}
        today='2026-12-11'
        weekStartsOn={1}
      />
    </div>
  ),
  avatars: () => (
    <Line>
      <Avatar name='Maya Rossi' data-color={2} />
      <Avatar name='Noah Baumann' data-color={4} />
    </Line>
  ),
  empty: () => (
    <EmptyState heading='No returns'>
      <p>New returns appear here.</p>
    </EmptyState>
  ),
};

/** A page with a sidebar and a top bar. One of them has the color of the value. */
function Areas({ value, isTop }: { value: string; isTop: boolean }): VNode {
  const fill = { dark: '#17181b', light: 'var(--ns-muted)', brand: 'var(--ns-primary)' }[value] ??
    'var(--ns-bg)';
  return (
    <svg width='84' height='56' viewBox='0 0 84 56'>
      <rect width='84' height='56' rx='3' fill='var(--ns-card)' />
      <path
        d={isTop ? 'M23 0h58a3 3 0 0 1 3 3v9H23z' : 'M0 3a3 3 0 0 1 3-3h20v56H3a3 3 0 0 1-3-3z'}
        fill={fill}
      />
      <rect
        x='.5'
        y='.5'
        width='83'
        height='55'
        rx='2.5'
        fill='none'
        stroke='var(--ns-border)'
      />
      <path d='M23 0v56M23 12.5h61' stroke='var(--ns-border)' />
    </svg>
  );
}

/** A plain card. Without a value it has the measure of the theme. */
const Paper = ({ style, children }: {
  style?: Readonly<Record<string, string>>;
  children?: ComponentChildren;
}): VNode => <span class='tb-card' style={style}>{children}</span>;

const LINES: Readonly<Record<string, string>> = {
  quiet: 'var(--ns-border-subtle)',
  clear: 'var(--ns-border)',
  ink: 'var(--ns-fg)',
};

function Measure({ name, value }: { name: string; value: string }): VNode | null {
  const { shapes, surfaces } = settingFacts.now!;
  const rounded = (part: 'button' | 'field'): { '--r': string } | undefined =>
    value ? { '--r': `${shapes.corners[value][part]}px` } : undefined;
  switch (name) {
    case 'button-corners':
      return (
        <span class='tb-round' style={rounded('button')}>
          <Button>Save</Button>
        </span>
      );
    case 'field-corners':
      return (
        <span class='tb-round tb-round--field' style={rounded('field')}>
          <Input aria-label='' defaultValue='Geneva' />
        </span>
      );
    case 'card-corners':
      return (
        <Paper
          style={{
            borderRadius: value ? `${shapes.corners[value].card}px` : 'var(--ns-radius-card)',
          }}
        />
      );
    case 'shadows':
      if (!value) return <Paper />;
      // Only menus have a shadow, so the picture shows one.
      if (value === 'menus') {
        return (
          <Paper style={{ border: '0' }}>
            <i style={{ boxShadow: shapes.shadows.menus.menu }} />
          </Paper>
        );
      }
      return <Paper style={{ border: '0', boxShadow: shapes.shadows[value].card }} />;
    case 'borders':
      return (
        <Paper
          style={value
            ? { borderWidth: `${shapes.borders[value] * 1.5}px`, borderColor: 'var(--ns-fg)' }
            : undefined}
        />
      );
    case 'lines':
      return <Paper style={value ? { borderColor: LINES[value] } : undefined} />;
    case 'ground': {
      const scheme = document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
      const [page, card, line] = value
        ? surfaces.grounds[value][scheme]
        : ['var(--ns-bg)', 'var(--ns-card)', 'var(--ns-border)'];
      return (
        <span class='tb-ground' style={{ background: page, borderColor: line }}>
          <i style={{ background: card, borderColor: line }} />
        </span>
      );
    }
    case 'sidebar':
    case 'topbar':
      return <Areas value={value} isTop={name === 'topbar'} />;
    case 'icons':
      return (
        <IconProvider iconSet={ICON_SETS[value as keyof typeof ICON_SETS]}>
          <Line>
            <Icon name='bell' size={22} />
            <Icon name='settings' size={22} />
            <Icon name='search' size={22} />
          </Line>
        </IconProvider>
      );
  }
  return null;
}

interface SampleProps {
  readonly name: string;
  readonly value: string;
  /** The settings of the app, so that a chart keeps its other ones. */
  readonly settings: ThemeSettings;
  /** How the theme draws charts. */
  readonly charts?: ChartSettings;
}

/** What a value looks like. */
export function Sample({ name, value, settings, charts: usual }: SampleProps): VNode {
  if (isForm(name)) {
    return <div {...{ [`data-form-${name}`]: value || undefined }}>{FORMS[name](value)}</div>;
  }
  if (isChart(name)) {
    const { ChartSample } = charts.now!;
    return <ChartSample {...{ name, value, settings, usual }} />;
  }
  return <Measure name={name} value={value} />;
}
