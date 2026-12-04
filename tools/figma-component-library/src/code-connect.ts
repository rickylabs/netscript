import { z } from 'zod';
import type { ImportReceipt, LibraryBundle, LibraryComponent, LibraryInput } from './contract.ts';
import { plannedValues } from './generate.ts';
import { libraryHash, serializeLibrary, validateLibrary } from './validate-library.ts';

const receiptSchema: z.ZodType<ImportReceipt> = z.object({
  schemaVersion: z.literal(1),
  provenance: z.enum(['figma-editor', 'fixture']),
  fileKeyProvenance: z.enum(['host-verified', 'operator-entered']),
  bundleHash: z.string().regex(/^[0-9a-f]{64}$/),
  fileKey: z.string().regex(/^[A-Za-z0-9_-]{6,128}$/),
  pageId: z.string().regex(/^[0-9]+:[0-9]+$/),
  components: z.array(
    z.object({
      item: z.string().min(1),
      registryItem: z.string().min(1),
      nodeId: z.string().regex(/^[0-9]+:[0-9]+$/),
    }).strict(),
  ).min(1),
}).strict();

/** Refuse fixture, unverified-fileKey, stale, incomplete, duplicate and mismatched native receipts. */
export async function validateReceipt(
  input: unknown,
  bundle: LibraryBundle,
  options: { readonly dryRun?: boolean } = {},
): Promise<ImportReceipt> {
  const receipt = receiptSchema.parse(input);
  if (!options.dryRun) {
    if (receipt.provenance !== 'figma-editor') {
      throw new Error(
        'Fixture receipt cannot produce publication output; use a real editor import',
      );
    }
    if (receipt.fileKeyProvenance !== 'host-verified') {
      throw new Error(
        'Unverified file key cannot produce publishable mappings; require host-verified figma.fileKey or use --dry-run',
      );
    }
  }
  if (receipt.bundleHash !== await libraryHash(bundle)) {
    throw new Error('Stale receipt bundle hash');
  }
  const byItem = new Map(receipt.components.map((c) => [c.item, c]));
  const nodeIds = new Set(receipt.components.map((c) => c.nodeId));
  if (
    byItem.size !== receipt.components.length || nodeIds.size !== receipt.components.length ||
    nodeIds.has(receipt.pageId)
  ) {
    throw new Error('Duplicate receipt mapping or node identity');
  }
  if (receipt.components.length !== bundle.components.length) {
    throw new Error('Missing receipt mapping coverage');
  }
  for (const component of bundle.components) {
    const entry = byItem.get(component.item);
    if (!entry || entry.registryItem !== component.registryItem) {
      throw new Error(`Unknown or mismatched receipt item: ${component.item}`);
    }
  }
  return receipt;
}

function html(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

/** Shipped default per axis, matching the native default variant. */
function axisDefaults(component: LibraryComponent): Readonly<Record<string, string>> {
  return Object.fromEntries(
    component.axes.map((axis) => [axis.property, axis.default ?? axis.values[0]]),
  );
}

/** Design-only values per axis that the shipped implementation does not render yet. */
function plannedDesignValues(
  component: LibraryComponent,
): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(component.axes.flatMap((axis) => {
    const planned = plannedValues(component.contract.attributes[axis.property]);
    return planned.length ? [[axis.property, [...planned]]] : [];
  }));
}

