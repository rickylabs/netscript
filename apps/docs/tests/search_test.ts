import { assertEquals } from '@std/assert';
import { type Hit, rank } from '../client/rank.ts';

Deno.test('exact identifiers outrank commands and files, errors, titles and headings', () => {
  const kinds: Hit['kind'][] = ['Heading', 'Title', 'Error', 'Command', 'File', 'Symbol'];
  const index = kinds.map((kind) => ({
    kind,
    name: 'Example',
    page: 'Example',
    url: '/' + kind,
    summary: '',
    scope: 'Reference',
  }));
  assertEquals(rank(index, 'example').map((hit) => hit.kind), [
    'Symbol',
    'Command',
    'File',
    'Error',
    'Title',
    'Heading',
  ]);
  assertEquals(rank(index, 'examples'), []);
});
