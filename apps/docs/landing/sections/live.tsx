/** Changes of the database in every open page. */
import type { JSX } from 'preact';
import { LIVE_NEWS, MEMBERS } from '../data/live.ts';
import { ChapterHead, CodeFacts, Docs, Kept } from '../parts.tsx';

export function Live(): JSX.Element {
  return (
    <section class='band band--soft' id='live'>
      <div class='sec wrap'>
        <ChapterHead title='Live data'>
          NetScript reads the{' '}
          <Docs to='/data-persistence/realtime-and-caching/#logical-wal-cdc-dbcdcport-and-durable-fan-out'>
            <Kept>write-ahead</Kept> log
          </Docs>{' '}
          of PostgreSQL and sends each commit to your open pages, your cache and your handlers. When
          one of them is down, your writes continue and the others wait. The log keeps the commits
          in order until it is back, up to the limit you set.
        </ChapterHead>
        <div class='fig live'>
          <svg aria-hidden='true' />
          <div class='log'>
            <p class='log__title'>Commits in the log</p>
            <ol aria-label='Commits in the log' />
          </div>
          <div class='open raised'>
            <p class='open__title'>Rows in an open page</p>
            <ul>
              {MEMBERS.map(({ id, name, role }) => (
                <li key={id}>
                  <b>{name}</b>
                  <span>{role}</span>
                </li>
              ))}
            </ul>
          </div>
          <div class='live__controls'>
            <button type='button' class='btn btn--ink btn--s'>Change a row</button>
            <button type='button' class='btn btn--s'>Start the stream</button>
            <p aria-live='polite'>{LIVE_NEWS.first}</p>
          </div>
        </div>
        <CodeFacts
          path='services/members/live.ts'
          sample='live.ts'
          facts={[
            {
              line: 'tables',
              title: 'Tables',
              text: 'You also get what other programs write to them.',
            },
            { line: 'fields', title: 'Columns', text: 'Only these leave the server.' },
            {
              line: 'key',
              title: 'Stream key',
              text: 'A page that reconnects resumes where it stopped.',
            },
          ]}
        >
          Live data comes with the Drizzle adapter for PostgreSQL.
        </CodeFacts>
      </div>
    </section>
  );
}
