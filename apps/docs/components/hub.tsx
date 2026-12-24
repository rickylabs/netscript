import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import { AGENTS, HUB, HUB_AREAS, HUB_KINDS, type HubKind } from '../content/hub.ts';
import { HUB_INTRO, HUB_TITLE, type HubLink } from '../content/hub-model.ts';
import { beadPath } from '../content/system-figure.ts';
import Search from '../islands/Hub.tsx';
import { type Body, bridge } from '../landing/client/shapes.ts';
import { assetUrl, pageUrl } from '../landing/links.ts';
import { Fold } from './hub-paths.tsx';

const DIATAXIS = 'https://diataxis.fr/';

/** What needs a script stays away without one. The style stands in the page, so nothing jumps. */
const NO_SCRIPT =
  '.hub-seek,.hub-narrowing,.hub-tool button{display:none!important}.hub-tool{margin-top:32px}';

/** The middle of the cross: its four arms grow out of one bead. */
const KNOT: Body = { x: 0, y: 0, r: 12 };
const ARMS = [[-60, 0], [60, 0], [0, -60], [0, 60]].map(([x, y]) =>
  bridge(KNOT, { x, y, r: 1 }, .9, { phi: .42, near: 2.3 })
);
const TIP = beadPath(12, 4.6, 4.6, { above: false, below: true });

/** The entrance of the documentation at `/docs/`. */
export function Hub(): VNode {
  return (
    <>
      <noscript>
        <style>{NO_SCRIPT}</style>
      </noscript>
      <section class='hub-head' data-pagefind-body='' data-pagefind-filter='lane:Concepts'>
        <h1>{HUB_TITLE}</h1>
        <p>{HUB_INTRO}</p>
      </section>
      <Search model={HUB} />
      <Kinds />
      <Areas />
      <Agents />
    </>
  );
}

function Name({ link }: { link: HubLink }): VNode {
  return <a href={link.href} class={link.isCode ? 'hub-code' : undefined}>{link.name}</a>;
}

/** A link that leads on, with its arrow. */
function Forward({ link: { name, href } }: { link: HubLink }): VNode {
  return (
    <a class='hub-all' href={href}>
      {name}
      <Icon name='arrow-right' size={18} />
    </a>
  );
}

/** One of the two lines that part the four kinds. It ends in a bead on both sides. */
function Strand({ isLevel }: { isLevel?: boolean }): VNode {
  return (
    <div class={isLevel ? 'hub-strand hub-strand--level' : 'hub-strand'} aria-hidden='true'>
      {[0, 1].map((end) => (
        <svg key={end} viewBox='0 0 24 24' width='24' height='24'>
          <path d={TIP} />
        </svg>
      ))}
    </div>
  );
}

function Kinds(): VNode {
  return (
    <section class='hub-part'>
      <header>
        <h2>Four kinds of page</h2>
        <p>
          The documentation follows <a href={DIATAXIS}>Diátaxis</a>.
        </p>
      </header>
      <div class='hub-needs'>
        {HUB_KINDS.map((kind, i) => <Need key={kind.title} kind={kind} isTold={!i} />)}
        <Strand isLevel />
        <Strand />
        <svg class='hub-knot' viewBox='-61 -61 122 122' width='122' height='122' aria-hidden='true'>
          {ARMS.map((d) => <path key={d} d={d} />)}
          <circle r={KNOT.r} />
        </svg>
      </div>
    </section>
  );
}

/** A kind with its first pages. On a phone only the tutorials keep the line of each page. */
function Need({ kind, isTold }: { kind: HubKind; isTold: boolean }): VNode {
  const { title, when, line, all, pages } = kind;
  return (
    <section class={isTold ? 'hub-need hub-need--told' : 'hub-need'}>
      <small>{when}</small>
      <h3>{title}</h3>
      <p>{line}</p>
      <ul>
        {pages.map(({ name, href, isCode, line }) => (
          <li key={href}>
            <a href={href}>
              <b class={isCode ? 'hub-code' : undefined}>{name}</b>
              <span>{line}</span>
            </a>
          </li>
        ))}
      </ul>
      <Forward link={all} />
    </section>
  );
}

function Areas(): VNode {
  return (
    <section class='hub-part'>
      <header>
        <h2>What the docs cover</h2>
      </header>
      <div class='hub-areas'>
        {HUB_AREAS.map(({ id, name, href, pages }, i) => (
          <section key={id}>
            <Fold
              title={name}
              wideTitle={href && <Forward link={{ name, href }} />}
              isOpen={!i}
            >
              <div>
                {href && <a class='hub-overview' href={href}>Overview</a>}
                {pages.map((page) => <Name key={page.href} link={page} />)}
              </div>
            </Fold>
          </section>
        ))}
      </div>
    </section>
  );
}

function Agents(): VNode {
  const { files, twin, commands, toolCount, tools, guide } = AGENTS;
  return (
    <section class='hub-part'>
      <header>
        <h2>For coding agents</h2>
      </header>
      <div class='hub-agents'>
        <section>
          <h3>Plain text</h3>
          <ul>
            {files.map(([name, line]) => (
              <li key={name} class='hub-act'>
                <code>/{name}</code>
                <span>{line}</span>
                <a class='docs-round' href={assetUrl(name)} aria-label={`Open /${name}`}>
                  <Icon name='arrow-right' size={22} />
                </a>
              </li>
            ))}
            <li>
              <code>{twin[0]}</code>
              <span>{twin[1]}</span>
            </li>
          </ul>
        </section>
        <section>
          <h3>MCP server</h3>
          <ul>
            {commands.map(([command, line]) => (
              <li key={command} class='hub-act'>
                <code>{command}</code>
                <span>{line}</span>
                <button
                  type='button'
                  class='docs-round js-only'
                  aria-label={`Copy ${command}`}
                  data-hub-copy={command}
                >
                  <Icon name='copy' size={22} />
                  <Icon name='check' size={22} />
                  <span class='docs-sr' role='status' />
                </button>
              </li>
            ))}
            <li>
              <span>{toolCount} tools, such as</span>
              <span class='hub-tools'>{tools.map((tool) => <code key={tool}>{tool}</code>)}</span>
            </li>
          </ul>
          <Forward link={{ name: 'Agent tooling', href: pageUrl(guide) }} />
        </section>
      </div>
    </section>
  );
}
