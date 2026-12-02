import { assertEquals, assertMatch, assertThrows } from '@std/assert';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
} from '../src/a2ui/mod.ts';
import {
  compileExpress,
  decompileToExpress,
  ExpressCatalogError,
  ExpressForbiddenDatabindingError,
  ExpressIdCollisionError,
  ExpressValidationError,
  generateA2uiPromptSnippet,
  isA2uiExpressError,
  ParseError,
  parseExpressProgram,
} from '../src/a2ui/express/mod.ts';

Deno.test('Express.g4 lexer and parser accept all double-quoted strings, paths, checks, @system calls, and comments', () => {
  const src = `
    # hash comment
    // slash comment
    /* block
       comment */
    surface("form1");
    a = "hello\\nworld\\u0021"
    b = """multi
line "quote" text"""
    c = r"C:\\raw\\path\\n"
    d = r"""raw\\triple\\n"""
    nums = [+3, -4.2e-1, 1., .5, true, false, null,]
    mapVal = { plain: $/user/name, "quoted-key": $title, idx: @index(), }
    chk = ?length(min=3, message="Min 3")
  `;
  const ast = parseExpressProgram(src);
  assertEquals(ast.statements.length, 8);
  const aStmt = ast.statements[1]!;
  assertEquals(aStmt.kind, 'assignment');
  if (aStmt.kind === 'assignment' && aStmt.value.kind === 'literal') {
    assertEquals(aStmt.value.value, 'hello\nworld!');
  }
  const cStmt = ast.statements[3]!;
  if (cStmt.kind === 'assignment' && cStmt.value.kind === 'literal') {
    assertEquals(cStmt.value.value, 'C:\\raw\\path\\n');
  }
  const dStmt = ast.statements[4]!;
  if (dStmt.kind === 'assignment' && dStmt.value.kind === 'literal') {
    assertEquals(dStmt.value.value, 'raw\\triple\\n');
  }
  const numsStmt = ast.statements[5]!;
  if (numsStmt.kind === 'assignment' && numsStmt.value.kind === 'array') {
    assertEquals(
      numsStmt.value.elements.map((e) => (e.kind === 'literal' ? e.value : null)),
      [3, -0.42, 1, 0.5, true, false, null],
    );
  }
});

Deno.test('Express.g4 lexer and parser strictly reject single-quoted strings and malformed syntax', () => {
  const sqErr = assertThrows(() => parseExpressProgram(`root = Text('single')`), ParseError);
  assertEquals(sqErr.code, 'A2UI_EXPRESS_SINGLE_QUOTE');
  assertEquals(isA2uiExpressError(sqErr, 'parse'), true);

  assertThrows(() => parseExpressProgram('a = [,]'), ParseError);
  assertThrows(() => parseExpressProgram('a = {,}'), ParseError);
  assertThrows(() => parseExpressProgram('a = [1,,2]'), ParseError);
  assertThrows(() => parseExpressProgram('_ = Text("bad")'), ParseError);
  assertThrows(() => parseExpressProgram('a = "unterminated\n"'), ParseError);
  assertThrows(() => parseExpressProgram('a = /* unterminated'), ParseError);
  assertThrows(() => parseExpressProgram('a = @index'), ParseError);
  assertThrows(() => parseExpressProgram('a = ?'), ParseError);
  assertThrows(() => parseExpressProgram('a = { true: 1 }'), ParseError);

  // Depth guard
  const deep = `${'['.repeat(70)}1${']'.repeat(70)}`;
  const depthErr = assertThrows(() => parseExpressProgram(`a = ${deep}`), ParseError);
  assertEquals(depthErr.code, 'A2UI_EXPRESS_DEPTH_EXCEEDED');
});

