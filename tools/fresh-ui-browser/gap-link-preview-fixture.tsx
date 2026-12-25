import { useEffect, useState } from 'preact/hooks';
import LinkPreview from '../../packages/fresh-ui/registry/islands/LinkPreview.tsx';
import type { MakeLook } from '../../packages/fresh-ui/registry/lib/link-preview/preview.ts';
import {
  type ReadSection,
  readSection,
} from '../../packages/fresh-ui/registry/lib/link-preview/read.ts';

const parameters = new URLSearchParams(location.search);
const key = parameters.get('key') ?? '';
/** What the server does with the pages of this test. */
const answer = ['cache', 'age', 'wait'].flatMap((name) => {
  const value = parameters.get(name);
  return value === null ? [] : `&${name}=${encodeURIComponent(value)}`;
}).join('');
const to = (page: string, hash = '') => `/linked/${page}?key=${key}${answer}${hash}`;
/** What Fresh reads from a link. */
const inRouter = { 'f-client-nav': '', 'f-partial': '/partials/orders', 'f-no-scroll': '' };
const outOfRouter = { 'f-client-nav': 'false' };
/** Two elements on one page, and which of them goes away with the button. */
const twice = parameters.get('twice');

/** Shows the name of the link in place of the first sentences. */
const readTitle: ReadSection = (page, link) => ({
  title: `${link.textContent} in ${page.title}`,
});

/** A look that writes its calls down. Its motion at the end does not work. */
const calls: string[] = [];
const writeCalls: MakeLook = ({ root }) => {
  root.style.inset = 'auto 0 0 auto';
  return {
    side: 1,
    wait: ({ link, goesOn }) => void calls.push(`wait ${link.id}${goesOn ? ' next' : ''}`),
    open: ({ content }) => void calls.push(`open ${content.at(-1)!.firstChild!.textContent}`),
    hide: () => {
      calls.push('hide');
      return Promise.reject(new Error('No motion'));
    },
    close: () => void calls.push('close'),
  };
};

/** One test gives many pages to the reader, and one reads the calls. */
Object.assign(globalThis, { readSection, calls });

/** Links in a text, and all the kinds of links that never load ahead. */
export function LinkPreviews() {
  const [hasLate, setLate] = useState(false);
  // A reader in place is another function in each render.
  const read: ReadSection | undefined = parameters.has('own')
    ? (page, link) => readTitle(page, link)
    : undefined;
  useEffect(() => {
    if (!parameters.has('look')) return;
    const started = import('../../packages/fresh-ui/registry/lib/link-preview/preview.ts')
      .then(({ startPreviews }) => startPreviews(writeCalls));
    return () => void started.then((previews) => previews.stop());
  }, []);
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
          There are <a id='checks' href={to('orders.html', '#checks')}>checks</a>,{' '}
          <a id='create' href={to('orders', '#create')}>new orders</a>,{' '}
          <a id='late' href={to('orders', '#late')}>late parcels</a>,{' '}
          <a id='cards' href={to('orders', '#cards')}>cards</a>,{' '}
          <a id='escaped' href={to('orders', '#escaped')} {...outOfRouter}>letters</a>,{' '}
          <a id='japanese' href={to('orders', '#japanese')}>Japanese</a>,{' '}
          <a id='address' href={to('orders', '#address')}>an address</a>,{' '}
          <a id='empty' href={to('orders', '#empty')}>order</a>,{' '}
          <a id='nothing' href={to('nothing')}>nothing</a>, <a id='data' href={to('data')}>data</a>,
          {' '}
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
          <a href={to('orders')} rel='nofollow'>eight</a>, <a href='#first'>nine</a>,{' '}
          <a href='mailto:team@example.com'>ten</a>, <a href={to('logout.html')}>eleven</a>,{' '}
          <a href={to('delete-account')}>twelve</a>,{' '}
          <a href={`http://team@${location.host}${to('orders')}`}>thirteen</a> and{' '}
          <span {...inRouter}>
            <a href={to('orders')} {...outOfRouter}>fourteen</a>
          </span>.
        </p>
        <dialog open style={{ position: 'static' }}>
          <p>
            A dialog has <a class='never' href={to('orders')}>its own</a> links.
          </p>
        </dialog>
        <p popover='manual' style={{ position: 'static', display: 'block' }}>
          A menu has <a class='never' href={to('orders')}>its own</a> links too.
        </p>
        <p {...inRouter}>
          The router opens <a id='routed' href={to('orders')} rel='next'>the orders</a>.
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
          {hasLate && <a id='arrives' href={to('refunds')}>Another one</a>} comes later. There is
          {' '}
          <a id='moved' href={to('moved')}>a page with a new address</a> and{' '}
          <a id='styled' href={to('styled')}>one with a style</a>.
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
      {!parameters.has('look') && (hasLate ? twice !== 'first' : !parameters.has('late')) &&
        <LinkPreview read={read} />}
      {twice && !(hasLate && twice === 'last') && <LinkPreview read={readTitle} />}
    </>
  );
}
