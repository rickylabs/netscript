import type { ComponentContract, StyleExtension } from '../../contracts.ts';
import type { RegistryItem } from '../../registry-v2.ts';
import { getStyleExtensions } from '../../registry-v2.ts';
import {
  isSourceStyleItem,
  normalizeStyleExtensionName,
} from '../../src/registry/style-extensions.ts';
import type { ContractStyleProvider } from './style-provider.ts';
import type { SourceStyleRegistration } from './styles.ts';

/** Every registration has exactly one provider, and every provider ships a real source style. */
export function providerRegistrationViolations(
  registrations: readonly SourceStyleRegistration[],
  providers: readonly Pick<ContractStyleProvider, 'style' | 'registryItem'>[],
  items: readonly RegistryItem[],
): readonly string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const registration of registrations) {
    if (ids.has(registration.id)) errors.push(`duplicate registration ${registration.id}`);
    ids.add(registration.id);
    const item = items.find((candidate) => candidate.name === registration.registryItem);
    if (!item) {
      errors.push(`${registration.id}: missing registry item ${registration.registryItem}`);
    } else if (!isSourceStyleItem(item)) {
      errors.push(
        `${registration.id}: ${registration.registryItem} is not a source registry:style`,
      );
    }
    const matches = providers.filter((provider) => provider.style === registration.id);
    if (matches.length === 0) errors.push(`${registration.id}: missing provider`);
    if (matches.length > 1) errors.push(`${registration.id}: duplicate provider`);
    for (const provider of matches) {
      if (provider.registryItem !== registration.registryItem) {
        errors.push(`${registration.id}: provider renders ${provider.registryItem}`);
      }
    }
  }
  for (const provider of providers) {
    if (!ids.has(provider.style)) errors.push(`${provider.style}: provider is not registered`);
  }
  return errors;
}

/** Every registered style has a browser adapter, and no adapter serves an unregistered style. */
export function browserAdapterViolations(
  registrations: readonly SourceStyleRegistration[],
  adapterIds: readonly string[],
): readonly string[] {
  const errors: string[] = [];
  for (const registration of registrations) {
    if (!adapterIds.includes(registration.id)) {
      errors.push(`${registration.id}: missing browser adapter`);
    }
  }
  for (const id of adapterIds) {
    if (!registrations.some((registration) => registration.id === id)) {
      errors.push(`${id}: browser adapter is not registered`);
    }
  }
  return errors;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Compare a provider's declared API with the independent canonical catalog. Base props, parts,
 * variants, slots, APG and keyboard items are immutable; style additions live only in registry
 * declarations, never in a provider's copy of a contract.
 */
export function providerContractViolations(
  canonical: readonly ComponentContract[],
  provided: readonly ComponentContract[],
): readonly string[] {
  const errors: string[] = [];
  for (const base of canonical) {
    const own = provided.find((contract) => contract.name === base.name);
    if (!own) {
      errors.push(`${base.name}: missing contract`);
      continue;
    }
    for (const name of new Set([...Object.keys(base.props), ...Object.keys(own.props)])) {
      if (!same(base.props[name], own.props[name])) {
        const enumChanged = base.props[name]?.kind === 'enum' && own.props[name]?.kind === 'enum';
        errors.push(`${base.name}: ${enumChanged ? 'variant' : 'prop'} ${name} differs from base`);
      }
    }
    if (!same(base.parts, own.parts)) errors.push(`${base.name}: parts differ from base`);
    for (
      const name of new Set([...Object.keys(base.attributes), ...Object.keys(own.attributes)])
    ) {
      const key = name as `data-${string}`;
      if (!same(base.attributes[key], own.attributes[key])) {
        errors.push(`${base.name}: variant ${name} differs from base`);
      }
    }
    if (!same(base.slots, own.slots)) errors.push(`${base.name}: slots differ from base`);
    if (!same(base.booleans, own.booleans)) errors.push(`${base.name}: booleans differ from base`);
    if (base.apg !== own.apg) errors.push(`${base.name}: apg differs from base`);
    if (!same(base.keyboard, own.keyboard)) errors.push(`${base.name}: keyboard differs from base`);
  }
  for (const contract of provided) {
    if (!canonical.some((base) => base.name === contract.name)) {
      errors.push(`${contract.name}: contract is not in the canonical catalog`);
    }
  }
  return errors;
}

/**
 * Check declarations against the canonical catalog: the component exists and is shipped, and the
 * mapped target collides with no base attribute, part or slot.
 */
export function extensionCatalogViolations(
  canonical: readonly ComponentContract[],
  extensions: readonly StyleExtension[],
): readonly string[] {
  const errors: string[] = [];
  for (const extension of extensions) {
    const contract = canonical.find((candidate) => candidate.name === extension.component);
    const name = normalizeStyleExtensionName(extension.name);
    if (!contract?.shipped) {
      errors.push(`${extension.component}/${name}: unknown or unshipped component`);
      continue;
    }
    if (extension['maps-to'] in contract.attributes) {
      errors.push(`${extension.component}/${name}: collides with base ${extension['maps-to']}`);
    }
    if (
      contract.parts.some((part) => part.name === name) ||
      contract.slots.some((slot) => slot.name === name || slot.part === name) ||
      name in contract.props
    ) errors.push(`${extension.component}/${name}: collides with a base name`);
  }
  return errors;
}

/** Read each registered style's declarations through the production adapter. */
export function registeredStyleExtensions(
  registrations: readonly SourceStyleRegistration[],
  items: readonly RegistryItem[],
): ReadonlyMap<string, readonly StyleExtension[]> {
  return new Map(registrations.map((registration) => {
    const item = items.find((candidate) => candidate.name === registration.registryItem);
    if (!item) throw new Error(`${registration.id}: missing registry item`);
    return [registration.id, getStyleExtensions(item)];
  }));
}
