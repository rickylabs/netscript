import { assertEquals, assertMatch, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type AgentToRendererMessage,
  createA2uiSurfaceStore,
  resolveJsonPointer,
} from '../src/a2ui/mod.ts';
import {
  A2uiExpressError,
  compileExpress,
  decompileToExpress,
  ExpressForbiddenDatabindingError,
  ExpressIdCollisionError,
  ExpressValidationError,
  isA2uiExpressError,
  openA2uiStream,
} from '../src/a2ui/express/mod.ts';

Deno.test('Express preserves relative vs absolute $path bindings across Template round-trips and resolves item fields accurately', () => {
  const src = `
    surface("tpl-rt")
    $/name = "ROOT"
    $/items = [{ name: "ITEM", sub: [{ title: "NESTED" }] }]
    root = List(Template(row, $/items))
    row = Column([Text($name), Text($/name), List(Template(subRow, $sub))])
    subRow = Column([Text($title), Text($)])
  `;

  const compiled = compileExpress(src);
  assertEquals(compiled.length, 1);
  const decompiled = decompileToExpress(compiled);
  assertMatch(decompiled, /text=\$name/);
  assertMatch(decompiled, /text=\$\/name/);
  assertMatch(decompiled, /Template\(row, \$\/items\)/);
  assertMatch(decompiled, /Template\(subRow, \$sub\)/);
  assertMatch(decompiled, /text=\$\)/);

  const recompiled = compileExpress(decompiled);
  assertEquals(recompiled.length, 1);

  const store = createA2uiSurfaceStore();
  assertEquals(store.processMessage(recompiled[0]!).ok, true);
  const surface = store.getSurface('tpl-rt')!;
  const rowText = surface.components.get('row_children_0')!;
  const rootText = surface.components.get('row_children_1')!;
  const nestedList = surface.components.get('row_children_2')!;
  const subTitle = surface.components.get('subRow_children_0')!;
  const subSelf = surface.components.get('subRow_children_1')!;

  assertEquals(rowText.text, { '@path': 'name' });
  assertEquals(rootText.text, { '@path': '/name' });
  assertEquals(nestedList.children, { componentId: 'subRow', path: 'sub' });
  assertEquals(subTitle.text, { '@path': 'title' });
  assertEquals(subSelf.text, { '@path': '' });

  // End-to-end resolution against S1 resolveJsonPointer proves item renders "ITEM", not "ROOT"
  const itemScope = [{ basePath: '/items/0', index: 0 }];
  assertEquals(
    resolveJsonPointer(
      surface.dataModel,
      (rowText.text as { '@path': string })['@path'],
      itemScope,
    ),
    'ITEM',
  );
  assertEquals(
    resolveJsonPointer(
      surface.dataModel,
      (rootText.text as { '@path': string })['@path'],
      itemScope,
    ),
    'ROOT',
  );
  assertEquals(
    resolveJsonPointer(surface.dataModel, (subTitle.text as { '@path': string })['@path'], [
      { basePath: '/items/0', index: 0 },
      { basePath: '/items/0/sub/0', index: 0 },
    ]),
    'NESTED',
  );

  // Relative prototype-pollution segments remain strictly rejected
  for (
    const bad of [
      'root = Text($__proto__/x)',
      'root = Text($prototype/x)',
      'root = List(Template(row, $constructor/items))\nrow = Text($name)',
    ]
  ) {
    const err = assertThrows(() => compileExpress(bad), ExpressValidationError);
    assertEquals(err.code, 'A2UI_EXPRESS_FORBIDDEN_KEY');
  }
});

Deno.test('Express preserves exact data-write ordering across null deletes and rejects unrepresentable decompile batches', () => {
  // NB-3: $/a = 1; $/a = null; $/a = 2 ends with a === 2 (not deleted!)
  const msgs = compileExpress(`
    surface("ord-1")
    root = Text($/a)
    $/a = 1
    $/a = null
    $/a = 2
    $/b = 10
    $/b = null
  `);
  assertEquals(msgs.length, 1);
  if ('createSurface' in msgs[0]!) {
    assertEquals(msgs[0]!.createSurface.dataModel, { a: 2 });
  }

  // Round-trip via store produces identical dataModel
  const store = createA2uiSurfaceStore();
  assertEquals(store.processMessage(msgs[0]!).ok, true);
  assertEquals(store.getSurface('ord-1')?.dataModel, { a: 2 });

  // NB-4a: Multi-surface batch is rejected instead of emitting two surface() directives
  const multiSurface: readonly AgentToRendererMessage[] = [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'One' }],
      },
    },
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's2',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'Two' }],
      },
    },
  ];
  const multiErr = assertThrows(
    () => decompileToExpress(multiSurface),
    ExpressValidationError,
  );
  assertEquals(multiErr.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');

  // NB-4b: Duplicate component ID across createSurface + updateComponents is rejected
  const dupRoot: readonly AgentToRendererMessage[] = [
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'v1' }],
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId: 's1',
        components: [{ id: 'root', component: 'Text', text: 'v2' }],
      },
    },
  ];
  const dupErr = assertThrows(() => decompileToExpress(dupRoot), ExpressValidationError);
  assertEquals(dupErr.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');

  // NB-4c: Operation on surface after deleteSurface in same batch is rejected
  const postDelete: readonly AgentToRendererMessage[] = [
    { version: '1.0', deleteSurface: { surfaceId: 's1' } },
    {
      version: '1.0',
      createSurface: {
        surfaceId: 's1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'recreated' }],
      },
    },
  ];
  const delErr = assertThrows(() => decompileToExpress(postDelete), ExpressValidationError);
  assertEquals(delErr.code, 'A2UI_EXPRESS_DECOMPILE_UNREPRESENTABLE');

  // Rootless createSurface with default catalogId round-trips back to createSurface
  const rootlessCreate: readonly AgentToRendererMessage[] = [{
    version: '1.0',
    createSurface: {
      surfaceId: 'empty-1',
      catalogId: A2UI_BASIC_CATALOG_ID,
    },
  }];
  const rootlessRecompiled = compileExpress(decompileToExpress(rootlessCreate));
  assertEquals('createSurface' in rootlessRecompiled[0]!, true);
});

Deno.test('ExpressIdCollisionError and ExpressForbiddenDatabindingError expose validation category directly on A2uiExpressError', () => {
  const idErr = assertThrows(
    () => compileExpress('root = Card(Text("a"))\nroot_child = Text("b")'),
    ExpressIdCollisionError,
  );
  assertEquals(idErr instanceof A2uiExpressError, true);
  assertEquals(isA2uiExpressError(idErr, 'validation'), true);
  assertEquals(idErr.category, 'validation');

  const bindErr = assertThrows(
    () => compileExpress('root = Text("hi", variant=$/v)'),
    ExpressForbiddenDatabindingError,
  );
  assertEquals(bindErr instanceof A2uiExpressError, true);
  assertEquals(isA2uiExpressError(bindErr, 'validation'), true);
  assertEquals(bindErr.category, 'validation');

  // Stream error classification preserves category: 'validation' for both error types
  const stream = openA2uiStream({ afterRejectedBlock: 'continue' });
  const parts = stream.feed('<a2ui>root = Text("hi", variant=$/v)</a2ui>');
  assertEquals(parts[0]?.type, 'error');
  if (parts[0]?.type === 'error') {
    assertEquals(parts[0].error.category, 'validation');
    assertEquals(parts[0].error.code, 'A2UI_EXPRESS_FORBIDDEN_DATABINDING');
  }
});