Deno.test('compileExpress lowers Basic Catalog UI, inline nesting, checks, Event, Template, @index(), and data model', () => {
  const src = `
    surface("order-1")
    saveAction = Event("save_order", { id: $/order/id })
    plainAction = Event("cancel")
    rowItem = Text(formatString("Item #\${@index()}"))
    root = Column([
      Text($/title, variant="body"),
      TextField("Email", $/form/email, _, "shortText", [?required, ?email(message="Invalid email")]),
      Tabs([
        { title: $/tabs/0/title, child: Text("Tab A") },
      ]),
      List(Template(rowItem, $/items)),
      Row([
        Button(Text("Save"), saveAction, variant="primary"),
        Button(Text("Cancel"), plainAction),
      ]),
    ])
    $/title = "Order Summary"
    $/order/id = "ord-42"
    $/form/email = ""
    $/tabs/0/title = "Overview"
    $/items = ["A", "B"]
  `;
  const messages = compileExpress(src);
  assertEquals(messages.length, 1);
  const create = messages[0]!;
  assertEquals('createSurface' in create, true);
  if ('createSurface' in create) {
    assertEquals(create.createSurface.surfaceId, 'order-1');
    assertEquals(create.createSurface.catalogId, A2UI_BASIC_CATALOG_ID);
    const comps = create.createSurface.components ?? [];
    const byId = new Map(comps.map((c) => [c.id, c]));
    assertEquals(byId.get('root')?.component, 'Column');
    assertEquals(byId.get('root_children_0')?.component, 'Text');
    assertEquals(byId.get('root_children_1')?.component, 'TextField');
    const checks = byId.get('root_children_1')?.checks as Array<Record<string, unknown>>;
    assertEquals(checks.length, 2);
    assertEquals(
      ((checks[0]!.condition as Record<string, unknown>).args as Record<string, unknown>).value,
      { '@path': '/form/email' },
    );
    assertEquals(checks[1]!.message, 'Invalid email');

    // Event without context omits `context` key
    const cancelBtn = byId.get('root_children_4_children_1')!;
    assertEquals(cancelBtn.action, { event: { name: 'cancel' } });

    // Materialize into S1 surface store and verify evaluation
    const store = createA2uiSurfaceStore();
    const applied = store.processMessage(create);
    assertEquals(applied.ok, true);
    assertEquals(store.evaluateDynamicValue('order-1', { '@path': '/title' }), 'Order Summary');
  }
});

Deno.test('compileExpress enforces unknown components/functions, missing required props, ID collisions, forbidden bindings, and check targets', () => {
  assertThrows(
    () => compileExpress('root = UnknownWidget("hi")'),
    ExpressValidationError,
    'Unknown component',
  );
  assertThrows(
    () => compileExpress('root = Text(unknownFn("x"))'),
    ExpressValidationError,
    'Unknown function',
  );
  assertThrows(
    () => compileExpress('root = Text(@unknownSys())'),
    ExpressValidationError,
    'Unknown protocol system function',
  );
  assertThrows(
    () => compileExpress('root = Text()'),
    ExpressValidationError,
    'missing required property "text"',
  );
  // Inline ID collision with declared variable
  assertThrows(
    () => compileExpress('root = Card(Text("inline"))\nroot_child = Text("declared")'),
    ExpressIdCollisionError,
  );
  // Forbidden data binding on literal-only property
  assertThrows(
    () => compileExpress('root = Text("Hi", variant=$/variant)'),
    ExpressForbiddenDatabindingError,
  );
  // Forbidden data binding inside nested array item literal-only sub-property (Tabs.tabs[*].child)
  assertThrows(
    () => compileExpress('root = Tabs([{ title: $/ok, child: $/forbidden }])'),
    ExpressForbiddenDatabindingError,
  );
  // ?check rejected on non-checkable component (Text)
  assertThrows(
    () => compileExpress('root = Text("hi", checks=[?required])'),
    ExpressValidationError,
    'does not support validation checks',
  );
  assertThrows(
    () => compileExpress('root = Text("hi", _, _, [?required])'),
    ExpressValidationError,
    'does not support validation checks',
  );
  // Empty catalogs rejected
  assertThrows(() => compileExpress('root = Text("hi")', []), ExpressCatalogError);
});

