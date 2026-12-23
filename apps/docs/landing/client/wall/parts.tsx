/** The components of the chapter. They come from the registry, so this is what `ui:add` copies. */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ChartProvider } from '@netscript/charts';
import { Hours } from '@netscript/charts/hours';
import { OverTime } from '@netscript/charts/over-time';
import { Share } from '@netscript/charts/share';
import { Icon, ICON_SETS, IconProvider } from '@netscript/fresh-ui/primitives';
import { Avatar } from '@registry/components/ui/avatar.tsx';
import { Badge } from '@registry/components/ui/badge.tsx';
import { Button } from '@registry/components/ui/button.tsx';
import { Calendar } from '@registry/components/ui/calendar.tsx';
import { Card } from '@registry/components/ui/card.tsx';
import { FormField } from '@registry/components/ui/form-field.tsx';
import { IconButton } from '@registry/components/ui/icon-button.tsx';
import { Input } from '@registry/components/ui/input.tsx';
import { Item } from '@registry/components/ui/item.tsx';
import { Message, type MessageData } from '@registry/components/ui/message.tsx';
import { PromptInput } from '@registry/components/ui/prompt-input.tsx';
import { Questionnaire } from '@registry/components/ui/questionnaire.tsx';
import { Select } from '@registry/components/ui/select.tsx';
import { Switch } from '@registry/components/ui/switch.tsx';
import {
  ToolApprovalCard,
  type ToolApprovalState,
} from '@registry/components/ui/tool-approval-card.tsx';
import { chartSettings } from '../../../../../packages/fresh-ui/src/tokens/theme/chart-settings.ts';
import { type FormName, FORMS, type Forms, THEME } from '../../data/components.ts';
import { MEMBERS, SIGN_INS } from '../../data/members.ts';
import { formScale } from './form-scale.ts';

const DAY_MS = 86_400_000;
/** The last day of the sign-ins. The page has no clock, so every visitor sees the same month. */
const TODAY = Date.UTC(2027, 4, 14);
const DAYS = SIGN_INS.map((signIns, index) => ({
  day: new Date(TODAY - (SIGN_INS.length - 1 - index) * DAY_MS),
  signIns,
  before: Math.round(signIns * .8 + 9 * Math.sin(index * 1.7)),
}));
const TEAM_SIZES = [
  { team: 'Platform', members: 18 },
  { team: 'Sales', members: 14 },
  { team: 'Support', members: 9 },
  { team: 'Design', members: 7 },
];
const HOURS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].flatMap((day, row) =>
  Array.from({ length: 12 }, (_, column) => ({
    day,
    hour: `${column + 7}`,
    signIns: Math.round(
      26 * Math.exp(-(((column - 2.2) / 1.9) ** 2)) + 17 * Math.exp(-(((column - 7) / 2.2) ** 2)) +
        4 * Math.abs(Math.sin(row * 2.3 + column * 1.9)),
    ),
  }))
);

/** What the chapter tells its components, and what they tell the chapter. */
export interface WallProps {
  /** The form of each kind of component. A kind that is not in it has the form of the theme. */
  readonly forms: Forms;
  /** The visitor wants the next form. */
  readonly onNext: (name: FormName, from: Element) => void;
}

function Part({ name, label, form, wall: { forms, onNext }, children }: {
  name: string;
  label: string;
  /** The kind of component whose form this part changes, everywhere on the wall. */
  form?: FormName;
  wall: WallProps;
  children: ComponentChildren;
}): JSX.Element {
  const mark = useRef<SVGSVGElement>(null);
  const move = useRef<(index: number) => void>(() => {});
  const all = form ? FORMS[form] : [];
  const at = form && forms[form] ? all.indexOf(forms[form]) + 1 : 0;
  useEffect(() => {
    if (form) move.current = formScale(mark.current!, all.length + 1);
  }, []);
  useEffect(() => move.current(at), [at]);
  return (
    <section class={`part part--${name}`} aria-label={label}>
      <div class='part__stage' data-part-theme='' {...THEME}>{children}</div>
      {form
        ? (
          <button
            type='button'
            class='part__name'
            aria-label={`${label}, form ${at + 1} of ${all.length + 1}. Show the next form.`}
            onClick={(event) => onNext(form, event.currentTarget)}
          >
            {label}
            <svg ref={mark} aria-hidden='true'>
              <path />
            </svg>
          </button>
        )
        : <p class='part__name'>{label}</p>}
    </section>
  );
}

