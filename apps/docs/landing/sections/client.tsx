/** The typed client: a field gets a new name, and a service moves to another process. */
import type { JSX } from 'preact';
import { site } from '../../site.ts';
import { TRANSPORTS } from '../data/client.ts';
import { ChapterHead, Docs, Source, Words } from '../parts.tsx';

export function Client(): JSX.Element {
  const [first] = TRANSPORTS;
  return (
    <section class='sec wrap' id='client'>
      <ChapterHead title='Client'>
        The best part of it? The same applies to the frontend.{' '}
        <Docs to='/services-sdk/sdk/#minimal-example'>createServiceClient()</Docs>{' '}
        brings you everything you built in your backend, typed in your frontend, for free. Rename a
        field, and the compiler shows you every line that still uses the old name.
      </ChapterHead>
      <div class='fig rename' data-errors={JSON.stringify(site.landing.renameErrors)}>
        <div class='rename__top'>
          <code class='rename__line'>
            <span>{'.input(z.object({ '}</span>
            <span>
              <b>email</b>
              {': z.email() '}
            </span>
            <span>{'}))'}</span>
          </code>
          <button type='button' class='btn btn--ink btn--s'>Rename the field</button>
        </div>
        <div class='compiler mono' aria-live='polite'></div>
        <div class='pair'>
          <Source path='services/members/routers/invite.ts' sample='invite.ts' fold='fold' />
          <Source path='apps/web/lib/send-invitation.ts' sample='client.ts' />
        </div>
      </div>
      <div class='fig transport'>
        <div class='transport__text'>
          <h3 class='heading'>Transports</h3>
          <p class='compact'>
            Run the service inside your web app or as its own process. The client then calls it over
            HTTP, at the address that Aspire gives it. The code of your pages doesn't change.
          </p>
          <Words label='Where the service runs' choices={TRANSPORTS} />
        </div>
        <div class='transport__code'>
          <Source path='apps/web/lib/clients.ts' sample='clients.ts' />
        </div>
        <dl class='transport__facts'>
          <div>
            <dt>Call</dt>
            <dd data-fact='call'>{first.call}</dd>
          </div>
          <div>
            <dt>Contract</dt>
            <dd>The same access rule, input check and typed errors in both.</dd>
          </div>
          <div>
            <dt>Processes</dt>
            <dd data-fact='processes'>{first.processes}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
