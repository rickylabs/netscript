/** Every state of the component families that the NetScript theme draws, on one page. */
import type { ComponentChildren, JSX } from 'preact';
import { Badge } from '../../packages/fresh-ui/registry/components/ui/badge.tsx';
import { Button } from '../../packages/fresh-ui/registry/components/ui/button.tsx';
import { IconButton } from '../../packages/fresh-ui/registry/components/ui/icon-button.tsx';
import { ButtonGroup } from '../../packages/fresh-ui/registry/components/ui/button-group.tsx';
import { Input } from '../../packages/fresh-ui/registry/components/ui/input.tsx';
import { Textarea } from '../../packages/fresh-ui/registry/components/ui/textarea.tsx';
import { FormField } from '../../packages/fresh-ui/registry/components/ui/form-field.tsx';
import { Select } from '../../packages/fresh-ui/registry/components/ui/select.tsx';
import { Checkbox } from '../../packages/fresh-ui/registry/components/ui/checkbox.tsx';
import { RadioGroup } from '../../packages/fresh-ui/registry/components/ui/radio-group.tsx';
import { Switch } from '../../packages/fresh-ui/registry/components/ui/switch.tsx';
import { Card } from '../../packages/fresh-ui/registry/components/ui/card.tsx';
import { AlertDialog } from '../../packages/fresh-ui/registry/components/ui/alert-dialog.tsx';
import { MenuItems } from '../../packages/fresh-ui/registry/components/ui/menu-items.tsx';
import {
  NETSCRIPT_ICONS,
  NETSCRIPT_MARKS,
} from '../../packages/fresh-ui/registry/lib/netscript-icons.ts';
import { ActionMenu, Dialog, Popover, Sheet, Tabs, Tooltip } from '@netscript/fresh-ui/interactive';
import { Icon, IconProvider } from '@netscript/fresh-ui/primitives';

/** Pseudo-classes that the test forces on the control of a case. */
const FORCED = {
  hover: 'hover',
  pressed: 'hover active',
  focus: 'focus focus-visible',
  open: 'open',
} as const;

type Forced = keyof typeof FORCED;

function Case(
  { name, force, width, children }: {
    name: string;
    force?: Forced;
    width?: number;
    children: ComponentChildren;
  },
): JSX.Element {
  return (
    <div
      class='case'
      data-case={name}
      data-force={force && FORCED[force]}
      style={width ? { inlineSize: `${width}px` } : undefined}
    >
      {children}
    </div>
  );
}

function Family({ id, children }: { id: string; children: ComponentChildren }): JSX.Element {
  return (
    <section data-family={id} aria-label={id}>
      <h2>{id}</h2>
      <div class='cases'>{children}</div>
    </section>
  );
}

const TONES = ['primary', 'secondary', 'ghost', 'destructive'] as const;
const SIZES = ['sm', 'md', 'lg'] as const;
const FORCES = ['hover', 'pressed', 'focus'] as const;

