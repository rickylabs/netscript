/** The builder below the header: the app in its window, the front, the settings, and the commands. */
import type { VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_PRESET, DEFAULT_SCREEN, SCREENS_URL } from '../catalog.ts';
import { enterApp, setFull, toTake } from './actions.ts';
import { Front } from './front.tsx';
import { Icon } from './icons.tsx';
import { list, wall } from './load.ts';
import { NoticeStrip } from './notice.tsx';
import { onChange, state } from './state.ts';
import { Take } from './take.tsx';

/** The address of the app in the frame. Both scripts of the page know it by these attributes. */
const APP = `${SCREENS_URL}?component=${DEFAULT_SCREEN}&theme=${DEFAULT_PRESET}`;

/** The app stays the same element, whatever the page around it does. */
function AppFrame({ address }: { address: string }): VNode {
  return (
    <iframe
      title='The app in this theme. Press a part to change it.'
      tabIndex={state.full ? undefined : -1}
      data-component-preview
      data-editor
      src={address}
    />
  );
}

export function Page({ address = APP }: { address?: string }): VNode {
  const [, draw] = useState(0);
  // The address can hold the path of the site, so the script keeps the one of the document.
  const src = useRef(address).current;
  useEffect(() => onChange(() => draw((count) => count + 1)), []);
  const { side, narrow, full } = state;
  const List = list.now?.List;
  const Wall = wall.now?.Wall;
  return (
    <main
      id='main'
      data-side={side || undefined}
      data-narrow={narrow || undefined}
      data-full={full || undefined}
      inert={!!state.wall}
    >
      <p class='skips'>
        <a href='#take' onClick={toTake}>Go to the command</a>
      </p>
      <section class='stage' aria-label='Your theme in an app'>
        <Front />
        <div class='side'>
          <div class='side__in' id='settings' inert={!side}>{List && <List />}</div>
        </div>
        <div class='app'>
          <button type='button' class='skip' onClick={enterApp}>Go into the app</button>
          <AppFrame address={src} />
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
      {state.wall && Wall && <Wall {...state.wall} />}
    </main>
  );
}
