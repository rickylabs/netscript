/** Benchmarks: the figures of 12 stacks, and charts that compare NetScript with any of them. */
import type { ComponentChildren, JSX } from 'preact';
import { query } from '../../content/benchmark-model.ts';
import { measurements } from '../benchmarks.ts';
import {
  count,
  describeFactor,
  describeFrames,
  describeLead,
  describeLoad,
  describeRace,
  describeRestart,
  findStack,
  FIRST_RIVAL,
  median,
  P99,
  PERCENTILES,
  RESULTS,
  US,
} from '../data/benchmarks.ts';
import { type ChartName, drawChart } from '../client/benchmarks/charts.ts';
import { gridFor } from '../client/benchmarks/race.ts';
import { pageUrl } from '../links.ts';
import { ChapterHead, Drawn, Kept, Onward, PickList, Words } from '../parts.tsx';

const us = findStack(measurements, US);
const rival = findStack(measurements, FIRST_RIVAL);
const rivals = measurements.stacks.map(({ name }) => name).filter((name) => name !== US);
/** The width of each chart on a wide page, and of all of them on a phone. */
const WIDTHS: Readonly<Record<ChartName, number>> = {
  percentiles: 746,
  radar: 526,
  memory: 746,
  restart: 526,
  load: 1296,
  frames: 1296,
  'typescript-api': 612,
  'typescript-app': 612,
  pages: 746,
  script: 526,
  cache: 746,
  starts: 526,
};
const PHONE_WIDTH = 351;
const LANE = { wide: 1022, phone: PHONE_WIDTH } as const;

export function Benchmarks(): JSX.Element {
  const { stacks, starts, cache, pages, frames: [ours] } = measurements;
  const cached = Math.round(cache.hits / (cache.hits + cache.misses) * 100);
  return (
    <section class='sec wrap' id='benchmarks'>
      <ChapterHead title='Benchmarks'>
        We built the same API in {stacks.length}{' '}
        stacks, with real reads and writes in PostgreSQL. On 4 vCPUs, NetScript is first: the most
        requests per second, and the shortest response time at every percentile. With access
        control, rate limits, a cache, background jobs and tracing on top, it stays the fastest
        TypeScript stack.
      </ChapterHead>
      <div class='fig records'>
        <p>
          <strong class='num'>{count(us.rate)}</strong>
          <span>API requests per second on 4 vCPUs, compiled with Bun</span>
        </p>
        <p>
          <strong class='num'>
            {us.times[P99]}
            <small>ms</small>
          </strong>
          <span>
            p99 response time of the API, the lowest of these {stacks.length}{' '}
            stacks on 1, 2 and 4 vCPUs
          </span>
        </p>
      </div>
      <div class='compared'>
        <RivalPicker />
        <div class='charts'>
          <figure class='chart chart--full'>
            <figcaption>
              <h3>One second of requests</h3>
              <p id='race'>{describeRace(gridFor(us.rate, LANE.wide, false).requests)}</p>
              <button type='button' class='btn btn--s' data-again=''>Play the second again</button>
            </figcaption>
            <Race />
          </figure>
          <Chart name='percentiles' title='The shortest response time at every percentile' wide>
            <p>The API on 4 vCPUs, on a log scale.</p>
            <ReadOut
              id='at-percentile'
              at={PERCENTILES[P99]}
              values={[us, rival].map(({ times }) => `${times[P99]} ms`)}
            />
          </Chart>
          <Chart name='radar' title={describeFactor(measurements, FIRST_RIVAL)} titleId='factor'>
            <p>
              The outer line is the best of all {stacks.length}{' '}
              stacks, the center is zero. The figures are those of NetScript.
            </p>
            <ReadOut id='at-rate' values={[us, rival].map(({ rate }) => count(rate))} />
          </Chart>
          <figure class='chart chart--full'>
            <figcaption>
              <h3>The first HTML arrives after {ours.ms.toFixed(1)} ms with Bun</h3>
              <p>
                <span id='frames'>{describeFrames(measurements, FIRST_RIVAL)}</span>{' '}
                <a class='link' href={pageUrl('/benchmarks/#streaming-ssr-f2')}>
                  All streaming results
                </a>
              </p>
            </figcaption>
            <Drawing name='frames' />
          </figure>
          <Chart name='memory' title={`${us.memory} MiB of memory at full load`} wide>
            <p>
              The API on 4 vCPUs. Requests per second against peak memory, both on a log scale.
            </p>
          </Chart>
          <Chart name='restart' title='Full speed after a restart'>
            <p id='restart'>{describeRestart(measurements, FIRST_RIVAL)}</p>
          </Chart>
          <figure class='chart chart--full'>
            <figcaption>
              <h3>Load on the full application</h3>
              <p id='load'>{describeLoad(measurements, FIRST_RIVAL)}</p>
            </figcaption>
            <Drawing name='load' />
          </figure>
        </div>
      </div>
      <div class='charts charts--more'>
        <figure class='chart chart--full'>
          <figcaption>
            <h3>The fastest TypeScript stack in all six settings</h3>
            <p>{describeLead(measurements)}</p>
          </figcaption>
          <div class='chart__pair'>
            <div>
              <p>API only</p>
              <Drawing name='typescript-api' />
            </div>
            <div>
              <p>Full application</p>
              <Drawing name='typescript-app' />
            </div>
          </div>
        </figure>
        <h3 class='charts__title'>Pages, compared with Next.js</h3>
        <Chart
          name='pages'
          level='h4'
          title={`${count(pages.runtimes[0].rate)} pages per second with Bun`}
          wide
        >
          <p>
            Each page shows 50 orders from PostgreSQL, on 2 vCPUs. NetScript reads them through
            Drizzle ORM, and Next.js with plain SQL. Next.js renders {count(pages.rival)}{' '}
            pages per second.{' '}
            <a class='link' href={pageUrl('/benchmarks/#web-ssr-f1')}>All page results</a>
          </p>
        </Chart>
        <Chart name='script' level='h4' title='No JavaScript when nothing needs it'>
          <p>
            This page has no islands, so NetScript sends no script file. Next.js sends{' '}
            {Math.round(pages.script.rival)} KB with gzip for the same page.
          </p>
        </Chart>
        <h3 class='charts__title'>Cache and cold start</h3>
        <Chart
          name='cache'
          level='h4'
          title={`${cached}% of the reads never reach PostgreSQL`}
          wide
        >
          <p>
            One run of the full NetScript application on 2 vCPUs with the <Kept>built-in</Kept>{' '}
            cache. When a key is missing, one request loads it for all.
          </p>
        </Chart>
        <Chart name='starts' level='h4' title={`${median(starts[0])} ms to the first response`}>
          <p>
            {starts[0].length}{' '}
            cold starts of a NetScript API and of the full application, compiled with Bun. The bold
            figure is the median.
          </p>
        </Chart>
      </div>
      <Onward id='all-results' href={`/benchmarks/${query({ ...RESULTS, vs: rival.id })}`}>
        All results
        <small>
          The method, the machine, the data and the source code of every stack. In the tests of the
          API, all of them have the same PostgreSQL, 64 connections and an ORM.
        </small>
      </Onward>
    </section>
  );
}

