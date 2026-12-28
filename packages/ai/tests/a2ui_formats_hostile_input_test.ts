/** Hostile input for the formats that write no message themselves: Elemental and known screens. */

import { assert, assertEquals } from '@std/assert';
import { createDecisionInferenceFormat, defineA2uiScreen } from '../src/a2ui/decision/mod.ts';
import { createElementalInferenceFormat } from '../src/a2ui/elemental/mod.ts';
import {
  assertNamesThePlace,
  CATALOGS,
  CHILD_LISTS,
  errorOf,
  json,
  PRIVATE,
  RESERVED_IDS,
} from './fixtures/a2ui_hostile_input.ts';

const ELEMENTAL = createElementalInferenceFormat(CATALOGS);
const DECISION = createDecisionInferenceFormat({
  screens: [
    defineA2uiScreen({
      id: 'member',
      description: 'One member.',
      catalogs: CATALOGS,
      slots: {
        name: { type: 'text', required: true },
        role: { type: 'choice', options: ['owner', 'guest'] },
        tags: { type: 'list', fields: { label: { type: 'text' } } },
      },
      components: [{ id: 'root', component: 'Text', text: { '@path': '/name' } }],
    }),
  ],
})(CATALOGS);
const body = (content: string) => `<body>${content}</body>`;

for (const surfaceId of RESERVED_IDS) {
  Deno.test(`no format accepts the surface ID ${surfaceId}`, () => {
    errorOf(() =>
      ELEMENTAL.compile(`<body id="${surfaceId}"><ui-text id="root" text="a"/></body>`)
    );
    errorOf(() => ELEMENTAL.compile(`<ui-delete-surface surface-id="${surfaceId}"/>`));
    errorOf(() => DECISION.compile(json({ screen: 'member', surfaceId, slots: { name: 'a' } })));
    errorOf(() => DECISION.compile(json({ surfaceId, delete: true })));
  });
}

Deno.test('no format accepts a secret as the ID of a surface or of a call', () => {
  for (const id of [PRIVATE.secret, PRIVATE.name, '-----BEGIN RSA PRIVATE KEY-----']) {
    for (
      const [format, source] of [
        [ELEMENTAL, `<body id="${id}"><ui-text id="root" text="a"/></body>`],
        [ELEMENTAL, `<ui-delete-surface surface-id="${id}"/>`],
        [DECISION, json({ screen: 'member', surfaceId: id, slots: { name: 'a' } })],
        [DECISION, json({ surfaceId: id, delete: true })],
      ] as const
    ) {
      const error = errorOf(() => format.compile(source));
      assertEquals([error.code, error.message.includes(id)], ['A2UI_SECRET', false], source);
    }
  }
});

for (const [name, children] of Object.entries(CHILD_LISTS)) {
  Deno.test(`a script for a child list rejects ${name}`, () => {
    const script = `<script type="application/json" slot="children">${json(children)}</script>`;
    errorOf(() =>
      ELEMENTAL.compile(
        body(`<ui-column id="root">${script}</ui-column><ui-text id="item" text="a"/>`),
      )
    );
  });
}

Deno.test('a script for a child list accepts IDs and a template', () => {
  for (const children of [['item'], { path: '/items', componentId: 'item' }]) {
    const script = `<script type="application/json" slot="children">${json(children)}</script>`;
    ELEMENTAL.compile(
      body(`<ui-column id="root">${script}</ui-column><ui-text id="item" text="a"/>`),
    );
  }
});

