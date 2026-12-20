import { Icon } from '@netscript/fresh-ui/primitives';
import type { VNode } from 'preact';
import { type Answer, FIRST_ANSWER } from '../../content/drawings.ts';
import { ButtonLink } from '../button.tsx';
import { CodeView } from '../code/block.tsx';

const FORM_PAGE = '/members/invite';

/**
 * Five requests of one run, each with the form of the reader's app and the answer of the API.
 * `client/choices.ts` switches between them. Without a script, they stand below one another.
 */
export function Answers({ answers }: { answers: readonly Answer[] }): VNode {
  return (
    <div class='home-answers'>
      <div role='tablist' aria-label='Request'>
        {answers.map((answer) => {
          const shown = answer.status === FIRST_ANSWER;
          return (
            <button
              key={answer.status}
              type='button'
              role='tab'
              id={`answer-tab-${answer.status}`}
              aria-controls={`answer-panel-${answer.status}`}
              aria-selected={shown}
              tabIndex={shown ? undefined : -1}
            >
              {nameOf(answer)}
            </button>
          );
        })}
      </div>
      {answers.map((answer) => (
        <div
          key={answer.status}
          role='tabpanel'
          id={`answer-panel-${answer.status}`}
          aria-labelledby={`answer-tab-${answer.status}`}
          data-selected={answer.status === FIRST_ANSWER || undefined}
        >
          <p class='home-answers__name'>{nameOf(answer)}</p>
          <FormPicture answer={answer} />
          <CodeView block={answer.response} />
        </div>
      ))}
    </div>
  );
}

function nameOf({ status, label }: Answer): string {
  return `${status} ${label}`;
}

/** What the reader's browser shows. It is a picture, so nothing in it takes the focus. */
function FormPicture({ answer: { email, form } }: { answer: Answer }): VNode {
  const opened = form.result === 'opened';
  const message = form.result === 'error' ? form.message : undefined;
  const address = opened ? form.page : FORM_PAGE;
  const label = opened
    ? `The web app opens ${form.page}.`
    : `The form at ${FORM_PAGE} with ${email}. ` +
      (message ? `Message: ${message}` : NOT_SENT);
  return (
    <div class='home-browser' role='img' aria-label={label}>
      <p>
        <Icon name='globe' size={16} />
        {address}
      </p>
      {opened
        ? <p class='home-browser__note'>The web app opens {form.page}.</p>
        : (
          <div data-invalid={message !== undefined || undefined}>
            <strong>Email</strong>
            <span class='home-browser__field'>{email}</span>
            {message && (
              <span class='home-browser__error'>
                <Icon name='error' size={16} />
                {message}
              </span>
            )}
            <ButtonLink text='Send invitation' primary />
            {!message && <p class='home-browser__note'>{NOT_SENT}</p>}
          </div>
        )}
    </div>
  );
}

const NOT_SENT = 'Without a session, the web app sends no request. A direct call gets this answer.';
