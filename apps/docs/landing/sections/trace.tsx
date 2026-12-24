/** One recorded trace: each process with its own time and, inside it, its spans. */
import type { ComponentChildren, CSSProperties, JSX } from 'preact';
import {
  OPEN_PROCESS,
  OPEN_SPAN,
  type ProcessId,
  type Span,
  SPAN_COUNT,
  SPANS,
  TRACE,
  type TracePart,
} from '../data/trace.ts';
import { ChapterHead, Docs, Inline } from '../parts.tsx';

const COLORS: Readonly<Record<ProcessId, string>> = {
  web: 'var(--ink)',
  members: 'var(--sig)',
  'workers-api': 'var(--gold)',
  worker: 'var(--blue)',
};

const share = (value: number) => `${(value * 100).toFixed(2)}%`;

export function Trace(): JSX.Element {
  // The bars appear in the order of the rows.
  let order = 0;
  return (
    <section class='band inked' id='trace'>
      <div class='sec wrap'>
        <ChapterHead title='Traces'>
          <Docs to='/observability/telemetry/#what-is-traced-automatically'>OpenTelemetry</Docs>
          {' '}
          is wired everywhere: services, database, queues, jobs and subprocesses. This is{' '}
          <Docs to='/observability/telemetry/#one-trace-across-processes'>
            one request across 4 processes
          </Docs>, and there is no tracing code in the app.
        </ChapterHead>
        <div class='fig trace'>
          {TRACE.map((part) => (
            <div key={part.title} class='trace__part'>
              <Axis part={part} />
              {part.processes.map(({ id, name, operation }) => {
                const [process, ...spans] = SPANS[id];
                return (
                  <details
                    key={id}
                    class='trace__process'
                    style={{ '--c': COLORS[id] }}
                    open={id === OPEN_PROCESS}
                  >
                    <summary>
                      <span class='trace__name'>
                        <svg viewBox='0 0 14 14' aria-hidden='true'>
                          <path d='M4 1.5L10 7L4 12.5' />
                        </svg>
                        <span>
                          <b>{name}</b>
                          <small class='mono'>{operation}</small>
                        </span>
                      </span>
                      <Bar part={part} span={process} order={order++} />
                    </summary>
                    <ul>
                      {spans.map((span) => (
                        <SpanRow key={`${span[0]} ${span[1]}`} span={span}>
                          <Bar part={part} span={span} order={order++} />
                        </SpanRow>
                      ))}
                    </ul>
                  </details>
                );
              })}
            </div>
          ))}
          <div class='trace__foot'>
            <button
              type='button'
              class='btn btn--s'
              aria-pressed='false'
              data-other='Show the main spans'
            >
              Show all {SPAN_COUNT} spans
            </button>
            <p class='caption'>
              The <Docs to='/explanation/aspire/#the-dashboard'>Aspire dashboard</Docs>{' '}
              shows your traces while you develop. Any OpenTelemetry backend can store them.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function Axis({ part: { title, from, to, ticks } }: { part: TracePart }): JSX.Element {
  const at = (tick: number): CSSProperties => ({ '--x': share((tick - from) / (to - from)) });
  return (
    <>
      <div class='trace__grid' aria-hidden='true'>
        {ticks.map((tick) => <i key={tick} style={at(tick)} />)}
      </div>
      <div class='trace__head'>
        <h3>{title}</h3>
        <div class='trace__axis num' aria-hidden='true'>
          {ticks.map((tick) => <span key={tick} style={at(tick)}>{tick} ms</span>)}
        </div>
      </div>
    </>
  );
}

function Bar({ part: { from, to }, span: [, start, length], order }: {
  part: TracePart;
  span: Span;
  order: number;
}): JSX.Element {
  const style = {
    '--x': share((start - from) / (to - from)),
    '--w': share(length / (to - from)),
    '--o': `${order}`,
  };
  return (
    <>
      <span class='trace__lane'>
        <i style={style} />
      </span>
      <span class='trace__time num'>{length.toFixed(length < 1 ? 2 : 1)} ms</span>
    </>
  );
}

function SpanRow({ span: [name, , , detail, label], children }: {
  span: Span;
  children: ComponentChildren;
}): JSX.Element {
  const row = (
    <>
      <span class='trace__name mono'>{label ?? name}</span>
      {children}
    </>
  );
  return (
    <li data-minor={label ? undefined : ''}>
      {detail
        ? (
          <details open={label === OPEN_SPAN}>
            <summary class='trace__span'>{row}</summary>
            <p class='trace__detail mono'>
              <Inline>{detail}</Inline>
            </p>
          </details>
        )
        : <div class='trace__span'>{row}</div>}
    </li>
  );
}