function Buttons(): JSX.Element {
  return (
    <Family id='button'>
      {SIZES.flatMap((size) =>
        TONES.flatMap((variant) => [
          <Case key={`${size} ${variant} rest`} name={`${size} ${variant} rest`}>
            <Button size={size} variant={variant}>Refund</Button>
          </Case>,
          ...FORCES.map((force) => (
            <Case
              key={`${size} ${variant} ${force}`}
              name={`${size} ${variant} ${force}`}
              force={force}
            >
              <Button size={size} variant={variant}>Refund</Button>
            </Case>
          )),
          <Case key={`${size} ${variant} disabled`} name={`${size} ${variant} disabled`}>
            <Button size={size} variant={variant} disabled>Refund</Button>
          </Case>,
          <Case key={`${size} ${variant} loading`} name={`${size} ${variant} loading`}>
            <Button size={size} variant={variant} loading>Refund</Button>
          </Case>,
        ])
      )}
      <Case name='outline'>
        <Button variant='outline'>Refund</Button>
      </Case>
      <Case name='link'>
        <Button variant='link'>Refund</Button>
      </Case>
      <Case name='icon'>
        <Button variant='secondary' icon={<Icon name='copy' />}>Copy</Button>
      </Case>
      <Case name='icon-button rest'>
        <IconButton variant='ghost' label='Copy' icon={<Icon name='copy' />} />
      </Case>
      {FORCES.map((force) => (
        <Case key={`icon-button ${force}`} name={`icon-button ${force}`} force={force}>
          <IconButton variant='ghost' label='Copy' icon={<Icon name='copy' />} />
        </Case>
      ))}
      <Case name='icon-button disabled'>
        <IconButton variant='ghost' label='Copy' disabled icon={<Icon name='copy' />} />
      </Case>
      {(['primary', 'secondary'] as const).flatMap((variant) => [
        <SplitButton key='rest' variant={variant} state='rest' />,
        <SplitButton key='hover' variant={variant} state='hover' force='hover' />,
        <SplitButton key='pressed' variant={variant} state='pressed' force='pressed' />,
        <SplitButton
          key='open'
          variant={variant}
          state='open'
          second={{ 'aria-expanded': true }}
        />,
        <SplitButton
          key='focus first'
          variant={variant}
          state='focus first'
          first={{ 'data-target': FORCED.focus }}
        />,
        <SplitButton
          key='focus second'
          variant={variant}
          state='focus second'
          second={{ 'data-target': FORCED.focus }}
        />,
        <SplitButton
          key='disabled'
          variant={variant}
          state='disabled'
          first={{ disabled: true }}
          second={{ disabled: true }}
        />,
        <SplitButton
          key='loading'
          variant={variant}
          state='loading'
          first={{ loading: true }}
          second={{ disabled: true }}
        />,
        ...(['chosen', 'chosen hover'] as const).map((state) => (
          <Case key={state} name={`group ${variant} ${state}`}>
            <ButtonGroup label='View'>
              <Button variant={variant}>Chart</Button>
              <Button
                variant={variant}
                aria-pressed='true'
                data-target={state === 'chosen hover' ? 'hover' : undefined}
              >
                Table
              </Button>
              <Button variant={variant}>Code</Button>
            </ButtonGroup>
          </Case>
        )),
      ])}
    </Family>
  );
}

type Part = Partial<Parameters<typeof Button>[0]> & { readonly 'data-target'?: string };

function SplitButton(
  { variant, state, force, first, second }: {
    variant: 'primary' | 'secondary';
    state: string;
    force?: Forced;
    first?: Part;
    second?: Part;
  },
): JSX.Element {
  // The pointer is on the first button, and so also on the group.
  const target = force && FORCED[force];
  const props = (part: Part) => ({ variant, ...part } as Parameters<typeof Button>[0]);
  return (
    <Case name={`group ${variant} ${state}`}>
      <ButtonGroup label='Page' data-target={target}>
        <Button {...props({ 'data-target': target, ...first })}>Copy page</Button>
        <Button {...props({ ...second })} size='icon' aria-label='More'>
          <Icon name='chevron-down' />
        </Button>
      </ButtonGroup>
    </Case>
  );
}

function Field(
  { id, ...props }: { id: string } & JSX.IntrinsicElements['input'] & { error?: boolean },
): JSX.Element {
  return (
    <FormField
      label='Service name'
      name={id}
      error={props.error ? 'Use team-service' : undefined}
      helpText={props.disabled ? 'Set in appsettings.json' : 'Letters, digits and hyphens'}
    >
      <Input id={id} {...(props as Parameters<typeof Input>[0])} />
    </FormField>
  );
}