/** The stack to compare with: words on a wide screen, and a list on a phone. */
function RivalPicker(): JSX.Element {
  const label = 'Compare NetScript with';
  return (
    <div class='rival'>
      <p aria-hidden='true'>{label}</p>
      <Words
        small
        label={label}
        choices={rivals.map((name) => ({ value: name, label: name }))}
        current={rivals.indexOf(FIRST_RIVAL)}
      />
      <PickList label={label} choices={rivals} picked={FIRST_RIVAL} />
    </div>
  );
}

function Race(): JSX.Element {
  const [wide, phone] = [gridFor(us.rate, LANE.wide, false), gridFor(us.rate, LANE.phone, true)];
  return (
    <div
      class='race num'
      style={{ '--lane': LANE.wide / wide.height, '--lane-phone': LANE.phone / phone.height }}
    >
      {measurements.stacks.map(({ name, rate }) => (
        <p
          key={name}
          data-us={name === US ? '' : undefined}
          data-rival={name === FIRST_RIVAL ? '' : undefined}
        >
          <b>{name}</b>
          <svg aria-hidden='true' viewBox={`0 0 ${us.rate} 1`} preserveAspectRatio='none'>
            <path d={`M0 0H${rate}V1H0Z`} />
          </svg>
          <em>{count(rate)}</em>
        </p>
      ))}
    </div>
  );
}

function Drawing({ name }: { name: ChartName }): JSX.Element {
  const picked = { rival: FIRST_RIVAL, percentile: P99 };
  const width = WIDTHS[name];
  const wide = drawChart(name, width, measurements, picked);
  return (
    <div class='chart__drawing'>
      <Drawn
        role='img'
        aria-label={wide.label}
        data-chart={name}
        width={width}
        wide={wide}
        phone={drawChart(name, PHONE_WIDTH, measurements, picked)}
      />
    </div>
  );
}

function Chart({ name, title, titleId, level: Title = 'h3', wide, children }: {
  name: ChartName;
  title: string;
  titleId?: string;
  level?: 'h3' | 'h4';
  wide?: boolean;
  children: ComponentChildren;
}): JSX.Element {
  return (
    <figure class={wide ? 'chart chart--wide' : 'chart'}>
      <figcaption>
        <Title id={titleId}>{title}</Title>
        {children}
      </figcaption>
      <Drawing name={name} />
    </figure>
  );
}

/** The figures of the two stacks. */
function ReadOut({ id, at = '', values }: {
  id: string;
  at?: string;
  values: readonly string[];
}): JSX.Element {
  return (
    <p class='readout num' id={id}>
      <i hidden={!at}>{at}</i>
      <span data-us=''>
        {US} <b>{values[0]}</b>
      </span>
      <span>
        <i data-rival=''>{FIRST_RIVAL}</i> <b>{values[1]}</b>
      </span>
    </p>
  );
}
