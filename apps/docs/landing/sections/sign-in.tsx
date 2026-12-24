/** Sign-in with three backends, and one principal for all of them. */
import type { JSX } from 'preact';
import { CALLERS, PRINCIPAL, PROVIDERS, SIGN_IN_KINDS } from '../data/sign-in.ts';
import { pageUrl } from '../links.ts';
import { ChapterHead, ChoiceTexts, Code, Docs, tabId, Tabs, Words } from '../parts.tsx';

export function SignIn(): JSX.Element {
  const [first] = SIGN_IN_KINDS;
  const panel = 'sign-in-kind';
  return (
    <section class='sec wrap' id='sign-in'>
      <ChapterHead title='Authentication'>
        Pick the sign-in your company already uses. Your services, pages, live data and agents all
        get the same{' '}
        <Docs to='/identity-access/auth/#how-auth-integrates-with-services'>principal</Docs>.
      </ChapterHead>
      <div class='fig access'>
        <Tabs label='Backend' panel={panel} choices={SIGN_IN_KINDS} />
        <ChoiceTexts choices={SIGN_IN_KINDS} />
        <div
          class='access__panel'
          id={panel}
          role='tabpanel'
          aria-labelledby={tabId(panel, 'oauth')}
        >
          <div class='access__code src'>
            <p class='file'>
              <code>services/members/authenticator.ts</code>
            </p>
            {SIGN_IN_KINDS.map(({ value, sample }) => (
              <div key={value} data-kind={value} hidden={value !== first.value}>
                <Code sample={sample} />
              </div>
            ))}
            <p class='access__note compact'>{first.note}</p>
          </div>
          <div class='access__parts'>
            <div class='providers' data-kind='oauth' role='group' aria-label='Provider'>
              {PROVIDERS.map(({ name }, index) => (
                <button key={name} type='button' aria-pressed={index === 0}>{name}</button>
              ))}
            </div>
            {SIGN_IN_KINDS.map(({ value, parts }) =>
              parts && (
                <ul key={value} class='access__list' data-kind={value} hidden>
                  {parts.map(([name, text]) => (
                    <li key={name}>
                      <b>{name}</b>
                      <span>{text}</span>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        </div>
        <Principal />
        <p class='caption'>
          <a class='link' href={pageUrl('/identity-access/directory/')}>
            Roles can come from Active Directory too.
          </a>
        </p>
      </div>
    </section>
  );
}

function Principal(): JSX.Element {
  const [{ values }] = CALLERS;
  return (
    <div class='principal'>
      <h3 class='heading'>Every backend gives you the same principal</h3>
      <Words
        small
        label='Who calls'
        choices={CALLERS.map(({ label }, index) => ({ value: `${index}`, label }))}
      />
      <dl class='cells' aria-live='polite'>
        {PRINCIPAL.map(([field, text], index) => (
          <div key={field}>
            <dt>{field}</dt>
            <dd class='principal__value'>{values[index]}</dd>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