function Inputs(): JSX.Element {
  return (
    <Family id='input'>
      <Case name='rest' width={240}>
        <Field id='input-rest' placeholder='members' />
      </Case>
      <Case name='filled' width={240}>
        <Field id='input-filled' value='members' />
      </Case>
      <Case name='hover' force='hover' width={240}>
        <Field id='input-hover' value='members' />
      </Case>
      <Case name='focus' force='focus' width={240}>
        <Field id='input-focus' value='members' />
      </Case>
      <Case name='error' width={240}>
        <Field id='input-error' value='Team Service' error />
      </Case>
      <Case name='error focus' force='focus' width={240}>
        <Field id='input-error-focus' value='Team Service' error />
      </Case>
      <Case name='disabled' width={240}>
        <Field id='input-disabled' value='members' disabled />
      </Case>
      <Case name='read-only' width={240}>
        <Field id='input-read-only' value='members' readOnly />
      </Case>
      <Case name='read-only hover' force='hover' width={240}>
        <Field id='input-read-only-hover' value='members' readOnly />
      </Case>
      <Case name='icons' width={240}>
        <FormField label='Search' name='input-icons'>
          <Input
            id='input-icons'
            value='members'
            iconStart={<Icon name='search' />}
            iconEnd={<Icon name='x' />}
          />
        </FormField>
      </Case>
      {([undefined, 'focus'] as const).map((force) => (
        <Case
          key={`text ${force ?? 'rest'}`}
          name={`text ${force ?? 'rest'}`}
          force={force}
          width={340}
        >
          <FormField
            label='What is missing?'
            name={`text-${force}`}
            helpText='Up to 2,000 characters'
          >
            <Textarea
              id={`text-${force}`}
              placeholder='What should change on this page?'
              value={force && 'The page does not say how to list dead letters.'}
            />
          </FormField>
        </Case>
      ))}
    </Family>
  );
}

function Selects(): JSX.Element {
  const field = (id: string, props: Partial<Parameters<typeof Select>[0]> = {}) => (
    <FormField
      label='Database'
      name={id}
      error={props.error ? 'PostgreSQL needs a container' : undefined}
    >
      <Select
        id={id}
        value='postgres'
        options={[{ value: 'postgres', label: 'PostgreSQL' }, { value: 'sqlite', label: 'SQLite' }]}
        {...props}
      />
    </FormField>
  );
  return (
    <Family id='select'>
      <Case name='rest' width={240}>{field('select-rest')}</Case>
      <Case name='hover' force='hover' width={240}>{field('select-hover')}</Case>
      <Case name='pressed' force='pressed' width={240}>{field('select-pressed')}</Case>
      <Case name='focus' force='focus' width={240}>{field('select-focus')}</Case>
      <Case name='disabled' width={240}>{field('select-disabled', { disabled: true })}</Case>
      <Case name='error' width={240}>{field('select-error', { error: true })}</Case>
      <Case name='error focus' force='focus' width={240}>
        {field('select-error-focus', { error: true })}
      </Case>
      <Case name='open' force='open' width={240}>{field('select-open')}</Case>
    </Family>
  );
}

