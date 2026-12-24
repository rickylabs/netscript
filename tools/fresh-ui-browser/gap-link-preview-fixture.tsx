import { useState } from 'preact/hooks';
import LinkPreview from '../../packages/fresh-ui/registry/islands/LinkPreview.tsx';
import type { ReadSection } from '../../packages/fresh-ui/registry/lib/link-preview/read.ts';

const parameters = new URLSearchParams(location.search);
const key = parameters.get('key') ?? '';
const cache = parameters.get('cache');
const to = (page: string, hash = '') =>
  `/linked/${page}?key=${key}${cache ? `&cache=${encodeURIComponent(cache)}` : ''}${hash}`;

/** Shows the name of the link in place of the first sentences. */
const readTitle: ReadSection = (page, link) => ({
  title: `${link.textContent} in ${page.title}`,
});

/** Links in a text, and all the kinds of links that never load ahead. */
export function LinkPreviews() {
  const [hasLate, setLate] = useState(false);
  const read = parameters.has('own') ? readTitle : undefined;
  return (
    <>
      <main data-link-preview style={{ maxWidth: '40rem', margin: '0 auto' }}>
        <h1>Handbook</h1>
        <p id='first'>
          Every purchase starts as an <a id='order' href={to('orders')}>order</a>. It moves through
          {' '}
          <a id='states' href={to('orders', '#states')}>a few states</a>, and a{' '}
          <a
            id='refund'
            href={to('refunds', '#limits')}
            aria-describedby='note'
          >
            refund
          </a>{' '}
          gives the money back. <span id='note'>This takes a day.</span>
        </p>
        <p id='kinds'>
          There are <a id='checks' href={to('orders', '#checks')}>checks</a>,{' '}
          <a id='create' href={to('orders', '#create')}>new orders</a>,{' '}
          <a id='late' href={to('orders', '#late')}>late parcels</a>,{' '}
          <a id='cards' href={to('orders', '#cards')}>cards</a>,{' '}
          <a id='escaped' href={to('orders', '#escaped')}>letters</a>,{' '}
          <a id='empty' href={to('orders', '#empty')}>order</a>,{' '}
          <a id='nothing' href={to('nothing')}>nothing</a>,{' '}
          <a id='account' href={to('account')}>an account</a> and{' '}
          <a id='missing' href={to('gone')}>a page that is gone</a>.
        </p>
        <p id='never'>
          Nothing loads ahead for <a href={to('sign-out')}>one</a>,{' '}
          <a href={to('orders') + '&action=delete'}>two</a>,{' '}
          <a href={to('orders')} data-link-preview={false}>three</a>,{' '}
          <a href={to('orders')} target='_blank' rel='noreferrer'>four</a>,{' '}
          <a href={to('orders')} download>five</a>, <a href='/linked/orders.pdf'>six</a>,{' '}
          <a href='http://localhost:1/linked/orders'>seven</a>,{' '}
          <a href={to('orders')} rel='nofollow'>eight</a>, <a href='#first'>nine</a> and{' '}
          <a href='mailto:team@example.com'>ten</a>.
        </p>
        <p>
          <a class='never' href={to('orders')}>A link that stands alone</a>
        </p>
        <nav aria-label='Menu'>
          <ul>
            <li>
              Go to <a class='never' href={to('orders')}>Orders</a>
            </li>
          </ul>
        </nav>
        <p id='changes'>
          <a id='leaves' href={to('refunds')}>This link</a> can go away.{' '}
          {hasLate && <a id='arrives' href={to('refunds')}>Another one</a>} comes later.
        </p>
        <button type='button' onClick={() => setLate(true)}>Add a link</button>
        <button
          type='button'
          onClick={() => fetch(`/linked/save?key=${key}`, { method: 'POST' })}
        >
          Save
        </button>
        <div style={{ height: '120vh' }} />
        <p id='last'>
          At the end there is <a id='far' href={to('refunds')}>one more link</a> in a sentence.
        </p>
      </main>
      <p>
        Outside of the marked part is <a class='never' href={to('orders')}>one more</a>.
      </p>
      {(hasLate || !parameters.has('wait')) && <LinkPreview read={read} />}
      {parameters.has('twice') && <LinkPreview read={read} />}
    </>
  );
}