const choices = (...labels: string[]) => labels.map((label) => ({ value: label, label }));

/** How long a request takes on this wall. */
const WAIT_MS = 900;

/** A button that waits for its request, and says what happened. The next press starts again. */
function ActionButton({ label, done, ...props }: {
  label: string;
  done: string;
  variant?: 'outline';
  icon?: JSX.Element;
}): JSX.Element {
  const [state, setState] = useState<'ready' | 'loading' | 'done'>('ready');
  const press = () => {
    if (state === 'done') return setState('ready');
    setState('loading');
    setTimeout(() => setState('done'), WAIT_MS);
  };
  const isDone = state === 'done';
  return (
    <Button
      {...props}
      icon={isDone ? <Icon name='check' size={16} /> : props.icon}
      loading={state === 'loading'}
      onClick={press}
    >
      {isDone ? done : label}
    </Button>
  );
}

function Buttons(): JSX.Element {
  const [isOn, setOn] = useState(false);
  return (
    <div class='row'>
      <ActionButton label='Invite' done='Invited' icon={<Icon name='plus' size={16} />} />
      <ActionButton label='Export' done='Exported' variant='outline' />
      <IconButton
        variant='outline'
        label='Notify me'
        aria-pressed={isOn}
        icon={<Icon name={isOn ? 'check' : 'bell'} />}
        onClick={() => setOn(!isOn)}
      />
    </div>
  );
}

function Fields(): JSX.Element {
  return (
    <div class='stack'>
      <FormField label='Email' name='wall-email' helpText='The invitation is valid for a week.'>
        <Input
          id='wall-email'
          name='email'
          type='email'
          defaultValue='nadia@acme.example'
          aria-describedby='wall-email-description'
        />
      </FormField>
      <FormField label='Team' name='wall-team'>
        <Select
          id='wall-team'
          name='team'
          defaultValue='Design'
          options={choices('Platform', 'Design', 'Sales', 'Support')}
        />
      </FormField>
    </div>
  );
}

function Switches(): JSX.Element {
  return (
    <div class='stack'>
      <Switch defaultChecked description='Every Monday at 8:00'>Weekly report</Switch>
      <Switch>Share the link</Switch>
    </div>
  );
}

const STATES = [
  { state: 'Active', variant: 'success' },
  { state: 'Invited', variant: 'warning' },
  { state: 'Active', variant: 'success' },
] as const;

/** The card shows what the values do to a surface: its corners, its lines and its shadow. */
function List(): JSX.Element {
  return (
    <Card>
      <Item.Group separators>
        {STATES.map(({ state, variant }, index) => {
          const { name, team } = MEMBERS[index];
          return (
            <Item
              key={name}
              size='sm'
              media={<Avatar name={name} size='sm' />}
              title={name}
              description={team}
              actions={<Badge variant={variant} dot>{state}</Badge>}
            />
          );
        })}
      </Item.Group>
    </Card>
  );
}

const ANSWER: MessageData = {
  role: 'assistant',
  author: { name: 'Acme assistant', agent: true },
  time: '09:14',
  body: '**Platform** grew most, with 6 new members since January. [1]\n\nShall I send the report?',
};

