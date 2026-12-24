/** What stands around the builder and never changes: the header, the footer, and a text for a page without scripts. */
import type { ComponentChildren, VNode } from 'preact';
import { FACE, NAME, SIDES } from '../../../../apps/docs/components/logo.tsx';

const LINKS = [
  ['/design-system/', 'Design system'],
  ['/design-system/components/', 'Components'],
  ['/web-layer/how-to/theme-your-app/', 'Theme your app'],
  ['/design-system/token-contract/', 'Token contract'],
] as const;

const Links = ({ label }: { label: string }): VNode => (
  <nav aria-label={label} data-twin-ignore>
    {LINKS.map(([href, title]) => <a key={href} href={href}>{title}</a>)}
  </nav>
);

/** The figure of the look that a press on the button brings. */
const Glyph = ({ path }: { path: string }): VNode => (
  <svg viewBox='0 0 24 24' width='21' height='21' aria-hidden='true'>
    <path d={path} />
  </svg>
);
const MOON = 'M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14Z';
const SUN =
  'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4';

export const Header = (): VNode => (
  <header class='bar' role='banner' aria-label='NetScript'>
    <a class='sign' href='/' aria-label='NetScript home' data-twin-ignore>
      <svg class='sign__mark' viewBox='0 0 33 32' aria-hidden='true'>
        <path class='sign__side' d={SIDES} />
        <path d={FACE} />
      </svg>
      <svg class='sign__name' viewBox='40.5 -1 154 40' aria-hidden='true'>
        <path d={NAME} />
      </svg>
    </a>
    <h1>Theme builder</h1>
    <p class='sr'>
      Choose a theme for a NetScript app. Change its colors, fonts and shapes in the app itself, and
      copy one command.
    </p>
    <Links label='Design system' />
    <button type='button' class='icon-btn' data-scheme-button aria-label='Page in light or dark'>
      <span class='swap'>
        <Glyph path={MOON} />
        <Glyph path={SUN} />
      </span>
    </button>
  </header>
);

const Key = ({ mac, children }: { mac?: string; children: ComponentChildren }): VNode => (
  <kbd data-mac={mac}>{children}</kbd>
);

export const Footer = (): VNode => (
  <footer class='foot' role='contentinfo' data-twin-ignore>
    <p>
      <Key>R</Key> Shuffle <Key>D</Key> App in light or dark <Key>/</Key> Find a setting{' '}
      <Key mac='⌘ Z'>Ctrl Z</Key> Undo <Key mac='⇧ ⌘ Z'>Ctrl Shift Z</Key> Redo <Key>Esc</Key> Close
    </p>
    <Links label='More about themes' />
  </footer>
);

/** `cli` starts a command, and `code` is the first theme. */
export const NoScript = ({ cli, code }: { cli: string; code: string }): VNode => (
  <noscript>
    <p class='no-script'>
      The builder needs JavaScript. Every theme also works as a code:{' '}
      <code>{cli} init my-app --preset {code}</code>
    </p>
  </noscript>
);
