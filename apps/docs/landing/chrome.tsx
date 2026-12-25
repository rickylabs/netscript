/** The header and the footer of the landing page. */
import type { JSX } from 'preact';
import { FACE, NAME, SIDES } from '../components/logo.tsx';
import { HUB_PATH } from '../content/hub-model.ts';
import { CHAPTERS } from './chapters.ts';
import { LineIcon, MoonIcon, SunIcon, SwapIcon } from './icons.tsx';
import { FIRST_GUIDE, pageUrl, REPOSITORY } from './links.ts';

export function Header(): JSX.Element {
  const guide = pageUrl(FIRST_GUIDE);
  return (
    <header class='bar'>
      <div class='wrap'>
        <a class='sign' href='#top' aria-label='NetScript home'>
          <svg class='mark' viewBox='0 0 33 32' aria-hidden='true'>
            <path class='mark__side' d={SIDES} />
            <path d={FACE} />
          </svg>
          <svg class='sign__name' viewBox='40.5 -1 154 40' aria-hidden='true'>
            <path d={NAME} />
          </svg>
        </a>
        <button type='button' class='where' aria-expanded='false' aria-controls='toc'>
          <span></span>
          <LineIcon name='down' />
        </button>
        <div class='bar__menu' id='bar-menu'>
          <nav class='bar__nav' aria-label='Main'>
            <a href={pageUrl(HUB_PATH)}>Docs</a>
            <a href={pageUrl('/reference/')}>Reference</a>
            <a href={pageUrl('/benchmarks/')}>Benchmarks</a>
            <a href={REPOSITORY}>GitHub</a>
            <a class='go' href={guide}>Get started</a>
          </nav>
          <nav class='toc' id='toc' aria-label='Chapters'>
            <div class='wrap'>
              {CHAPTERS.map(([id, name]) => <a key={id} href={`#${id}`}>{name}</a>)}
            </div>
          </nav>
        </div>
        <button
          type='button'
          class='icon-btn'
          aria-label='Use the dark theme'
          data-scheme-button=''
        >
          <SwapIcon>
            <MoonIcon />
            <SunIcon />
          </SwapIcon>
        </button>
        <a class='btn btn--xs' href={guide}>Get started</a>
        <button
          type='button'
          class='icon-btn menu'
          aria-label='Menu'
          aria-expanded='false'
          aria-controls='bar-menu'
        >
          <SwapIcon>
            <LineIcon name='menu' />
            <LineIcon name='close' />
          </SwapIcon>
        </button>
      </div>
    </header>
  );
}

const FOOTER = [
  ['Documentation', [
    ['Get started', FIRST_GUIDE],
    ['Guides', '/how-to/'],
    ['Architecture', '/explanation/architecture/'],
    ['Reference', '/reference/'],
  ]],
  ['Interface', [
    ['Theme builder', '/create/'],
    ['Components', '/design-system/components/'],
    ['Charts', '/reference/charts/'],
    ['Tutorials', '/tutorials/'],
  ]],
  ['Project', [
    ['GitHub', REPOSITORY],
    ['Packages on JSR', 'https://jsr.io/@netscript'],
    ['Benchmarks', '/benchmarks/'],
    ['Apache 2.0 license', `${REPOSITORY}/blob/main/LICENSE`],
  ]],
] as const;

export function Footer(): JSX.Element {
  return (
    <footer class='foot wrap'>
      <svg class='foot__mark' viewBox='0 0 32 32.75' aria-hidden='true'>
        <path class='mark__side' d={SIDES} />
        <path d={FACE} />
      </svg>
      {FOOTER.map(([title, links]) => (
        <nav key={title} aria-label={title}>
          <b>
            {title === 'Documentation' ? <a href={pageUrl(HUB_PATH)}>{title}</a> : title}
          </b>
          {links.map(([name, to]) => (
            <a key={name} href={to.startsWith('/') ? pageUrl(to) : to}>{name}</a>
          ))}
        </nav>
      ))}
    </footer>
  );
}
