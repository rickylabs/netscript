/** The last words of the page. */
import type { JSX } from 'preact';
import { FIRST_GUIDE, pageUrl } from '../links.ts';

/** The full stop is the signal of the first screen: it comes in from outside and stays. */
export function Closing(): JSX.Element {
  return (
    <section class='close' id='close' aria-label='In one sentence'>
      <div class='wrap'>
        <p class='close__say'>
          NetScript is <br class='cs' />the modern <br />framework <br class='cs' />to build{' '}
          <br />the software <br class='cs' />of tomorrow<span class='sr'>.</span>
          <i class='close__dot' aria-hidden='true'></i>
        </p>
        <a class='btn btn--ink btn--deep' href={pageUrl(FIRST_GUIDE)}>Get started</a>
      </div>
    </section>
  );
}