/** Blocks with a mistake at or next to the private text, and the codes of the mistake. */
const LEAKS: readonly [string, typeof ELEMENTAL, (value: string) => string, ...string[]][] = [
  [
    'Elemental, a function',
    ELEMENTAL,
    (v) => `<ui-call-function name="${v}"/>`,
    'A2UI_ELEMENTAL_UNKNOWN_FUNCTION',
  ],
  [
    'Elemental, a surface',
    ELEMENTAL,
    (v) => `<ui-delete-surface surface-id="${v}"/>`,
    'UNKNOWN_SURFACE',
    'A2UI_SECRET',
  ],
  [
    'Elemental, a catalog',
    ELEMENTAL,
    (v) => body(`<ui-text catalog-id="${v}" text="a"/>`),
    'A2UI_ELEMENTAL_UNKNOWN_CATALOG',
  ],
  [
    'Elemental, an ID',
    ELEMENTAL,
    (v) => body(`<ui-text id="${v}" text="a" nope="b"/>`),
    'A2UI_ELEMENTAL_INVALID_ID',
    'A2UI_ELEMENTAL_UNKNOWN_ATTRIBUTE',
  ],
  [
    'Elemental, an attribute',
    ELEMENTAL,
    (v) => body(`<ui-text id="root" ${v}="a"/>`),
    'A2UI_ELEMENTAL_UNKNOWN_ATTRIBUTE',
    'A2UI_ELEMENTAL_TAG',
    'A2UI_SECRET',
  ],
  [
    'Elemental, an option',
    ELEMENTAL,
    (v) => body(`<ui-text id="root" text="a" variant="${v}"/>`),
    'A2UI_INVALID_VALUE',
  ],
  [
    'Elemental, text in an element',
    ELEMENTAL,
    (v) => body(`<ui-button id="root">${v}</ui-button>`),
    'A2UI_ELEMENTAL_TEXT',
  ],
  [
    'Elemental, an expression',
    ELEMENTAL,
    (v) => body(`<ui-text id="root" text="{ '${v}' '${v}' }"/>`),
    'A2UI_ELEMENTAL_EXPRESSION',
  ],
  [
    'Elemental, a function in an expression',
    ELEMENTAL,
    (v) => body(`<ui-text id="root" text="{ ${v}() }"/>`),
    'A2UI_ELEMENTAL_EXPRESSION',
    'A2UI_ELEMENTAL_UNKNOWN_FUNCTION',
  ],
  [
    'Elemental, a tag',
    ELEMENTAL,
    (v) => body(`<ui-${v} id="root"/>`),
    'A2UI_ELEMENTAL_UNKNOWN_COMPONENT',
    'A2UI_ELEMENTAL_TAG',
    'A2UI_SECRET',
  ],
  [
    'Elemental, a key of a script',
    ELEMENTAL,
    (v) =>
      body(
        `<ui-row id="root"><script type="application/json" slot="children">{${
          json(v)
        }: 1}</script></ui-row>`,
      ),
    'A2UI_INVALID_VALUE',
  ],
  [
    'Decision, a screen',
    DECISION,
    (v) => json({ screen: v, slots: {} }),
    'A2UI_DECISION_UNKNOWN_SCREEN',
  ],
  [
    'Decision, a slot',
    DECISION,
    (v) => json({ screen: 'member', slots: { name: 'a', [v]: 1 } }),
    'A2UI_DECISION_UNKNOWN_SLOT',
  ],
  [
    'Decision, a value',
    DECISION,
    (v) => json({ screen: 'member', slots: { name: 'a', role: v } }),
    'A2UI_DECISION_INVALID_SLOT',
  ],
  [
    'Decision, a field',
    DECISION,
    (v) => json({ screen: 'member', slots: { name: 'a', tags: [{ [v]: 'a' }] } }),
    'A2UI_DECISION_INVALID_SLOT',
  ],
  [
    'Decision, a key',
    DECISION,
    (v) => json({ screen: 'member', slots: { name: 'a' }, [v]: 1 }),
    'A2UI_DECISION_INVALID_BLOCK',
  ],
  [
    'Decision, a surface',
    DECISION,
    (v) => json({ surfaceId: v, delete: true }),
    'UNKNOWN_SURFACE',
    'A2UI_SECRET',
  ],
];

for (const [name, format, write, ...codes] of LEAKS) {
  Deno.test(`the error names the place and not the text: ${name}`, () => {
    assertNamesThePlace(format, write, codes);
  });
}

Deno.test('a credential in a name of an Elemental document stays out of the error', () => {
  const documents: Readonly<Record<string, (value: string) => string>> = {
    'an action': (v) => body(`<ui-text id="root" text="a" on-${v}="x"/>`),
    'an attribute with a prefix': (v) => body(`<ui-text id="root" text="a" data-${v}="x"/>`),
    'an attribute twice': (v) => body(`<ui-text id="root" ${v}="a" ${v}="b"/>`),
    'an element without the prefix': (v) => `<x-${v}/>`,
    'a closing tag': (v) => body(`<ui-row id="root"></ui-${v}>`),
    'an argument': (v) => `<ui-call-function name="required" value="a" want-${v}="x"/>`,
  };
  for (const [name, write] of Object.entries(documents)) {
    for (const value of [PRIVATE.secret, PRIVATE.name, 'sk-0123456789abcdef']) {
      const error = errorOf(() => ELEMENTAL.compile(write(value)));
      assertEquals(error.code, 'A2UI_SECRET', name);
      assert(!error.message.toLowerCase().includes('0123'), error.message);
    }
  }
});