function Answer({ sent }: { sent?: string }): JSX.Element {
  const [cite, setCite] = useState<number>();
  if (sent) {
    const text = sent.length > 90 ? `${sent.slice(0, 88)}…` : sent;
    return (
      <Message message={{ role: 'user', author: { name: 'You' }, time: '09:15', body: text }} />
    );
  }
  return (
    <Message
      message={ANSWER}
      ctx={{ activeCite: cite, onCite: (index) => setCite(cite === index ? undefined : index) }}
    />
  );
}

function Approval(): JSX.Element {
  const [state, setState] = useState<ToolApprovalState>('pending');
  const answer = (next: ToolApprovalState) => () => {
    setState('submitting');
    setTimeout(() => setState(next), WAIT_MS);
  };
  return (
    <ToolApprovalCard
      intentId='report'
      operation='reports.send'
      summary='Send the weekly report to 6 team leads.'
      state={state}
      onApprove={answer('approved')}
      onReject={answer('rejected')}
    />
  );
}

/** All components, in the order in which a phone shows them. */
export function Wall(wall: WallProps): JSX.Element {
  /** The message shows what the visitor sends. */
  const [sent, setSent] = useState<string>();
  const charts = Object.fromEntries(
    Object.entries(wall.forms).filter(([name]) => name.startsWith('chart-')),
  );
  return (
    <IconProvider iconSet={ICON_SETS.lucide}>
      <ChartProvider settings={chartSettings(charts)}>
        <div class='wall'>
          <div class='panel' data-group='essentials'>
            <Part name='buttons' label='Buttons' form='buttons' wall={wall}>
              <Buttons />
            </Part>
            <Part name='fields' label='Fields' form='fields' wall={wall}>
              <Fields />
            </Part>
            <Part name='list' label='List' form='badges' wall={wall}>
              <List />
            </Part>
          </div>
          <div class='panel' data-group='essentials'>
            <Part name='calendar' label='Calendar' form='dates' wall={wall}>
              <Calendar
                mode='range'
                defaultMonth='2027-05-01'
                defaultValue={['2027-05-12', '2027-05-20']}
                today='2027-05-14'
                weekStartsOn={1}
              />
            </Part>
            <Part name='switches' label='Switches' form='switches' wall={wall}>
              <Switches />
            </Part>
          </div>
          <div class='panel' data-group='charts'>
            <Part name='time' label='Over time' form='chart-time' wall={wall}>
              <OverTime
                title='Sign-ins'
                data={DAYS}
                x='day'
                y='signIns'
                label='Each day'
                before={{ y: 'before', label: 'Month before' }}
              />
            </Part>
            <Part name='hours' label='Hours' form='chart-hours' wall={wall}>
              <Hours
                title='Sign-ins by hour'
                data={HOURS}
                row='day'
                column='hour'
                value='signIns'
                every={3}
              />
            </Part>
          </div>
          <div class='panel' data-group='charts'>
            <Part name='share' label='Share' form='chart-share' wall={wall}>
              <Share
                title='Members by team'
                data={TEAM_SIZES}
                name='team'
                value='members'
                unit='members'
              />
            </Part>
          </div>
          <div class='panel' data-group='ai'>
            <Part name='message' label='Message' form='avatars' wall={wall}>
              <Answer sent={sent} />
            </Part>
            <Part name='question' label='Question' form='choices' wall={wall}>
              <Questionnaire
                title='Who gets the report?'
                name='wall-readers'
                defaultValue={['leads']}
                options={[
                  { value: 'leads', label: 'Team leads' },
                  { value: 'all', label: 'All 48 members' },
                  { value: 'me', label: 'Only me' },
                ]}
              />
            </Part>
          </div>
          <div class='panel' data-group='ai'>
            <Part name='approval' label='Approval' wall={wall}>
              <Approval />
            </Part>
            <Part name='prompt' label='Prompt' wall={wall}>
              <PromptInput
                key={sent}
                placeholder='Ask about your members'
                submitKey='enter'
                onSubmit={setSent}
              />
            </Part>
          </div>
        </div>
      </ChartProvider>
    </IconProvider>
  );
}
