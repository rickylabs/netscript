import { assert, assertEquals } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { ActionMenu } from '../../../src/runtime/action-menu/ActionMenu.tsx';
import { renderedElements } from '../../contracts/contract-render.ts';

Deno.test('ActionMenu preserves the floating stylesheet scope for every rendered part', async () => {
  const html = render(
    <ActionMenu.Root defaultOpen>
      <ActionMenu.Trigger>Actions</ActionMenu.Trigger>
      <ActionMenu.Content>
        <ActionMenu.Item>Edit</ActionMenu.Item>
        <ActionMenu.Separator />
      </ActionMenu.Content>
    </ActionMenu.Root>,
  );
  const parts = renderedElements(html).filter((element) => element['data-part']);
  assertEquals(parts.map((element) => element['data-part']), [
    'trigger',
    'content',
    'item',
    'separator',
  ]);
  for (const element of parts) assertEquals(element['data-scope'], 'popover');
  const css = await Deno.readTextFile(
    new URL('../../../registry/components/ui/floating.css', import.meta.url),
  );
  const content = parts.find((element) => element['data-part'] === 'content')!;
  assertEquals(content['data-state'], 'open');
  assertEquals(content['popover'], 'auto');
  assert(css.includes(`[data-scope='${content['data-scope']}'][data-part='content']`));
});

Deno.test('a menu in the flow of the page has no layer of its own', () => {
  const content = (inFlow: boolean) =>
    renderedElements(render(
      <ActionMenu.Root defaultOpen>
        <ActionMenu.Trigger>Actions</ActionMenu.Trigger>
        <ActionMenu.Content inFlow={inFlow}>
          <ActionMenu.Item>Edit</ActionMenu.Item>
        </ActionMenu.Content>
      </ActionMenu.Root>,
    )).find((element) => element['data-part'] === 'content')!;
  const { popover, ...layer } = content(false);
  assertEquals(popover, 'auto');
  assertEquals(content(true), layer);
  assertEquals([layer.role, layer['data-state']], ['menu', 'open']);
});
