import { assertEquals, assertThrows } from '@std/assert';
import { componentContracts } from '../contracts.ts';
import {
  compileFreshUiA2uiCatalog,
  composeA2uiCatalogs,
  contractNameToA2uiName,
  FRESH_UI_A2UI_CATALOG_ID,
} from '../src/a2ui/domain/catalog-compiler.ts';
import type { ComponentContract } from '../src/contracts/component-contract.ts';

const UAX31_RE = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

Deno.test('compileFreshUiA2uiCatalog compiles all 87 shipped contracts with exact prop vocabularies and provenance', () => {
  const catalog = compileFreshUiA2uiCatalog(componentContracts);
  assertEquals(catalog.catalogId, FRESH_UI_A2UI_CATALOG_ID);

  const shippedCount = componentContracts.components.filter((c) => c.shipped).length;
  assertEquals(shippedCount, 87);
  assertEquals(Object.keys(catalog.components).length, 87);

  // Every component name and every property key is a valid UAX #31 identifier
  for (const [name, schema] of Object.entries(catalog.components)) {
    assertEquals(UAX31_RE.test(name), true, `invalid component name ${name}`);
    assertEquals(schema.name, name);
    assertEquals(schema.specId.length > 0, true, `missing specId on ${name}`);
    for (const propName of Object.keys(schema.properties ?? {})) {
      assertEquals(UAX31_RE.test(propName), true, `invalid prop ${name}.${propName}`);
    }
  }

  // Exact real contract prop fidelity checks from RFC 0014 §6.1
  const badge = catalog.components['Badge']!;
  assertEquals(badge.specId, 'D2');
  assertEquals(badge.contractName, 'badge');
  assertEquals(badge.properties?.variant?.allowBinding, false);
  assertEquals(Array.isArray(badge.properties?.variant?.enum), true);
  assertEquals(badge.properties?.emphasis?.allowBinding, false);
  assertEquals(badge.properties?.label?.allowBinding, true);

  const codeBlock = catalog.components['CodeBlock']!;
  assertEquals(codeBlock.specId, 'D8');
  assertEquals(codeBlock.properties?.lang?.allowBinding, true);
  assertEquals(codeBlock.properties?.code?.allowBinding, true);
  assertEquals(codeBlock.properties?.filename?.allowBinding, true);
  assertEquals(codeBlock.properties?.footerContent?.kind, 'child');
  assertEquals(codeBlock.properties?.lines?.type, 'array');
  assertEquals(codeBlock.properties?.lines?.allowBinding, true);

  const statsGrid = catalog.components['StatsGrid']!;
  assertEquals(statsGrid.specId, 'L3');
  assertEquals(statsGrid.properties?.columns !== undefined, true);
  assertEquals(statsGrid.properties?.variant !== undefined, true);

  const alert = catalog.components['Alert']!;
  assertEquals(alert.specId, 'B1');
  assertEquals(alert.properties?.title?.kind, 'child');
  assertEquals(alert.properties?.action?.kind, 'child');
  assertEquals(alert.properties?.toneLabel?.allowBinding, true);

  // Non-serializable callback and render* props are excluded; interactive components gain action
  const dataTable = catalog.components['DataTable']!;
  assertEquals(dataTable.properties?.onSelectionChange, undefined);
  assertEquals(dataTable.properties?.renderBulkActions, undefined);
  assertEquals(dataTable.properties?.renderRowActions, undefined);
  assertEquals(dataTable.properties?.action?.kind, 'action');

  // Compound PageHeader slots normalize to valid UAX #31 childList props
  const pageHeader = catalog.components['PageHeader']!;
  assertEquals(pageHeader.properties?.actions?.kind, 'childList');
  assertEquals(pageHeader.properties?.main?.kind, 'childList');

  // Deterministic across repeated runs
  assertEquals(
    JSON.stringify(compileFreshUiA2uiCatalog(componentContracts)),
    JSON.stringify(catalog),
  );
});

Deno.test('compileFreshUiA2uiCatalog supports fresh-ui.lock.json filtering, app contracts, and composeA2uiCatalogs', () => {
  const appContract: ComponentContract = {
    name: 'approval-card',
    specId: 'APP-1',
    category: 'app',
    priority: 'P1',
    shipped: true,
    props: {
      title: { kind: 'text', required: true },
      status: { kind: 'enum', values: ['pending', 'approved', 'rejected'] },
      onApprove: { kind: 'callback' },
    },
    parts: [{ name: 'root' }],
    attributes: {},
    booleans: [],
    slots: [],
    apg: 'native',
    keyboard: [],
    tokenRoles: ['card-bg', 'card-border'],
    notes: [],
  };

  const filtered = compileFreshUiA2uiCatalog(componentContracts, {
    installedLock: { items: { badge: { version: 1 }, 'code-block': { version: 1 } } },
    appContracts: [appContract],
  });
  assertEquals(Object.keys(filtered.components).sort(), ['ApprovalCard', 'Badge', 'CodeBlock']);
  assertEquals(filtered.components['ApprovalCard']?.requiredProps, ['title']);
  assertEquals(filtered.components['ApprovalCard']?.properties?.action?.kind, 'action');

  // Duplicate app contract colliding with built-in component fails closed
  assertThrows(
    () =>
      compileFreshUiA2uiCatalog(componentContracts, {
        include: ['badge'],
        appContracts: [{ ...appContract, name: 'badge' }],
      }),
    Error,
    'Duplicate A2UI component "Badge"',
  );

  // composeA2uiCatalogs deduplicates identical catalogs and rejects conflicting duplicate IDs
  const basicStub = { catalogId: 'https://a2ui.org/specification/v1_0/basic_catalog.json', components: {} };
  const composed = composeA2uiCatalogs(basicStub, filtered, filtered, undefined);
  assertEquals(composed.length, 2);
  assertEquals(composed[0]?.catalogId, basicStub.catalogId);
  assertEquals(composed[1]?.catalogId, FRESH_UI_A2UI_CATALOG_ID);

  assertThrows(
    () =>
      composeA2uiCatalogs(filtered, {
        catalogId: FRESH_UI_A2UI_CATALOG_ID,
        title: 'Conflicting',
        components: {},
      }),
    Error,
    'Conflicting duplicate',
  );
  assertEquals(contractNameToA2uiName('tool-call-card'), 'ToolCallCard');
});