Deno.test('compileExpress handles standalone updateComponents, updateDataModel (with null delete), deleteSurface, and callRendererFunction', () => {
  const updateMsgs = compileExpress(`
    surface("s1")
    hdr = Text("Updated")
    $/count = 0
    $/flag = false
    $/empty = ""
    $/items = []
    $/gone = null
    openUrl("https://acme.example/docs")
    deleteSurface("s2")
  `);
  assertEquals('updateComponents' in updateMsgs[0]!, true);
  assertEquals('updateDataModel' in updateMsgs[1]!, true);
  assertEquals('updateDataModel' in updateMsgs[5]!, true);
  if ('updateDataModel' in updateMsgs[5]!) {
    assertEquals(updateMsgs[5]!.updateDataModel.path, '/gone');
    assertEquals(updateMsgs[5]!.updateDataModel.value, null);
  }
  const fnCallMsg = updateMsgs.find((m) => 'callRendererFunction' in m);
  assertEquals(fnCallMsg !== undefined, true);
  if (fnCallMsg && 'callRendererFunction' in fnCallMsg) {
    assertEquals(fnCallMsg.callRendererFunction.callFunction['@call'], 'openUrl');
    assertEquals(fnCallMsg.callRendererFunction.callFunction.catalogId, A2UI_BASIC_CATALOG_ID);
  }
  const delMsg = updateMsgs.find((m) => 'deleteSurface' in m);
  assertEquals(delMsg !== undefined, true);
});

Deno.test('decompileToExpress round-trips falsy values, non-identifier keys, escaped events, and rejects unknown components', () => {
  const original = compileExpress(`
    surface("rt-1")
    root = Column([
      Text("Quote \\"here\\""),
      Button(Text("Go"), Event("quote\\"event", { "k-1": $/zero, "true": $/flag })),
    ])
    $/zero = 0
    $/flag = false
    $/blank = ""
    $/list = []
  `);
  const decompiled = decompileToExpress(original);
  assertMatch(decompiled, /\$\/zero = 0/);
  assertMatch(decompiled, /\$\/flag = false/);
  assertMatch(decompiled, /\$\/blank = ""/);
  assertMatch(decompiled, /\$\/list = \[\]/);
  assertMatch(decompiled, /"k-1":/);
  assertMatch(decompiled, /"true":/);

  // Recompile and prove semantic equivalence in surface store
  const recompiled = compileExpress(decompiled);
  const storeA = createA2uiSurfaceStore();
  const storeB = createA2uiSurfaceStore();
  for (const m of original) assertEquals(storeA.processMessage(m).ok, true);
  for (const m of recompiled) assertEquals(storeB.processMessage(m).ok, true);
  assertEquals(storeB.getSurface('rt-1')?.dataModel, storeA.getSurface('rt-1')?.dataModel);
  assertEquals(
    storeB.getSurface('rt-1')?.components.size,
    storeA.getSurface('rt-1')?.components.size,
  );

  // Unknown component throws instead of silently dropping
  const tinyCatalog: A2uiCatalogDefinition = {
    catalogId: 'urn:example:tiny:v1',
    components: { OnlyThis: { name: 'OnlyThis' } },
  };
  assertThrows(
    () => decompileToExpress(original, [tinyCatalog]),
    ExpressCatalogError,
  );
  assertThrows(
    () =>
      decompileToExpress(
        [{
          version: '1.0',
          updateComponents: {
            surfaceId: 'x',
            components: [{ id: 'root', component: 'NotDeclared' }],
          },
        }],
        [BASIC_CATALOG_DEFINITION],
      ),
    ExpressValidationError,
    'not declared',
  );

  // Deterministic prompt snippet for both formats
  const expressPrompt = generateA2uiPromptSnippet([BASIC_CATALOG_DEFINITION], {
    format: 'express',
    examples: [original],
  });
  assertMatch(expressPrompt, /A2UI v1\.0 Output Format \(Express\)/);
  assertMatch(expressPrompt, /Text\(text, variant\?, weight\?\)/);
  assertMatch(expressPrompt, /<a2ui>/);

  const jsonPrompt = generateA2uiPromptSnippet([BASIC_CATALOG_DEFINITION], {
    format: 'direct-json',
    examples: [original],
  });
  assertMatch(jsonPrompt, /A2UI v1\.0 Output Format \(Direct JSON\)/);
  assertMatch(jsonPrompt, /"createSurface"/);
});
