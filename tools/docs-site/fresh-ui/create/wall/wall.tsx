/** All themes as large pictures of the same app, and a field that opens a theme from elsewhere. */
import type { VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PRESET_GROUPS } from '../../catalog.ts';
import { chooseTheme, closeWall, openFromWall } from '../actions.ts';
import { PAGE, type ThemeFacts } from '../facts.ts';
import { Icon } from '../icons.tsx';
import { appScheme, facts, look } from '../state.ts';

const PHONE = '(max-width: 599px)';
const SIZES = { desktop: [720, 461], phone: [360, 559] } as const;

/** A picture of the app in one theme. The build has one for light and dark, on a desktop and a phone. */
function Picture({ id, name }: ThemeFacts): VNode {
  const device = matchMedia(PHONE).matches ? 'phone' : 'desktop';
  const [width, height] = SIZES[device];
  // The script lies in a folder of the site, so the path of the site comes from its address.
  const folder = new URL(`../../..${PAGE.pictures}`, import.meta.url);
  return (
    <button
      type='button'
      class='pic'
      aria-pressed={id === look().theme}
      onClick={() => void chooseTheme(id)}
    >
      <span class='raised'>
        <img
          src={new URL(`${id}-${appScheme()}-${device}.webp`, folder).href}
          alt=''
          width={width}
          height={height}
          loading='lazy'
        />
      </span>
      <b>{name}</b>
    </button>
  );
}

interface WallProps {
  /** A text that somebody wanted to open, and why it cannot be read. */
  readonly text: string;
  readonly problem: string;
}

function OpenTheme({ text: first, problem: known }: WallProps): VNode {
  const [text, setText] = useState(first);
  const [problem, setProblem] = useState(known);
  const file = useRef<HTMLInputElement>(null);
  const open = async (input: string | File): Promise<void> =>
    setProblem(await openFromWall(input) ?? '');
  const openText = (): void => {
    if (text.trim()) void open(text.trim());
    else setProblem('Enter a theme code, a link or JSON.');
  };
  return (
    <div class='open'>
      <div class='field'>
        <input
          aria-label='Theme code, link or JSON'
          aria-describedby={problem ? 'open-problem' : undefined}
          aria-invalid={!!problem}
          placeholder='Theme code, link or JSON'
          value={text}
          autocomplete='off'
          spellcheck={false}
          onInput={(event) => setText(event.currentTarget.value)}
          onKeyDown={({ key }) => key === 'Enter' && openText()}
        />
        <button type='button' class='btn btn--s' onClick={openText}>Open</button>
      </div>
      <button type='button' class='btn btn--s open__file' onClick={() => file.current!.click()}>
        <Icon name='file' size={19} />Choose a file
      </button>
      <input
        ref={file}
        type='file'
        accept='.json,application/json'
        aria-label='Theme file'
        hidden
        onChange={({ currentTarget }) => {
          const chosen = currentTarget.files?.[0];
          if (chosen) void open(chosen);
          // The same file can come again after a change.
          currentTarget.value = '';
        }}
      />
      {problem && <p class='problem' id='open-problem' role='alert'>{problem}</p>}
    </div>
  );
}

export function Wall(props: WallProps): VNode {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The header stays in use, so Tab goes there and back.
    host.current!.scrollTo({ top: 0 });
  }, []);
  return (
    <div class='wall' ref={host} role='dialog' aria-labelledby='wall-title'>
      <div class='wall__head'>
        <h2 id='wall-title'>Themes</h2>
        <p>
          The same app in {facts.themes.length}{' '}
          themes. Your own changes stay when you take another one.
        </p>
        <OpenTheme {...props} />
        <button
          type='button'
          class='icon-btn'
          aria-label='Close the themes'
          onClick={() => void closeWall()}
        >
          <Icon name='close' size={26} />
        </button>
      </div>
      {PRESET_GROUPS.map(({ id, label }) => (
        <section key={id}>
          <h3>{label}</h3>
          <div class='wall__grid'>
            {facts.themes.filter(({ group }) => group === id).map((theme) => (
              <Picture key={theme.id} {...theme} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
