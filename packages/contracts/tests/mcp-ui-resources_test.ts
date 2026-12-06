import { assert, assertEquals, assertFalse, assertThrows } from 'jsr:@std/assert@^1';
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
      connectDomains: [
        'https://assets.example.com',
        'wss://realtime.example.com:8443',
        'http://localhost:3000',
        'ws://localhost:8080',
      ],
      resourceDomains: [
        'https://cdn.example.com',
        'https://*.cloudflare.com',
        'https://*.example.com:8443',
      ],
      frameDomains: ['https://embed.example.com'],
      baseUriDomains: ['https://base.example.com', 'https://[::1]:8443'],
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
          connectDomains: [
            'https://assets.example.com',
            'wss://realtime.example.com:8443',
            'http://localhost:3000',
            'ws://localhost:8080',
          ],
          resourceDomains: [
            'https://cdn.example.com',
            'https://*.cloudflare.com',
            'https://*.example.com:8443',
          ],
          frameDomains: ['https://embed.example.com'],
          baseUriDomains: ['https://base.example.com', 'https://[::1]:8443'],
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

Deno.test('defineMcpUiResource: accepts valid IPv4, IPv6, punycode, Unicode IDN, uppercase, trailing-dot, and wildcard CSP origins', () => {
  const validOrigins = [
    'https://127.0.0.1',
    'http://192.168.1.10:8080',
    'https://[::1]:8080',
    'http://[::1]',
    'https://xn--bcher-kva.example',
    'https://bücher.example',
    'https://EXAMPLE.com',
    'https://example.com.',
    'https://EXAMPLE.com.:443',
    'https://*.example.com',
    'https://*.cloudflare.com:8443',
    'https://*.EXAMPLE.com.',
    'wss://realtime.example.com:65535',
    'ws://localhost:1',
  ];
  const resource = defineMcpUiResource({
    uri: 'ui://acme/origins',
    csp: { resourceDomains: validOrigins },
  });
  assertEquals(resource._meta?.ui.csp?.resourceDomains, validOrigins);
});

Deno.test('defineMcpUiResource: rejects malformed URIs, non-origin or injected CSP entries, and invalid fields', () => {
  for (
    const badUri of [
      'https://example.com/editor',
      'a2ui://acme/editor',
      'ui://',
      'ui:///',
      'ui://%20',
      'ui://acme/%20',
      'ui://acme/editor#frag',
      'ui://acme/editor?q=1',
      'ui://acme/../secret',
      'ui://acme/%2e%2e/secret',
      'ui://acme//editor',
      'ui://acme/',
      'ui://acme/%ZZ',
      'ui://acme/bad path',
      'ui://acme/tab\there',
      '',
    ]
  ) {
    assertThrows(() => defineMcpUiResource({ uri: badUri }), TypeError, 'ui://');
  }

  for (
    const badOrigin of [
      '*',
      "'self'",
      "'none'",
      "'unsafe-inline'",
      "'unsafe-eval'",
      'javascript:',
      'javascript:alert(1)',
      'data:text/html',
      'ftp://files.example.com',
      'https:',
      'https://',
      'https://*',
      'https://*.com',
      'https://*.127.0.0.1',
      'https://*.[::1]',
      'https://api.*.example.com',
      'https://api.example.com/path',
      'https://api.example.com/',
      'https://api.example.com?q=1',
      'https://api.example.com#frag',
      'https://user:pass@api.example.com',
      'https://bad space.example',
      // CSP directive injection and punctuation smuggling
      'https://a.com;script-src',
      'https://a.com,b.com',
      "https://a.com'",
      'https://a.com"',
      'https://*.example.com;x',
      'https://a.com!',
      'https://a.com`x`',
      'https://a.com{x}',
      'https://a.com}',
      'https://a.com(1)',
      'https://a.com$1',
      'https://a.com\\path',
      // Malformed hosts and ports
      'https://a.com:',
      'https://[::1]:',
      'https://a.com:0',
      'https://a.com:080',
      'https://a.com:0443',
      'https://a.com:65536',
      'https://[::1]:08080',
      'https://[::1]:65536',
      'https://*.com.',
      'https://example.com..',
      'https://-bad.example.com',
      'https://bad-.example.com',
      'https://127.1',
      'https://0x7f000001',
      '',
    ]
  ) {
    assertThrows(
      () =>
        defineMcpUiResource({
          uri: 'ui://acme/editor',
          csp: { connectDomains: [badOrigin] },
        }),
      TypeError,
    );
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

Deno.test('defineA2uiResource: emits canonical a2ui:// descriptor with top-level catalogIds and no _meta', () => {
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
  });
  assertFalse('_meta' in resource);
  assert(Object.isFrozen(resource));
  assert(Object.isFrozen(resource.catalogIds));

  const minimal = defineA2uiResource({ uri: 'a2ui://acme/minimal', catalogIds: [] });
  assertEquals(minimal, {
    kind: 'a2ui',
    uri: 'a2ui://acme/minimal',
    mimeType: 'application/a2ui+json',
  });
  assertEquals(minimal.catalogIds, undefined);
  assertFalse('_meta' in minimal);
});

Deno.test('defineA2uiResource: rejects malformed URIs and catalogIds', () => {
  for (
    const badUri of [
      'ui://acme/draft',
      'https://example.com/draft',
      'a2ui://',
      'a2ui:///',
      'a2ui://%20',
      'a2ui://acme/%20',
      'a2ui://acme/draft#frag',
      'a2ui://acme/draft?q=1',
      'a2ui://acme/../secret',
      'a2ui://acme//draft',
      'a2ui://acme/',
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