function template(
  component: LibraryComponent,
  url: string,
  style: string,
  dryRun: boolean,
): string {
  const defaults = axisDefaults(component);
  const planned = plannedDesignValues(component);
  const pairs = (entries: readonly (readonly [string, string])[]): string =>
    entries.map(([name, value]) => `${name}=${value}`).join(', ');
  const lines = [
    `// url=${url}`,
    `// source=${component.source}`,
    `// component=${component.contract.name}`,
  ];
  if (component.axes.length) {
    lines.push(`// shipped defaults (native default variant): ${pairs(Object.entries(defaults))}`);
  }
  const plannedPairs = Object.entries(planned).flatMap(([name, values]) =>
    values.map((value) => [name, value] as const)
  );
  if (plannedPairs.length) {
    lines.push(`// planned design-only values (not shipped in code): ${pairs(plannedPairs)}`);
  }
  if (dryRun) {
    lines.push(
      '// DRY RUN: fixture or unverified file-key provenance; not evidence of verified editor publication.',
    );
  }
  lines.push("import figma from 'figma';");
  if (component.axes.length) lines.push('const instance = figma.selectedInstance;');
  const notes: string[] = [];
  component.axes.forEach((axis, index) => {
    const mapping = Object.fromEntries(axis.values.map((value) => [value, html(value)]));
    lines.push(
      `const p${index} = instance.getEnum(${JSON.stringify(axis.property)}, ${
        JSON.stringify(mapping)
      });`,
    );
    const designOnly = planned[axis.property] ?? [];
    if (designOnly.length) {
      // Selecting a planned value renders it, preceded by a visible not-shipped handoff note.
      const note = Object.fromEntries(axis.values.map((value) => [
        value,
        designOnly.includes(value)
          ? `<!-- planned design-only value: ${axis.property}="${html(value)}" is not shipped; ` +
            `shipped default is "${html(defaults[axis.property])}" -->\n`
          : '',
      ]));
      lines.push(
        `const n${index} = instance.getEnum(${JSON.stringify(axis.property)}, ${
          JSON.stringify(note)
        });`,
      );
      notes.push(`\${n${index}}`);
    }
  });
  // Scope, part and axis attributes together let Fresh UI's contract checker read each element.
  const scope = ` data-scope="${html(component.contract.name)}"`;
  const attrs = (part: string): string =>
    component.axes.map((axis, index) =>
      axis.parts.includes(part) ? ` ${axis.property}="\${p${index}}"` : ''
    ).join('');
  const root = component.contract.parts.find((part) => part.name === 'root');
  const children = component.contract.parts.filter((part) => part.name !== 'root').map((part) => {
    if (part.representation && part.representation !== 'element') {
      return `  <!-- ${part.representation}:${scope} data-part="${part.name}"${
        attrs(part.name)
      } -->`;
    }
    return `  <div${scope} data-part="${part.name}"${attrs(part.name)}></div>`;
  });
  const body = root?.representation && root.representation !== 'element'
    ? `<!-- ${root.representation}:${scope} data-part="root"${attrs('root')} -->\n${
      children.join('\n')
    }`
    : `<div${scope} data-part="root"${attrs('root')}>\n${children.join('\n')}\n</div>`;
  const markup = `${notes.join('')}${body}`;
  lines.push(
    'export default {',
    `  id: ${JSON.stringify(`netscript/${style}/${component.item}`)},`,
    `  example: figma.code\`\n${markup}\n\`,`,
    `  imports: [${
      JSON.stringify(`// Registry source: netscript ui:add ${component.registryItem}`)
    }],`,
    `  metadata: { nestable: true, props: ${
      JSON.stringify({
        registryItem: component.registryItem,
        contract: component.contract.name,
        specId: component.contract.specId,
        defaults,
        plannedDesignValues: planned,
      })
    } },`,
    '};',
    '',
  );
  return lines.join('\n');
}

/** Render maintained framework-agnostic Code Connect templates entirely before filesystem writes. */
export async function codeConnectFiles(
  input: unknown,
  receiptInput: unknown,
  sources: LibraryInput,
  options: { readonly dryRun?: boolean } = {},
): Promise<Readonly<Record<string, string>>> {
  const bundle = validateLibrary(input, sources);
  const receipt = await validateReceipt(receiptInput, bundle, options);
  const files: Record<string, string> = {};
  const mappings = bundle.components.map((component) => {
    const native = receipt.components.find((c) => c.item === component.item);
    if (!native) throw new Error(`Missing receipt item: ${component.item}`);
    const url = `https://www.figma.com/design/${receipt.fileKey}/NetScript?node-id=${
      native.nodeId.replace(':', '-')
    }`;
    // Fixture previews deliberately do not match the publisher's *.figma.ts discovery glob.
    const path = `${component.item}.figma${options.dryRun ? '.preview' : ''}.ts`;
    files[path] = template(component, url, bundle.style, options.dryRun === true);
    return {
      item: component.item,
      registryItem: component.registryItem,
      contract: component.contract.name,
      source: component.source,
      nodeId: native.nodeId,
      url,
      template: path,
      defaults: axisDefaults(component),
      plannedDesignValues: plannedDesignValues(component),
    };
  });
  files['figma.config.json'] = serializeLibrary({
    codeConnect: {
      include: ['*.figma.ts'],
      label: 'HTML',
      language: 'html',
    },
  });
  files['mappings.json'] = serializeLibrary({
    schemaVersion: 1,
    bundleHash: receipt.bundleHash,
    provenance: receipt.provenance,
    fileKeyProvenance: receipt.fileKeyProvenance,
    dryRun: options.dryRun === true,
    coverage: bundle.coverage,
    mappings,
  });
  return files;
}
