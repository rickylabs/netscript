import { assertEquals } from '@std/assert';
import { getPositionArea } from '../../../src/runtime/_internal/platform-popover.ts';

Deno.test('a placement names a part of the page that CSS knows', () => {
  for (
    const [placement, area] of [
      ['bottom', 'bottom'],
      ['top-center', 'top'],
      ['bottom-start', 'bottom span-x-end'],
      ['top-end', 'top span-x-start'],
      ['right-start', 'right span-bottom'],
      ['left-end', 'left span-top'],
      ['none', 'none'],
    ]
  ) assertEquals(getPositionArea(placement), area, placement);
});
