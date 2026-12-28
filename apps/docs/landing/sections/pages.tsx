/** One page from its route to its layout, and the app that it gives. */
import type { ComponentChildren, JSX } from 'preact';
import MembersApp, { type Zone } from '../../islands/MembersApp.tsx';
import { ChapterHead, Code, Docs, Source } from '../parts.tsx';

const ZONES: readonly Zone[] = ['header', 'panel', 'chart', 'members', 'island'];

export function Pages(): JSX.Element {
  return (
    <section class='band band--soft' id='pages'>
      <div class='sec wrap'>
        <ChapterHead title='Pages'>
          When you create a route, everything is at home. You write your{' '}
          <Docs to='/web-layer/route/#the-mechanism-contract-reference-generated-tree'>
            route contract
          </Docs>, you add your{' '}
          <Docs to='/web-layer/resources/#shared-substrate-local-props'>resources</Docs>, your{' '}
          <Docs to='/web-layer/layers/#two-ways-to-configure-a-layer'>layers</Docs>, your{' '}
          <Docs to='/web-layer/form/#one-call-four-installs'>forms</Docs> and your{' '}
          <Docs to='/web-layer/layers/#placing-layers-with-withlayout'>layout</Docs>, and you just
          render it. It reads from top to bottom, without juggling between files.
        </ChapterHead>
        <div class='fig pages'>
          <div class='pages__code'>
            <Source path='routes/[workspace]/members.tsx' sample='page.tsx' steps={ZONES} />
          </div>
          <div class='site'>
            <MembersApp />
          </div>
        </div>
        <div class='more pair'>
          <Example title='The shortest page' sample='page-short.tsx'>
            If you find this verbose, you can keep it pretty simple. That's the beauty of strong
            defaults.
          </Example>
          <Example title='A partial' sample='partial.tsx'>
            If you wonder what that partial is, here is the magic trick: this simple code buys you a
            zone that loads on its own, while the rest of the page stays.
          </Example>
          <Example title='The same API in the browser' sample='page-island.tsx'>
            The island starts with the data of the server, then calls the service itself, with the
            same types and cache keys.
          </Example>
          <Example title='A form' sample='page-form.tsx'>
            The schema checks the values on the server, and the errors come back to the right
            fields. It works without JavaScript too.
          </Example>
        </div>
      </div>
    </section>
  );
}

function Example({ title, sample, children }: {
  title: string;
  sample: string;
  children: ComponentChildren;
}): JSX.Element {
  return (
    <div class='more__in src'>
      <h3 class='heading'>{title}</h3>
      <p class='compact'>{children}</p>
      <Code sample={sample} />
    </div>
  );
}
