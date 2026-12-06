import { assertEquals } from '@std/assert';
import { z } from 'zod';
import { NS_UI_KEY, NS_UI_WIDGET_HINTS, type NsUiFieldHints, readNsUiFieldHints } from '../mod.ts';

/** Property nodes of an object JSON Schema produced by `z.toJSONSchema`. */
function propertiesOf(schema: z.ZodType): Record<string, unknown> {
  const document = z.toJSONSchema(schema) as { properties?: Record<string, unknown> };
  return document.properties ?? {};
}

Deno.test('readNsUiFieldHints: reads x-ns-ui metadata that survives z.toJSONSchema', () => {
  const properties = propertiesOf(z.object({
    endpointUrl: z.string().url().meta({ [NS_UI_KEY]: { title: 'Endpoint URL', editable: true } }),
    apiToken: z.string().optional().meta({
      [NS_UI_KEY]: { title: 'Bearer Token', secret: true, widget: 'secret-field' },
    }),
    region: z.string().meta({
      [NS_UI_KEY]: { fixedByPlugin: true, overridable: false, group: 'Placement', order: 2 },
    }),
    notes: z.string(),
  }));
  assertEquals(readNsUiFieldHints(properties.endpointUrl), {
    title: 'Endpoint URL',
    editable: true,
  });
  assertEquals(readNsUiFieldHints(properties.apiToken), {
    title: 'Bearer Token',
    secret: true,
    widget: 'secret-field',
  });
  assertEquals(readNsUiFieldHints(properties.region), {
    fixedByPlugin: true,
    overridable: false,
    group: 'Placement',
    order: 2,
  });
  assertEquals(readNsUiFieldHints(properties.notes), undefined);
});

Deno.test('negative control: a vendor overlay key is ignored, only x-ns-ui is read', () => {
  const properties = propertiesOf(z.object({
    url: z.string().meta({ 'x-acme-ui': { title: 'Acme URL', secret: true } }),
    both: z.string().meta({ 'x-acme-ui': { title: 'Acme' }, [NS_UI_KEY]: { title: 'Canonical' } }),
  }));
  assertEquals(readNsUiFieldHints(properties.url), undefined);
  assertEquals(readNsUiFieldHints(properties.both), { title: 'Canonical' });
});

Deno.test('readNsUiFieldHints: drops unknown keys, wrongly typed values, and unknown widgets', () => {
  const hints = readNsUiFieldHints({
    type: 'string',
    [NS_UI_KEY]: {
      title: 7,
      editable: 'yes',
      widget: 'color-wheel',
      order: Number.NaN,
      description: 'Kept',
      onRender: 'alert(1)',
    },
  });
  assertEquals(hints, { description: 'Kept' });
  assertEquals(Object.isFrozen(hints), true);
});

Deno.test('readNsUiFieldHints: non-object nodes and hint values yield undefined', () => {
  for (
    const node of [undefined, null, 'x-ns-ui', 3, [], { [NS_UI_KEY]: [] }, {
      [NS_UI_KEY]: 'secret',
    }]
  ) {
    assertEquals(readNsUiFieldHints(node), undefined);
  }
});

Deno.test('readNsUiFieldHints: every listed widget hint is accepted', () => {
  for (const widget of NS_UI_WIDGET_HINTS) {
    const hints: NsUiFieldHints | undefined = readNsUiFieldHints({ [NS_UI_KEY]: { widget } });
    assertEquals(hints?.widget, widget);
  }
});

Deno.test('readNsUiFieldHints: a node whose x-ns-ui holds only unknown hints has no hints', () => {
  assertEquals(readNsUiFieldHints({ type: 'string', [NS_UI_KEY]: { colour: 'red' } }), undefined);
  assertEquals(
    readNsUiFieldHints({ type: 'string', [NS_UI_KEY]: { widget: 'slider' } }),
    undefined,
  );
  assertEquals(readNsUiFieldHints({ type: 'string', [NS_UI_KEY]: {} }), undefined);
  assertEquals(readNsUiFieldHints({ type: 'string', [NS_UI_KEY]: { secret: true } }), {
    secret: true,
  });
});

Deno.test('hints: getters are never invoked and inherited or non-plain records are not read', () => {
  let reads = 0;
  const accessorNode = {
    get [NS_UI_KEY]() {
      reads++;
      return { title: 'Token' };
    },
  };
  const accessorHint = {
    [NS_UI_KEY]: {
      get title() {
        reads++;
        return 'Token';
      },
      secret: true,
    },
  };
  assertEquals(readNsUiFieldHints(accessorNode), undefined);
  assertEquals(readNsUiFieldHints(accessorHint), { secret: true });
  assertEquals(reads, 0);

  const inheritedNode = Object.create({ [NS_UI_KEY]: { title: 'Inherited' } });
  const inheritedHint = { [NS_UI_KEY]: Object.assign(Object.create({ title: 'Inherited' }), {}) };
  assertEquals(readNsUiFieldHints(inheritedNode), undefined);
  assertEquals(readNsUiFieldHints(inheritedHint), undefined);

  class Hints {
    readonly title = 'Class';
  }
  assertEquals(readNsUiFieldHints({ [NS_UI_KEY]: new Hints() }), undefined);
  assertEquals(readNsUiFieldHints(new Map([[NS_UI_KEY, { title: 'Map' }]])), undefined);
  assertEquals(
    readNsUiFieldHints(Object.assign(Object.create(null), { [NS_UI_KEY]: { title: 'Bare' } })),
    { title: 'Bare' },
  );
});
