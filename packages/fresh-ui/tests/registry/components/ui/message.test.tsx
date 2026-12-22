import { assert, assertMatch } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import {
  Message,
  renderInline,
  TypingIndicator,
} from '../../../../registry/components/ui/message.tsx';

interface VNodeLike {
  type: unknown;
  props: Record<string, unknown>;
}

function vnodeProps(value: unknown): Record<string, unknown> {
  assert(value && typeof value === 'object' && 'props' in value, 'expected a vnode');
  return (value as VNodeLike).props;
}

function classes(value: unknown): string[] {
  return typeof value === 'string' ? value.split(' ').filter(Boolean) : [];
}

Deno.test('renderInline produces multiple nodes for bold/code/citation markup', () => {
  const nodes = renderInline('Use **gateway** `replay()` per [1] and [2].');
  assert(Array.isArray(nodes) && nodes.length > 1, 'splits into multiple nodes');
  const json = JSON.stringify(nodes);
  assert(json.includes('gateway'), 'bold content');
  assert(json.includes('replay()'), 'code content');
});

Deno.test('Message renders assistant prose with author, model, body and follow-ups', () => {
  const v = Message({
    message: {
      role: 'assistant',
      author: { name: 'VIF Agent', agent: true },
      time: '12:04',
      model: 'opus-5',
      body: 'Mapped **PROSCO** to the gateway [1].',
      followups: ['Show lineage', 'Replay job'],
    },
  });
  const cls = classes(vnodeProps(v).class);
  assert(cls.includes('ns-message'), 'base class');
  assert(vnodeProps(v)['data-role'] === 'assistant', 'role attribute');
  const json = JSON.stringify(v);
  assert(json.includes('VIF Agent'), 'author');
  assert(json.includes('opus-5'), 'model');
  assert(json.includes('ns-message__body'), 'body');
  assert(json.includes('Show lineage'), 'follow-up chip');
  assert(!json.includes('ns-message__actions'), 'no actions without a slot');
});

Deno.test('Message places content of the caller in the body and its actions below', () => {
  const html = render(
    <Message
      message={{ role: 'assistant', author: { name: 'Assistant' }, body: 'Done.' }}
      actions={<button type='submit'>Try again</button>}
    >
      <p>Rendered Markdown</p>
    </Message>,
  );
  assertMatch(html, /Done\.<\/p><p>Rendered Markdown<\/p><\/div><\/div>/);
  assertMatch(html, /data-part="actions"[^>]*><button type="submit">Try again/);
});

Deno.test('Message exposes user + system role attributes', () => {
  const user = Message({ message: { role: 'user', author: { name: 'Eric' }, body: 'hi' } });
  assert(vnodeProps(user)['data-role'] === 'user', 'user role');
  const system = Message({ message: { role: 'system', author: { name: 'sys' }, body: 'joined' } });
  assert(vnodeProps(system)['data-role'] === 'system', 'system role');
});

Deno.test('TypingIndicator renders the typing seam with a status role', () => {
  const json = JSON.stringify(TypingIndicator());
  assert(json.includes('ns-typing'), 'typing class');
  assert(json.includes('status'), 'status role');
});

Deno.test('Message keeps chart values readable with and without an app renderer', () => {
  const message = {
    role: 'assistant' as const,
    author: { name: 'Assistant' },
    blocks: [{
      type: 'chart' as const,
      title: 'Share',
      sub: 'By city',
      unit: '%',
      variant: 'column' as const,
      data: [{ label: 'Basel', value: 42 }],
    }],
  };
  const list = render(<Message message={message} />);
  assertMatch(list, /Share.*By city.*<dl>.*<dt>Basel<\/dt><dd>42%<\/dd>/);
  const custom = render(
    <Message
      message={message}
      chart={({ variant, data }) => <strong>{variant} {data[0].label}</strong>}
    />,
  );
  assertMatch(custom, /<strong>column Basel<\/strong>/);
  assert(!custom.includes('<dl>'));
});
