import { assertEquals } from '@std/assert';
import { usedRules } from '../tasks/registry-rules.ts';

Deno.test('the sheets keep only the registry rules that a page of the documentation shows', () => {
  assertEquals(
    usedRules(
      ".a,.ns-card__footer{top:0}.ns-dashboard__thread{top:1px}@media (width>1px){.b:is(.c,.d){top:2px}.ns-dashboard[data-layout='chat']{top:3px}}",
    ),
    '.a{top:0}@media (width>1px){.b:is(.c,.d){top:2px}}',
  );
  assertEquals(
    usedRules(
      ':where(.e){top:0;& .ns-sheet__header{top:1px}& .f{top:2px}}@media print{.ns-sheet__footer{top:0}}',
    ),
    ':where(.e){top:0;& .f{top:2px}}',
  );
  assertEquals(
    usedRules(
      ":root{--a:#fff}@supports (color:oklch(50% 0.1 120)){:root{--a:oklch(1 0 0)}}@font-face{src:url('a')}",
    ),
    ":root{--a:#fff}@font-face{src:url('a')}",
  );
});
