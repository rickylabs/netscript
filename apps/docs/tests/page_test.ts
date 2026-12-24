import { assertEquals } from '@std/assert';
import { beforeSections, isWide, sectionsOf } from '../components/page.ts';
import type { ManifestPage } from '../../../tools/docs-site/manifest/contract.ts';

const page = (values: Partial<ManifestPage>) =>
  ({ logicalUrl: '/quickstart/', articleHtml: '', headings: [], ...values }) as ManifestPage;

Deno.test('only pages with columns of their own are wide', () => {
  assertEquals(isWide(undefined), true);
  assertEquals(isWide(page({ logicalUrl: '/create/' })), true);
  assertEquals(isWide(page({ logicalUrl: '/comparisons/benchmarks/' })), true);
  assertEquals(isWide(page({ logicalUrl: '/comparisons/enterprise-recovery/' })), false);
  assertEquals(isWide(page({})), false);
});

Deno.test('a list links to the headings below the title that have an address', () => {
  const headings = [
    { level: 1, id: 'title', text: 'Title' },
    { level: 2, id: 'first', text: 'First' },
    { level: 3, id: '', text: 'Without an address' },
  ];
  assertEquals(sectionsOf(page({ headings })), [headings[1]]);
  assertEquals(sectionsOf(undefined), []);
});

Deno.test('the row stands before the first section and outside of the block that holds it', () => {
  const add = (html: string) => beforeSections(html, '[row]');
  assertEquals(add('<p>Text</p><h2 id="a">A</h2>'), '<p>Text</p>[row]<h2 id="a">A</h2>');
  assertEquals(
    add('<p>Text<br></p><section class="a>b"><div><h2>A</h2></div></section>'),
    '<p>Text<br></p>[row]<section class="a>b"><div><h2>A</h2></div></section>',
  );
  assertEquals(
    add('<div class="ns-design"><h1>T</h1><section><h2>A</h2></section></div>'),
    '<div class="ns-design"><h1>T</h1>[row]<section><h2>A</h2></section></div>',
  );
  assertEquals(add('<p>No section</p>'), '<p>No section</p>');
});
