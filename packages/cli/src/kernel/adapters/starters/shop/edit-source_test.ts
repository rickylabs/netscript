import { assertEquals, assertThrows } from '@std/assert';
import { replaceOnce, replaceSection, replaceToEnd } from './edit-source.ts';

Deno.test('an edit changes one piece and stops when the scaffold does not have it', () => {
  assertEquals(replaceOnce('a b c', 'b', '$&'), 'a $& c');
  assertEquals(replaceSection('keep [old] end', '[', ' end', 'new'), 'keep new end');
  assertEquals(replaceToEnd('keep\nold', 'old', 'new'), 'keep\nnew');
  assertThrows(() => replaceOnce('a', 'b', 'c'), Error, 'expects this text');
  assertThrows(() => replaceOnce('a b b', 'b', 'c'), Error, 'only once');
  assertThrows(() => replaceSection('a b', 'b', 'a', 'c'), Error, 'expects a section');
  assertThrows(() => replaceToEnd('a', 'b', 'c'), Error, 'expects this text');
});
