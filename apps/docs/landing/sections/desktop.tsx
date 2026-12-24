/** Desktop: the same app in a window of its own. */
import type { JSX } from 'preact';
import { processes } from '../client/desktop/processes.ts';
import { windows } from '../benchmarks.ts';
import { DESKTOP_LINES } from '../data/desktop.ts';
import { pageUrl } from '../links.ts';
import { ChapterHead, Code, CommandTable, Docs, PartHead, Picture } from '../parts.tsx';

const APP = 'Acme Studio';

export function Desktop(): JSX.Element {
  return (
    <section class='sec wrap' id='desktop'>
      <ChapterHead title='Desktop'>
        Your NetScript app can leave the browser. It gets a window of its own and takes its API, its
        jobs and its data with it. People install it from one file, and it works without a server or
        a network.
      </ChapterHead>
      <div class='fig desktop'>
        <Window />
        <div class='desktop__text'>
          <h3 class='heading'>This window has no browser inside.</h3>
          <p class='compact'>
            Preact draws it straight on the GPU, through GPUIX. The window and its service are one
            process. The app starts your workers next to it, and stops them when it closes.
          </p>
          <p class='desktop__start'>
            <strong class='num'>
              {windows[0].start}
              <small>ms</small>
            </strong>
            <span>
              from the start to a window with its data, compiled with Bun, on Linux without a
              graphics card
            </span>
          </p>
        </div>
      </div>
      <div class='fig definition src'>
        <p class='file'>
          <code>desktop/main.tsx</code>
        </p>
        <Code sample='desktop.tsx' beside={(key) => DESKTOP_LINES[key]} />
      </div>
      <PartHead title='Or keep the pages you have.'>
        A web view, from the system or with Chromium inside, shows your pages as they are. Fresh UI
        has the{' '}
        <Docs to='/web-layer/how-to/build-a-desktop-frontend/#4-wire-native-chrome-without-hiding-policy'>
          window frame
        </Docs>, the tray menu, the dialogs and the notifications for it. Both kinds of window get
        the same installers and{' '}
        <Docs to='/web-layer/how-to/build-a-desktop-frontend/#6-render-update-ready-events-exhaustively'>
          signed updates
        </Docs>.
      </PartHead>
      <Memory />
      <CommandTable
        caption='Commands for desktop apps'
        rows={[
          [
            'netscript ui:add native --app studio',
            'Adds components that draw on the GPU and in a browser.',
          ],
          [
            'netscript deploy desktop package --renderer gpuix --all-targets',
            'Builds the installers for Windows, Linux and Macs with Apple silicon. Without the renderer option, the window is a web view.',
          ],
          [
            'netscript deploy desktop release prepare',
            "Signs an update. If the new version doesn't start, the app goes back to the one before.",
          ],
        ]}
      />
    </section>
  );
}

/** A window whose buttons work: it hides, takes the whole width, and restarts into an update. */
function Window(): JSX.Element {
  return (
    <div class='desktop__stage'>
      <div class='window raised'>
        <div class='window__bar'>
          <b>{APP}</b>
          <span>
            <button type='button' value='hide' aria-label='Hide the window'>
              <svg viewBox='0 0 24 24' aria-hidden='true'>
                <path d='M6 12H18' />
              </svg>
            </button>
            <button
              type='button'
              value='maximise'
              aria-pressed='false'
              aria-label='Maximise the window'
              data-other='Restore the size of the window'
            >
              <svg viewBox='0 0 24 24' aria-hidden='true'>
                <path d='M8 5.5H16A2.5 2.5 0 0 1 18.5 8V16A2.5 2.5 0 0 1 16 18.5H8A2.5 2.5 0 0 1 5.5 16V8A2.5 2.5 0 0 1 8 5.5Z' />
              </svg>
            </button>
            <button type='button' value='hide' aria-label='Close the window'>
              <svg viewBox='0 0 24 24' aria-hidden='true'>
                <path d='M6 6L18 18M18 6L6 18' />
              </svg>
            </button>
          </span>
        </div>
        <div class='window__view'>
          <Picture
            name='native'
            text='A dashboard with amounts, a chart and live activity, drawn on the GPU'
            width={1240}
            height={800}
          />
          <div class='window__update' role='status'>
            <p>
              <b>An update is ready</b>
              <span>It was downloaded and its signature is valid.</span>
            </p>
            <button class='btn btn--s btn--ink' type='button' value='update'>Restart now</button>
          </div>
        </div>
      </div>
      <button class='btn desktop__open' type='button' hidden>Open {APP}</button>
    </div>
  );
}

/** The same app in four windows. */
function Memory(): JSX.Element {
  return (
    <figure class='fig memory'>
      <dl class='processes'>
        {windows.map(({ name, processes: count, memory, start }) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd class='processes__figure'>
              <svg
                viewBox='0 0 120 120'
                aria-hidden='true'
                data-processes={count}
                data-memory={memory}
                dangerouslySetInnerHTML={{
                  __html: processes({ processes: count, memory }, 1),
                }}
              />
            </dd>
            <dd class='num'>
              {memory}
              <small>MB</small>
            </dd>
            <dd class='caption'>
              {count === 1 ? '1 process' : `${count} processes`}, open after {start} ms
            </dd>
          </div>
        ))}
      </dl>
      <figcaption class='caption'>
        The same app in four windows, with its service, on Linux with 2 vCPUs and without a graphics
        card. Each circle is a process, and together their area is the memory. What processes share
        counts once.{' '}
        <a class='link' href={pageUrl('/benchmarks/#desktop-linux')}>All desktop results</a>
      </figcaption>
    </figure>
  );
}