function Choices(): JSX.Element {
  const states = [undefined, 'hover', 'focus'] as const;
  return (
    <>
      <Family id='checkbox'>
        {(['off', 'on', 'mixed'] as const).flatMap((value) => [
          ...states.map((force) => (
            <Case
              key={`${value} ${force ?? 'rest'}`}
              name={`${value} ${force ?? 'rest'}`}
              force={force}
            >
              <Checkbox checked={value === 'on'} data-mixed={value === 'mixed'}>
                Typed client
              </Checkbox>
            </Case>
          )),
          <Case key={`${value} disabled`} name={`${value} disabled`}>
            <Checkbox disabled checked={value === 'on'} data-mixed={value === 'mixed'}>
              Typed client
            </Checkbox>
          </Case>,
        ])}
        <Case name='description'>
          <Checkbox description='Shares the contract with the page'>Typed client</Checkbox>
        </Case>
        {([undefined, 'focus'] as const).map((force) => {
          const name = force ? 'error focus' : 'error';
          const id = `checkbox-${force ?? 'error'}`;
          return (
            <Case key={name} name={name} force={force} width={240}>
              <FormField label='Generated code' name={id} error='The page needs the typed client'>
                <Checkbox id={id} error>Typed client</Checkbox>
              </FormField>
            </Case>
          );
        })}
      </Family>
      <Family id='radio'>
        {(['off', 'on'] as const).flatMap((value) =>
          ([...states, 'disabled'] as const).map((state) => (
            <Case
              key={`${value} ${state ?? 'rest'}`}
              name={`${value} ${state ?? 'rest'}`}
              force={state === 'disabled' ? undefined : state}
            >
              <RadioGroup
                name={`radio-${value}-${state}`}
                legend={<span class='sr-only'>Database</span>}
                disabled={state === 'disabled'}
                value={value === 'on' ? 'sqlite' : ''}
                options={[{ value: 'sqlite', label: 'SQLite' }]}
              />
            </Case>
          ))
        )}
        <Case name='group'>
          <RadioGroup
            name='radio-group'
            legend='Database'
            value='sqlite'
            options={[
              { value: 'sqlite', label: 'SQLite', description: 'One file in the project' },
              { value: 'postgres', label: 'PostgreSQL', description: 'Runs in a container' },
            ]}
          />
        </Case>
      </Family>
      <Family id='switch'>
        {(['off', 'on'] as const).flatMap((value) => [
          ...states.map((force) => (
            <Case
              key={`${value} ${force ?? 'rest'}`}
              name={`${value} ${force ?? 'rest'}`}
              force={force}
            >
              <Switch checked={value === 'on'}>Wrap long lines</Switch>
            </Case>
          )),
          <Case key={`${value} disabled`} name={`${value} disabled`}>
            <Switch disabled checked={value === 'on'}>Wrap long lines</Switch>
          </Case>,
        ])}
      </Family>
    </>
  );
}

function TabLists(): JSX.Element {
  return (
    <Family id='tabs'>
      {([undefined, 'hover', 'focus'] as const).map((force) => (
        <Case key={force ?? 'rest'} name={force ?? 'rest'} force={force}>
          <Tabs.Root defaultValue='response'>
            <Tabs.List aria-label='Example'>
              <Tabs.Trigger value='response'>Response</Tabs.Trigger>
              <Tabs.Trigger value='request' data-target>Request</Tabs.Trigger>
              <Tabs.Trigger value='trace' disabled>Trace</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value='response'>HTTP 200</Tabs.Content>
          </Tabs.Root>
        </Case>
      ))}
    </Family>
  );
}

