/** The first screen: the title, the lead with the command, and a system that runs. */
import type { JSX } from 'preact';
import { site } from '../../site.ts';
import { measurements } from '../benchmarks.ts';
import { STAGES } from '../client/hero/model.ts';
import { FIRST_GUIDE, pageUrl } from '../links.ts';
import { Command, Kept, Picture } from '../parts.tsx';

/** What a visitor finds on this page. */
const INDEX = [
  ['levels', 'Architecture', 'Function, builder, factories, ports'],
  ['contracts', 'Contracts', 'Checked before your code runs'],
  ['pages', 'Pages', 'Typed routes, layers, partials, forms'],
  ['interface', 'Interface', `${site.landing.counts.components} components that you own`],
  ['jobs', 'Background jobs', 'Queues, schedules, webhooks, sagas'],
  ['live', 'Live data', 'PostgreSQL changes, streamed'],
  ['sign-in', 'Authentication', 'OAuth, Better Auth, WorkOS'],
  ['agents', 'AI agents', 'Chat, tools, approvals, views, MCP'],
  ['plugins', 'Plugins', 'Everything here, in your own package'],
  ['deploy', 'Deployment', 'One server, containers or a cluster'],
  ['benchmarks', 'Benchmarks', `Fastest API of ${measurements.stacks.length} stacks on 4 vCPUs`],
  ['desktop', 'Desktop', 'An installed app, drawn on the GPU'],
] as const;

export function Hero(): JSX.Element {
  return (
    <section class='cover' id='top'>
      <div class='wrap'>
        <h1 class='display'>
          A TypeScript framework <br class='br--s' />for <Kept>full-stack</Kept>{' '}
          <br class='br--l' />web apps <br class='br--s' />and <Kept>distributed systems.</Kept>
        </h1>
        <div class='cover__row'>
          <p class='lead'>
            Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact. Run
            a service inside the web app or on its own server. The code that calls it stays the
            same.
          </p>
          <div class='cover__act'>
            <a class='btn btn--ink btn--deep' href={pageUrl(FIRST_GUIDE)}>Get started</a>
            <Command>deno run -A jsr:@netscript/cli init my-app</Command>
          </div>
        </div>
      </div>
      <div class='net' id='net'>
        <div class='wrap'>
          <div
            class='net__in'
            role='group'
            aria-label='A running system. Press a part to send a signal through it.'
          >
          </div>
        </div>
        <noscript>
          <div class='still'>
            <Picture
              name='system'
              text='A web app, services, a worker, sagas, streams, PostgreSQL and Redis, connected'
              width={1440}
              height={383}
              schemes={['light']}
            />
            <p class='wrap'>{STAGES[2].text}</p>
          </div>
        </noscript>
        <div class='wrap'>
          <div class='net__bar' role='group' aria-label='Size of the system'>
            <svg aria-hidden='true'>
              <path />
              <path />
              <circle r='5' />
            </svg>
            {STAGES.map(({ name }, index) => (
              <button key={name} type='button' aria-pressed={index === 0}>{name}</button>
            ))}
          </div>
          <div class='net__foot'>
            <p class='net__say' aria-live='polite'>{STAGES[0].text}</p>
            <p class='net__tip'>Press or drag any part.</p>
          </div>
        </div>
      </div>
      <div class='wrap'>
        <nav class='index' aria-label='On this page'>
          {INDEX.map(([id, name, text]) => (
            <a key={id} href={`#${id}`}>
              <strong>{name}</strong>
              <span>{text}</span>
            </a>
          ))}
        </nav>
      </div>
    </section>
  );
}
