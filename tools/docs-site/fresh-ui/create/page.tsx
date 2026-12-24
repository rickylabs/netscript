/** The builder below the header: the app in its window, the front, the settings, and the commands. */
import type { VNode } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_PRESET, DEFAULT_SCREEN, SCREENS_URL } from '../catalog.ts';
import { enterApp, setFull, toTake } from './actions.ts';
import { Front } from './front.tsx';
import { Icon } from './icons.tsx';
import { list, wall } from './load.ts';
import { NoticeStrip } from './notice.tsx';
import { onChange, state } from './state.ts';
import { Take } from './take.tsx';

/** The address of the app in the frame. */
export const APP: string = `${SCREENS_URL}?component=${DEFAULT_SCREEN}&theme=${DEFAULT_PRESET}`;

interface PageProps {
  /** The address of the app. The document can have it with the path of the site. */
  readonly address?: string;
  /** Runs after each time that the page is drawn. */
  readonly onDraw?: () => void;
}

export function Page({ address = APP, onDraw }: PageProps): VNode {
  const [, draw] = useState(0);
  // The app stays the same element with the same address, whatever the page around it does.
  const src = useRef(address).current;
  useLayoutEffect(() => onChange(() => draw((count) => count + 1)), []);
  useEffect(() => onDraw?.());
  const { side, narrow, full } = state;
  const List = list.now?.List;
  const Wall = wall.now?.Wall;
  return (
    <>
      <div
        role='main'
        id='main'
        class='builder'
        data-side={side || undefined}
        data-narrow={narrow || undefined}
        data-full={full || undefined}
        inert={!!state.wall}
      >
        <p class='skips' data-twin-ignore>
          <a href='#take' onClick={toTake}>Go to the command</a>
        </p>
        <section class='stage' aria-label='Your theme in an app' data-twin-ignore>
          <Front />
          <div class='side'>
            <div class='side__in' id='settings' inert={!side}>{List && <List />}</div>
          </div>
          <div class='app'>
            <button type='button' class='skip' onClick={enterApp}>Go into the app</button>
            <iframe
              title='The app in this theme. Press a part to change it.'
              tabIndex={full ? undefined : -1}
              data-component-preview
              data-editor
              src={src}
            />
          </div>
          <NoticeStrip />
          {full && (
            <div class='back'>
              <button type='button' onClick={() => setFull(false)}>
                <Icon name='close' />Back to the builder
              </button>
            </div>
          )}
        </section>
        <Take />
      </div>
      {state.wall && Wall && <Wall {...state.wall} />}
    </>
  );
}