function Menus(): JSX.Element {
  return (
    <Family id='menu'>
      <Case name='menu' width={262}>
        <ActionMenu.Root defaultOpen>
          <ActionMenu.Content aria-label='Page'>
            <ActionMenu.Item>
              <Icon name='copy' />
              <span>Copy as Markdown</span>
              <kbd>Ctrl C</kbd>
            </ActionMenu.Item>
            <ActionMenu.Item>
              <Icon name='link' />
              <span>Copy link</span>
            </ActionMenu.Item>
            <ActionMenu.Item data-target='hover'>
              <Icon name='bot' />
              <span>Ask an agent</span>
            </ActionMenu.Item>
            <ActionMenu.Separator />
            <ActionMenu.Item>
              <Icon name='external' />
              <span>Edit on GitHub</span>
            </ActionMenu.Item>
          </ActionMenu.Content>
        </ActionMenu.Root>
      </Case>
      <Case name='states' width={262}>
        <ActionMenu.Root defaultOpen>
          <ActionMenu.Content aria-label='States'>
            <ActionMenu.Item>
              <Icon name='copy' />
              <span>Copy as Markdown</span>
              <kbd>Ctrl C</kbd>
            </ActionMenu.Item>
            <ActionMenu.Item data-target='hover'>
              <Icon name='copy' />
              <span>Copy as Markdown</span>
              <kbd>Ctrl C</kbd>
            </ActionMenu.Item>
            <ActionMenu.Item role='menuitemcheckbox' aria-checked='true'>
              <Icon name='check' />
              <span>Wrap long lines</span>
            </ActionMenu.Item>
            <ActionMenu.Item intent='destructive'>
              <Icon name='undo' />
              <span>Remove service</span>
            </ActionMenu.Item>
            <ActionMenu.Item disabled>
              <Icon name='external' />
              <span>Edit on GitHub</span>
            </ActionMenu.Item>
            <ActionMenu.Item data-target='focus focus-visible'>
              <Icon name='copy' />
              <span>Copy link</span>
            </ActionMenu.Item>
          </ActionMenu.Content>
        </ActionMenu.Root>
      </Case>
      <Case name='menu-items' width={262}>
        <ActionMenu.Root defaultOpen>
          <ActionMenu.Content aria-label='Entries' class='ns-menu-items__content'>
            <MenuItems
              onClose={() => {}}
              items={[
                { id: 'group', kind: 'label', label: 'View' },
                {
                  id: 'wrap',
                  kind: 'checkbox',
                  label: 'Wrap long lines',
                  checked: true,
                  onCheckedChange: () => {},
                },
                { id: 'copy', label: 'Copy link', shortcut: 'Ctrl C' },
                { id: 'line', kind: 'separator' },
                { id: 'remove', label: 'Remove service', intent: 'destructive' },
              ]}
            />
          </ActionMenu.Content>
        </ActionMenu.Root>
      </Case>
    </Family>
  );
}

function Layers(): JSX.Element {
  return (
    <>
      <Family id='dialog'>
        <Case name='alert-dialog' width={480}>
          <AlertDialog
            defaultOpen
            media={false}
            variant='destructive'
            triggerLabel='Remove'
            title='Remove the members service?'
            description='This deletes services/members and its contract. Two services call it: billing and files.'
            actionLabel='Remove service'
          >
            <FormField label='Type the service name to continue' name='confirm'>
              <Input id='confirm' value='members' />
            </FormField>
          </AlertDialog>
        </Case>
        <Case name='dialog' width={480}>
          <Dialog.Root defaultOpen>
            <Dialog.Content>
              <Dialog.Title>Remove the members service?</Dialog.Title>
              <Dialog.Description>
                This deletes services/members and its contract.
              </Dialog.Description>
            </Dialog.Content>
          </Dialog.Root>
        </Case>
      </Family>
      <Family id='sheet'>
        {(['right', 'bottom'] as const).map((side) => (
          <Case key={side} name={side} width={340}>
            <Sheet.Root defaultOpen side={side}>
              <Sheet.Content>
                <header class='ns-sheet__header'>
                  <Sheet.Title>On this page</Sheet.Title>
                </header>
                <div class='ns-sheet__body'>
                  <Button variant='secondary'>Copy page</Button>
                </div>
              </Sheet.Content>
            </Sheet.Root>
          </Case>
        ))}
      </Family>
      <Family id='tooltip'>
        <Case name='text'>
          <Tooltip.Root defaultOpen>
            <Tooltip.Content>Copy code</Tooltip.Content>
          </Tooltip.Root>
        </Case>
        <Case name='key'>
          <Tooltip.Root defaultOpen>
            <Tooltip.Content>
              Search <kbd>Ctrl K</kbd>
            </Tooltip.Content>
          </Tooltip.Root>
        </Case>
        <Case name='popover' width={320}>
          <Popover.Root defaultOpen>
            <Popover.Content>
              <Popover.Title>Preview version</Popover.Title>
              <Popover.Description>
                This page describes a preview. It can change before the release.
              </Popover.Description>
              <Button size='sm' variant='secondary'>Read the stable version</Button>
            </Popover.Content>
          </Popover.Root>
        </Case>
      </Family>
    </>
  );
}

