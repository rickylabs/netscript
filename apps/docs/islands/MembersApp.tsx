/**
 * The example app of the Pages chapter on the landing page. Each zone loads in its own way, in the
 * order in which the response brings it.
 */
import type { JSX, TargetedPointerEvent, TargetedSubmitEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { behindChoice, choiceMark } from '../landing/client/choice-mark.ts';
import { type Highlight, highlight } from '../landing/client/highlight.ts';
import { calm, whenSeen } from '../landing/client/motion.ts';
import { type Invitation, INVITATIONS, MEMBERS, SIGN_INS, TEAMS } from '../landing/data/members.ts';
import { LineIcon } from '../landing/icons.tsx';

export type Zone = 'header' | 'panel' | 'chart' | 'members' | 'island';
/** Before the first HTML, waiting for its data, or there. */
type ZoneState = 'blank' | 'wait' | 'in';

interface Request {
  readonly path: string;
  readonly for: string;
}

interface View {
  readonly team: string;
  readonly page: number;
}

const ALL = 'all';
const ROWS = 4;
const FIRST_VIEW: View = { team: ALL, page: 1 };
const INVITE = '/api/rpc/v1/members/invite';

const inTeam = (team: string) =>
  MEMBERS.filter((member) => team === ALL || member.team.toLowerCase() === team);
const queryOf = ({ team, page }: View) => `?team=${team}&page=${page}`;
const partialOf = (view: View): Request => ({
  path: `GET /partials/acme/members${queryOf(view)}`,
  for: 'table',
});

/** The same rule as `.catch()` in the search schema: a value that is not valid is the default. */
function readView(text: string): View {
  const query = new URLSearchParams(text);
  const team = query.get('team') ?? '';
  const page = query.get('page') ?? '';
  return {
    team: TEAMS.some((name) => name.toLowerCase() === team) ? team : ALL,
    page: /^[1-9]\d{0,3}$/.test(page) ? Number(page) : 1,
  };
}

export default function MembersApp(): JSX.Element {
  const [view, setView] = useState(FIRST_VIEW);
  const [zones, setZones] = useState<Partial<Record<Zone, ZoneState>>>({});
  const [isInteractive, setInteractive] = useState(true);
  const [requests, setRequests] = useState<readonly Request[]>([
    { path: `GET /acme/members${queryOf(FIRST_VIEW)}`, for: 'page' },
    partialOf(FIRST_VIEW),
  ]);
  const [turns, setTurns] = useState(0);
  const app = useRef<HTMLDivElement>(null);
  /** The light between a zone and its lines of code, which stand next to the app. */
  const code = useRef<Highlight | null>(null);
  /** The views whose table is in the cache of the server. */
  const cached = useRef(new Set<string>());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const after = (ms: number, run: () => void) => {
    timers.current.push(setTimeout(run, calm.matches ? 0 : ms));
  };
  const stop = () => {
    for (const timer of timers.current.splice(0)) clearTimeout(timer);
  };
  const set = (next: Partial<Record<Zone, ZoneState>>) =>
    setZones((current) => ({ ...current, ...next }));
  const request = (next: Request) => setRequests((current) => [...current, next].slice(-3));

  /**
   * One page load. The first HTML has every zone that is in the cache, and the island as plain
   * HTML. The table stays in the cache after its first load, so the next load needs no second
   * request.
   */
  function load(): void {
    stop();
    setRequests([]);
    setInteractive(false);
    set({ header: 'blank', panel: 'blank', chart: 'blank', members: 'blank', island: 'blank' });
    const isCached = cached.current.has(queryOf(view));
    after(240, () => {
      request({ path: `GET /acme/members${queryOf(view)}`, for: 'page' });
      set({
        header: 'in',
        panel: 'in',
        chart: 'wait',
        members: isCached ? 'in' : 'wait',
        island: 'in',
      });
    });
    after(900, () => set({ chart: 'in' }));
    if (!isCached) {
      after(1300, () => request(partialOf(view)));
      after(1660, () => {
        cached.current.add(queryOf(view));
        set({ members: 'in' });
      });
    }
    after(isCached ? 1400 : 2100, () => setInteractive(true));
  }

  /** Load the table alone. The rest of the page stays. */
  function go(next: View): void {
    const last = Math.ceil(inTeam(next.team).length / ROWS);
    const valid = { ...next, page: Math.min(next.page, last) };
    stop();
    setView(valid);
    // A zone that still waits from the last page load is there now.
    setZones((current) => ({
      ...Object.fromEntries(Object.keys(current).map((name) => [name, 'in'])),
      members: 'wait',
    }));
    setInteractive(true);
    code.current?.light(['panel', 'members']);
    after(420, () => {
      cached.current.add(queryOf(valid));
      set({ members: 'in' });
      request(partialOf(valid));
    });
  }

  useEffect(() => {
    code.current = highlight(app.current!.closest<HTMLElement>('.pages')!);
    if (!calm.matches) whenSeen(app.current!, load, .5);
    return stop;
  }, []);

  const zone = (name: Zone) => ({ 'data-to': name, [`data-${zones[name] ?? 'rest'}`]: '' });
  const isIdle = (name: Zone) =>
    name === 'island' ? !isInteractive : zones[name] === 'blank' || zones[name] === 'wait';
  return (
    <>
      <div class='app raised' ref={app}>
        <form
          class='url mono'
          autocomplete='off'
          onSubmit={(event) => {
            event.preventDefault();
            event.currentTarget.querySelector('input')!.blur();
          }}
        >
          <button
            type='button'
            class='icon-btn'
            aria-label='Load the page again'
            onClick={() => {
              setTurns(turns + 1);
              load();
            }}
          >
            <LineIcon name='reload' style={{ rotate: `${turns * 360}deg` }} />
          </button>
          <span class='url__host'>
            <span class='wide'>app.example/</span>acme/members
          </span>
          <label class='sr' for='app-query'>Search parameters</label>
          <input
            id='app-query'
            value={queryOf(view)}
            spellcheck={false}
            autocapitalize='off'
            enterkeyhint='go'
            onChange={(event) => go(readView(event.currentTarget.value))}
          />
        </form>
        <header class='zone z-head' {...zone('header')}>
          <b class='no'>1</b>
          <i class='z-logo' aria-hidden='true'>A</i>
          <b>Acme</b>
          <span>12 members in 4 teams</span>
        </header>
        <div class='zone z-side' {...zone('panel')}>
          <b class='no'>2</b>
          <p class='z-t'>Teams</p>
          <Teams current={view.team} choose={(team) => go({ team, page: 1 })} />
        </div>
        <div class='app__main'>
          <SignIns attributes={zone('chart')} />
          <Members view={view} attributes={zone('members')} go={go} />
          <Invitations attributes={zone('island')} request={request} />
        </div>
      </div>
      <ol class='ways'>
        {WAYS.map(({ zones: names, title, text }) => (
          <Way
            key={title}
            title={title}
            text={text}
            isIdle={isIdle(names[0])}
            highlight={(on) => code.current?.light(on ? names : [])}
          />
        ))}
      </ol>
      <div class='wire'>
        <p id='wire-title'>Requests of the browser</p>
        <ol class='mono' aria-labelledby='wire-title' aria-live='polite'>
          {requests.map(({ path, for: part }, index) => (
            <li key={`${index} ${path}`}>
              <code>{path}</code>
              <small>{part}</small>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}

function Teams({ current, choose }: {
  current: string;
  choose: (team: string) => void;
}): JSX.Element {
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    choiceMark(group.current!, {
      height: 36,
      bead: 0,
      thin: .8,
      down: true,
      spot: (place) => behindChoice({ ...place, height: 36, y: place.y + (place.height - 36) / 2 }),
    });
  }, []);
  return (
    <div role='group' aria-label='Team' ref={group}>
      {['All', ...TEAMS].map((name) => {
        const team = name.toLowerCase();
        return (
          <button
            key={name}
            type='button'
            aria-pressed={team === current}
            onClick={() => choose(team)}
          >
            <span>{name}</span>
            <span class='num'>{inTeam(team).length}</span>
          </button>
        );
      })}
    </div>
  );
}

type ZoneAttributes = Readonly<Record<string, string>>;

const CHART = { width: 520, height: 112 };
const LAST_DAY = SIGN_INS.length - 1;
const chartX = (day: number) => day * CHART.width / LAST_DAY;
const chartY = (value: number) => 108 - (value - 180) / 145 * 100;
const CHART_LINE = SIGN_INS
  .map((value, day) => `${day ? 'L' : 'M'}${chartX(day).toFixed(1)} ${chartY(value).toFixed(1)}`)
  .join('');

function SignIns({ attributes }: { attributes: ZoneAttributes }): JSX.Element {
  const [day, setDay] = useState<number>();
  const point = (event: TargetedPointerEvent<SVGSVGElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - left) / width;
    setDay(Math.max(0, Math.min(LAST_DAY, Math.round(share * LAST_DAY))));
  };
  const left = LAST_DAY - (day ?? LAST_DAY);
  const when = left === 0 ? ' today' : `, ${left} ${left === 1 ? 'day' : 'days'} ago`;
  return (
    <figure class='zone z-chart' {...attributes}>
      <b class='no'>3</b>
      <p class='z-t'>
        <span>
          Sign-ins<span class='z-days'>{' '}in 14 days</span>
        </span>
        <span class='num'>{`${SIGN_INS[day ?? LAST_DAY]}${when}`}</span>
      </p>
      <svg
        viewBox={`0 0 ${CHART.width} ${CHART.height}`}
        preserveAspectRatio='none'
        role='img'
        aria-label='Sign-ins each day, from 212 to 318'
        onPointerMove={point}
        onPointerLeave={() => setDay(undefined)}
      >
        <path class='area' d={`${CHART_LINE}L${CHART.width} ${CHART.height}L0 ${CHART.height}Z`} />
        <path class='base' d={`M0 111.5H${CHART.width}`} />
        <path class='edge' d={CHART_LINE} />
        <path
          class='cur'
          d={day === undefined ? '' : `M${chartX(day)} ${chartY(SIGN_INS[day])}V111`}
        />
      </svg>
    </figure>
  );
}

function Members({ view, attributes, go }: {
  view: View;
  attributes: ZoneAttributes;
  go: (view: View) => void;
}): JSX.Element {
  const members = inTeam(view.team);
  const from = (view.page - 1) * ROWS;
  const rows = members.slice(from, from + ROWS);
  return (
    <section class='zone z-table' {...attributes}>
      <b class='no'>4</b>
      <p class='z-t'>Members</p>
      <ul>
        {Array.from({ length: ROWS }, (_, index) => rows[index]).map((member, index) => (
          <li key={index}>
            {member && (
              <>
                <i>{member.name.split(' ').map((word) => word[0]).join('')}</i>
                <b>{member.name}</b>
                <span>{member.seen}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      <div class='mem__foot'>
        <span class='num'>{`${from + 1} to ${from + rows.length} of ${members.length}`}</span>
        <span class='mem__nav'>
          <button
            type='button'
            aria-label='Previous page'
            disabled={view.page === 1}
            onClick={() => go({ ...view, page: view.page - 1 })}
          >
            <LineIcon name='previous' />
          </button>
          <button
            type='button'
            aria-label='Next page'
            disabled={from + ROWS >= members.length}
            onClick={() => go({ ...view, page: view.page + 1 })}
          >
            <LineIcon name='next' />
          </button>
        </span>
      </div>
    </section>
  );
}

function Invitations({ attributes, request }: {
  attributes: ZoneAttributes;
  request: (request: Request) => void;
}): JSX.Element {
  const [invitations, setInvitations] = useState(INVITATIONS);
  const [note, setNote] = useState('');

  function invite(event: TargetedSubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    const field = event.currentTarget.querySelector('input')!;
    const email = field.value.trim();
    const call = () => request({ path: `POST ${INVITE}`, for: 'invitation' });
    setNote('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setNote('Enter an email address.');
    const member = MEMBERS.find(({ name }) =>
      `${name.split(' ')[0].toLowerCase()}@acme.example` === email.toLowerCase()
    );
    if (member) {
      call();
      return setNote(`${member.name} is already a member.`);
    }
    if (invitations.some((item) => item.email === email)) {
      return setNote('This person already has an invitation.');
    }
    const add = (sent: string) => (list: readonly Invitation[]) => [
      { email, sent },
      ...list.filter((item) => item.email !== email),
    ];
    setInvitations(add('Sending'));
    field.value = '';
    setTimeout(() => {
      setInvitations(add('Now'));
      call();
    }, calm.matches ? 0 : 520);
  }

  return (
    <form class='zone z-inv' {...attributes} noValidate onSubmit={invite}>
      <b class='no'>5</b>
      <p class='z-t'>Invitations sent</p>
      <label class='sr' for='app-email'>Email</label>
      <div class='inv__in'>
        <input id='app-email' type='email' placeholder='Email' autocomplete='off' />
        <button type='submit' class='btn btn--ink btn--s'>Invite</button>
        <p class='inv__note' aria-live='polite'>{note}</p>
      </div>
      <ul>
        {invitations.slice(0, 3).map(({ email, sent }) => (
          <li key={email} data-new={sent === 'Sending' ? '' : undefined}>
            <b>{email}</b>
            <span>{sent}</span>
          </li>
        ))}
      </ul>
    </form>
  );
}

const WAYS: readonly { zones: readonly Zone[]; title: string; text: string }[] = [
  {
    zones: ['header', 'panel'],
    title: 'Cache',
    text: 'The header and the side panel. No service call for an hour.',
  },
  {
    zones: ['chart'],
    title: 'Stream',
    text: 'The chart follows in the same response when its query is ready.',
  },
  {
    zones: ['members'],
    title: 'Partial',
    text: 'The table comes after the page, from its own address, and loads alone.',
  },
  {
    zones: ['island'],
    title: 'Island',
    text: 'The invitations call the same typed API from the browser.',
  },
];

function Way({ title, text, isIdle, highlight }: {
  title: string;
  text: string;
  isIdle: boolean;
  highlight: (on: boolean) => void;
}): JSX.Element {
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const element = item.current!;
    // The line over a way is there when its zone is there.
    choiceMark(element, {
      bead: 5,
      current: () => element.hasAttribute('data-idle') ? null : element,
      spot: ({ width }) => [1.5, -.5, width - 1.5, -.5],
    });
  }, []);
  return (
    <li
      ref={item}
      data-idle={isIdle ? '' : undefined}
      onPointerEnter={({ pointerType }) => pointerType === 'mouse' && highlight(true)}
      onPointerLeave={({ pointerType }) => pointerType === 'mouse' && highlight(false)}
    >
      <b>{title}</b>
      <span>{text}</span>
    </li>
  );
}
