import { assertEquals, assertThrows } from '@std/assert';
import { assertInMount, resolveDocsUrl } from './url-resolver.ts';

const base = 'https://rickylabs.github.io/netscript/next/preview/';
const prefix = new URL(base).pathname;

Deno.test('mount logical paths once, after resolving relative pages', () => {
  const options = { currentLogicalPage: '/web-layer/builders/' };
  for (
    const [input, output] of [
      ['/', ''],
      ['/quickstart', 'quickstart/'],
      ['../sdk/', 'web-layer/sdk/'],
      ['?lang=ts#code', 'web-layer/builders/?lang=ts#code'],
      ['#only', 'web-layer/builders/#only'],
      [
        '/web-layer/partials/#definepartial-the-route-in-one-definition',
        'web-layer/partials/#definepartial-the-route-in-one-definition',
      ],
      ['/assets/file.css?x=1%2F2&y=2#css', 'assets/file.css?x=1%2F2&y=2#css'],
      [prefix + 'create/', 'create/'],
      [base + 'create/', 'create/'],
    ]
  ) {
    const resolved = resolveDocsUrl(base, input, options);
    assertEquals(resolved, prefix + output);
    assertEquals(resolveDocsUrl(base, resolved), resolved);
  }
  assertEquals(resolveDocsUrl('http://127.0.0.1:4173' + prefix, '/create/'), prefix + 'create/');
  assertEquals(resolveDocsUrl('https://example.org/', '/docs'), '/docs/');
  for (
    const external of [
      'https://example.org/a',
      '//cdn.example.org/file.js',
      'mailto:docs@example.org',
    ]
  ) {
    assertEquals(resolveDocsUrl(base, external), external);
    assertInMount(external, base);
  }
});

Deno.test('actual URLs cannot leave preview, even through relative or encoded dot segments', () => {
  for (
    const bad of [
      '/netscript/next/web-layer/builders/',
      'https://rickylabs.github.io/netscript/next/design-system/token-contract/',
      '//rickylabs.github.io/netscript/next/',
      '../create/',
      prefix + '%2e%2e/other/',
      prefix + '../../../other/',
      prefix.slice(0, -1) + '-copy/',
    ]
  ) {
    assertThrows(() => assertInMount(bad, base), Error, 'escapes');
    assertThrows(() => resolveDocsUrl(base, bad), Error, 'escapes');
  }
  assertThrows(() => assertInMount('/quickstart/', base));
  const channel = '/netscript/next/';
  const options = { allowedExternalChannels: [channel] };
  assertInMount(channel, base, options);
  assertEquals(resolveDocsUrl(base, channel, options), channel);
  assertThrows(() => assertInMount(channel + 'create/', base, options));
});