function Cards(): JSX.Element {
  const body = (
    <Card.Header>
      <Card.Title>SQLite</Card.Title>
      <Card.Description>One file in the project. No container.</Card.Description>
    </Card.Header>
  );
  return (
    <Family id='card'>
      <Case name='rest' width={300}>
        <Card>{body}</Card>
      </Case>
      <Case name='hover' force='hover' width={300}>
        <Card interactive>{body}</Card>
      </Case>
      <Case name='selected' width={300}>
        <Card state='selected'>{body}</Card>
      </Case>
      <Case name='selected hover' force='hover' width={300}>
        <Card interactive state='selected'>{body}</Card>
      </Case>
      <Case name='selected focus' width={300}>
        <Card interactive state='selected' data-target='focus-within'>
          {body}
        </Card>
      </Case>
      <Case name='focus' width={300}>
        <Card state='focus'>{body}</Card>
      </Case>
      <Case name='rule' width={300}>
        <Card variant='rule'>{body}</Card>
      </Case>
      <Case name='with actions' width={300}>
        <Card>
          {body}
          <Card.Body>Both services read this file.</Card.Body>
          <Card.Footer>
            <Button size='sm'>Open</Button> <Button size='sm' variant='secondary'>Copy</Button>
          </Card.Footer>
        </Card>
      </Case>
      <Case name='mark'>
        <Icon name='signal' iconSet={NETSCRIPT_MARKS} size={48} />{' '}
        <Icon name='data' iconSet={NETSCRIPT_MARKS} size={32} />
      </Case>
    </Family>
  );
}

const BADGES = {
  primary: 'Preview',
  secondary: 'Queued',
  info: 'Changed',
  success: 'Stable',
  warning: 'Deprecated',
  destructive: 'Failed',
  muted: 'Paused',
} as const;

function Badges(): JSX.Element {
  return (
    <Family id='badge'>
      {(['subtle', 'strong', 'outline'] as const).flatMap((emphasis) =>
        Object.entries(BADGES).map(([variant, label]) => (
          <Case key={`${emphasis} ${variant}`} name={`${emphasis} ${variant}`}>
            <Badge emphasis={emphasis} variant={variant as keyof typeof BADGES}>
              {label}
            </Badge>
          </Case>
        ))
      )}
      <Case name='count'>
        <Badge dot={false}>12</Badge>
      </Case>
      <Case name='icon'>
        <Badge variant='success' iconStart={<Icon name='check' />}>
          Passed
        </Badge>
      </Case>
    </Family>
  );
}

/** Every raised surface inside a card, and a dialog whose surfaces are raised again. */
function Nested(): JSX.Element {
  return (
    <Family id='nested'>
      <Case name='card' width={340}>
        <Card>
          <Card.Body>
            <Button>Open</Button>
            <ButtonGroup label='Page'>
              <Button variant='secondary'>Copy page</Button>
            </ButtonGroup>
            <FormField label='Database' name='nested-select'>
              <Select id='nested-select' options={[{ value: 'sqlite', label: 'SQLite' }]} />
            </FormField>
            <Card state='selected'>SQLite</Card>
            <AlertDialog
              defaultOpen
              media={false}
              triggerLabel='Remove'
              title='Remove the service?'
              description='This deletes services/members and its contract.'
              actionLabel='Remove service'
            />
          </Card.Body>
        </Card>
      </Case>
    </Family>
  );
}

/** The page of the NetScript theme. */
export function ThemePage(): JSX.Element {
  return (
    <IconProvider iconSet={NETSCRIPT_ICONS}>
      <main>
        <h1>NetScript theme</h1>
        <Buttons />
        <Inputs />
        <Selects />
        <Choices />
        <TabLists />
        <Menus />
        <Layers />
        <Cards />
        <Badges />
        <Nested />
      </main>
    </IconProvider>
  );
}
