import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@^1';
import {
  defineA2uiResource,
  defineMcpUiResource,
  type NetScriptA2uiResourceInput,
  type NetScriptMcpUiResourceInput,
} from '@netscript/contracts/mcp';

Deno.test('defineMcpUiResource: emits canonical ui:// descriptor with resource-level _meta.ui', () => {
  const resource = defineMcpUiResource({
    uri: 'ui://acme-whiteboard/editor',
    title: 'Interactive Diagram Editor',
    description: 'Canvas editor for architecture diagrams',
    csp: {
      connectDomains: ['https://assets.example.com'],
      resourceDomains: ['https://cdn.example.com'],
      frameDomains: ['https://embed.example.com'],
      baseUriDomains: ['https://base.example.com'],
    },
    permissions: {
      clipboardWrite: true,
      camera: {},
      microphone: false,
    },
    prefersBorder: true,
    domain: 'sandbox.acme.example',
  });

  assertEquals(resource, {
    kind: 'mcp-ui',
    uri: 'ui://acme-whiteboard/editor',
    mimeType: 'text/html;profile=mcp-app',
    title: 'Interactive Diagram Editor',
    description: 'Canvas editor for architecture diagrams',
    _meta: {
      ui: {
        csp: {
          connectDomains: ['https://assets.example.com'],
          resourceDomains: ['https://cdn.example.com'],
          frameDomains: ['https://embed.example.com'],
          baseUriDomains: ['https://base.example.com'],
        },
        permissions: {
          camera: {},
          clipboardWrite: {},
        },
        prefersBorder: true,
        domain: 'sandbox.acme.example',
      },
    },
  });
  assert(Object.isFrozen(resource));
  assert(Object.isFrozen(resource._meta));
  assert(Object.isFrozen(resource._meta?.ui));
  assert(Object.isFrozen(resource._meta?.ui.csp));
  assert(Object.isFrozen(resource._meta?.ui.permissions));
});

Deno.test('defineMcpUiResource: omits _meta when no security or rendering metadata is active', () => {
  const minimal = defineMcpUiResource({ uri: 'ui://acme/minimal' });
  assertEquals(minimal, {
    kind: 'mcp-ui',
    uri: 'ui://acme/minimal',
    mimeType: 'text/html;profile=mcp-app',
  });
  assertEquals(minimal._meta, undefined);

  const falseOnlyPermissions = defineMcpUiResource({
    uri: 'ui://acme/denied',
    permissions: { camera: false, microphone: false, geolocation: false, clipboardWrite: false },
  });
  assertEquals(falseOnlyPermissions._meta, undefined);
});

Deno.test('defineMcpUiResource: isolates returned descriptor from caller input mutations', () => {
  const connectDomains = ['https://api.example.com'];
  const resource = defineMcpUiResource({
    uri: 'ui://acme/editor',
    csp: { connectDomains },
    permissions: { geolocation: true },
  });
  connectDomains.push('https://evil.example.com');

  assertEquals(resource._meta?.ui.csp?.connectDomains, ['https://api.example.com']);
  assertEquals(resource._meta?.ui.permissions, { geolocation: {} });
});

Deno.test('defineMcpUiResource: rejects wrong URI schemes and malformed resource metadata', () => {
  for (
    const badUri of [
      'https://example.com/editor',
      'a2ui://acme/editor',
      'ui://',
      'ui://acme/bad path',
      'ui://acme/tab\there',
      '',
    ]
  ) {
    assertThrows(() => defineMcpUiResource({ uri: badUri }), TypeError, 'ui://');
  }

  assertThrows(
    () =>
      defineMcpUiResource({
        uri: 'ui://acme/editor',
        csp: { unknownDirective: ['https://a.example'] } as NetScriptMcpUiResourceInput['csp'],
      }),
    TypeError,
    'Unknown MCP UI resource csp key',
  );
  assertThrows(
    () =>
      defineMcpUiResource({
        uri: 'ui://acme/editor',
        csp: { connectDomains: ['https://good.example', 'https://bad space.example'] },
      }),
    TypeError,
    'without whitespace',
  );
  assertThrows(
    () =>
      defineMcpUiResource({
        uri: 'ui://acme/editor',
        permissions: { clipboardRead: true } as NetScriptMcpUiResourceInput['permissions'],
      }),
    TypeError,
    'Unknown MCP UI resource permission',
  );
  assertThrows(
    () =>
      defineMcpUiResource({
        uri: 'ui://acme/editor',
        permissions: {
          clipboardWrite: { extra: true } as unknown as Record<string, never>,
        },
      }),
    TypeError,
    'empty object {}',
  );
  assertThrows(
    () =>
      defineMcpUiResource({
        uri: 'ui://acme/editor',
        prefersBorder: 'yes' as unknown as boolean,
      }),
    TypeError,
    'prefersBorder',
  );
  assertThrows(
    () => defineMcpUiResource({ uri: 'ui://acme/editor', domain: '   ' }),
    TypeError,
    'domain',
  );
  assertThrows(
    () => defineMcpUiResource({ uri: 'ui://acme/editor', domain: 'bad domain.example' }),
    TypeError,
    'domain',
  );
});

Deno.test('defineA2uiResource: emits canonical a2ui:// descriptor and deduplicates catalogIds', () => {
  const catalogs = [
    'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
    'https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json',
    'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
  ];
  const resource = defineA2uiResource({
    uri: 'a2ui://acme-workflows/draft-preview',
    title: 'Pipeline Draft Preview',
    description: 'Declarative preview of pending pipeline stages',
    catalogIds: catalogs,
  });
  catalogs.push('https://evil.example/catalog.json');

  assertEquals(resource, {
    kind: 'a2ui',
    uri: 'a2ui://acme-workflows/draft-preview',
    mimeType: 'application/a2ui+json',
    title: 'Pipeline Draft Preview',
    description: 'Declarative preview of pending pipeline stages',
    catalogIds: [
      'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
      'https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json',
    ],
    _meta: {
      a2ui: {
        catalogIds: [
          'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
          'https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json',
        ],
      },
    },
  });
  assert(Object.isFrozen(resource));
  assert(Object.isFrozen(resource.catalogIds));
  assert(Object.isFrozen(resource._meta));

  const minimal = defineA2uiResource({ uri: 'a2ui://acme/minimal', catalogIds: [] });
  assertEquals(minimal, {
    kind: 'a2ui',
    uri: 'a2ui://acme/minimal',
    mimeType: 'application/a2ui+json',
  });
  assertEquals(minimal.catalogIds, undefined);
  assertEquals(minimal._meta, undefined);
});

Deno.test('defineA2uiResource: rejects wrong URI schemes and malformed catalogIds', () => {
  for (
    const badUri of [
      'ui://acme/draft',
      'https://example.com/draft',
      'a2ui://',
      'a2ui://acme/has space',
      '',
    ]
  ) {
    assertThrows(() => defineA2uiResource({ uri: badUri }), TypeError, 'a2ui://');
  }

  assertThrows(
    () =>
      defineA2uiResource({
        uri: 'a2ui://acme/draft',
        catalogIds: 'not-an-array' as unknown as NetScriptA2uiResourceInput['catalogIds'],
      }),
    TypeError,
    'catalogIds',
  );
  assertThrows(
    () => defineA2uiResource({ uri: 'a2ui://acme/draft', catalogIds: ['   '] }),
    TypeError,
    'without whitespace',
  );
  assertThrows(
    () =>
      defineA2uiResource({
        uri: 'a2ui://acme/draft',
        catalogIds: ['https://a2ui.org/bad catalog'],
      }),
    TypeError,
    'without whitespace',
  );
});
