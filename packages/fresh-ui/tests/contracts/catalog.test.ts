import { assert, assertEquals } from '@std/assert';
import { componentContracts, serializeComponentContracts } from '../../contracts.ts';

const CATEGORY_IDS: Readonly<Record<string, number>> = {
  A: 7,
  F: 16,
  N: 10,
  O: 10,
  D: 14,
  B: 7,
  Z: 1,
  L: 12,
  I: 12,
  K: 6,
  X: 9,
};

Deno.test('catalog preserves the remaining Figma identities and uses registry provenance for additions', () => {
  const ids = componentContracts.components.map((component) => component.specId);
  assertEquals(new Set(ids).size, ids.length);
  assertEquals(new Set(componentContracts.components.map((c) => c.name)).size, ids.length);
  for (const [prefix, count] of Object.entries(CATEGORY_IDS)) {
    for (let index = 1; index <= count; index++) {
      const id = `${prefix}${index}`;
      // RFC 0027 retired the chart contracts. Other design IDs stay stable.
      assertEquals(ids.includes(id), !['D9', 'D10', 'D11'].includes(id), id);
    }
  }
  assertEquals(ids.filter((id) => !id.startsWith('registry:')).length, 101);
  const additions = componentContracts.components.filter((c) => c.specId.startsWith('registry:'));
  for (const contract of additions) {
    assertEquals(contract.specId, `registry:${contract.name}`);
    assert(contract.shipped);
  }
  assertEquals(additions.map((c) => c.name).sort(), [
    'a2ui-surface',
    'chips-input',
    'facts',
    'flow-diagram',
    'key-value-editor',
    'link-preview',
    'mcp-app-frame',
    'notification-actions',
    'notification-bell',
    'notification-drawer',
    'notification-feed',
    'notification-inbox',
    'notification-item',
    'notification-popover',
    'notification-preferences',
    'notification-quiet-day',
    'notification-snooze-menu',
    'notification-snooze-time-field',
    'notification-tabs',
    'notification-toast',
    'price',
    'product-card',
    'push-device-list',
    'push-permission-banner',
    'quantity',
    'secret-field',
    'tool-approval-card',
  ]);
  assert(ids.includes('I6'));
  assert(ids.includes('L10'));
  assertEquals(componentContracts.components.filter((c) => !c.shipped).length, 0);
});

Deno.test('contracts are self-consistent and losslessly serializable', () => {
  for (const component of componentContracts.components) {
    const names = component.parts.map((part) => part.name);
    assertEquals(new Set(names).size, names.length, component.name);
    assert(names.includes('root'), `${component.name}: root is explicit, including context roots`);
    for (const name of names) assert(/^[a-z][a-z0-9-]*$/.test(name), name);
    for (const slot of component.slots) assert(names.includes(slot.part), slot.part);
    for (const boolean of component.booleans) {
      assertEquals(component.props[boolean]?.kind, 'boolean', `${component.name}.${boolean}`);
    }
    for (const [attribute, axis] of Object.entries(component.attributes)) {
      assert(attribute.startsWith('data-'));
      assert(axis.values.length > 0);
      assertEquals(new Set(axis.values).size, axis.values.length);
      if (axis.default) assert(axis.values.includes(axis.default));
      for (const planned of axis.plannedValues ?? []) assert(axis.values.includes(planned));
      for (const part of axis.parts ?? []) assert(names.includes(part));
    }
    assert(component.apg.length > 0);
    assert(component.tokenRoles.length > 0);
  }
  assertEquals(JSON.parse(serializeComponentContracts(componentContracts)), componentContracts);
});

Deno.test('checked JSON export matches the typed public catalog', async () => {
  const json = await Deno.readTextFile(new URL('../../contracts.json', import.meta.url));
  assertEquals(JSON.parse(json), componentContracts);
});
