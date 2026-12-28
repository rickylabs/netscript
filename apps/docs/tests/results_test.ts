import { assertEquals } from '@std/assert';
import type { Hit } from '../client/rank.ts';
import { groupResults, placeOf, sectionsOf } from '../client/results.ts';

const hit = (values: Partial<Hit>): Hit => ({
  kind: 'Title',
  name: 'Name',
  page: 'Page',
  url: '/page/',
  summary: '',
  scope: 'Build',
  ...values,
});

Deno.test('the best results stand first when they belong to several groups', () => {
  const symbol = hit({ kind: 'Symbol', name: 'definePage', url: '/next/reference/fresh/#a' });
  const guide = hit({ name: 'Pages', url: '/next/web-layer/builders/' });
  const command = hit({ kind: 'Command', name: 'netscript init', url: '/next/reference/cli/' });
  const more = hit({ name: 'Partials', url: '/next/web-layer/partials/' });
  const recipe = hit({ name: 'Add a page', url: '/next/web-layer/how-to/add-a-page/' });
  assertEquals(groupResults([symbol, guide, command, more, recipe], '/next/'), [
    { label: 'Best matches', hits: [symbol, guide, command] },
    { label: 'Explanation', hits: [more] },
    { label: 'How-to guides', hits: [recipe] },
  ]);
  assertEquals(groupResults([guide, more], '/next/'), [
    { label: 'Explanation', hits: [guide, more] },
  ]);
  assertEquals(groupResults([], '/next/'), []);
});

Deno.test('a result names the place where it was found', () => {
  assertEquals(placeOf(hit({ kind: 'Command' })), 'cli');
  assertEquals(
    placeOf(hit({ kind: 'Symbol', url: '/docs/reference/sdk/client/#a', scope: 'Reference' })),
    'sdk',
  );
  assertEquals(placeOf(hit({ kind: 'Heading' })), 'Build / Page');
  assertEquals(placeOf(hit({ place: 'Web layer' })), 'Build / Web layer');
  assertEquals(placeOf(hit({})), 'Build');
});

Deno.test('the sections with the words of the search come first', () => {
  const page = hit({ url: '/page/' });
  const section = (name: string, url = '/page/#' + name) => hit({ kind: 'Heading', name, url });
  const index = [page, section('Install'), section('Retry'), section('Other', '/other/#a')];
  const names = (most: number) => sectionsOf(index, page, 'retry', most).map(({ name }) => name);
  assertEquals(names(4), ['Retry', 'Install']);
  assertEquals(names(1), ['Retry']);
});
