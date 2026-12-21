import { decimalPattern, normalizeFields, type WireField } from '../dto/wire.ts';

/** Use the same field descriptions as the server wire codec when emitting DTOs. */
export type WireFields = Parameters<(typeof import('../dto/wire.ts'))['wireCodec']>[0];

type Form = { expression: string; type: string };

export function quote(text: string): string {
  return JSON.stringify(text).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function object(fields: WireFields, storage = false): Form {
  const entries = Object.entries(fields).map(([name, field]) => ({
    name: quote(name),
    optional: field.optional,
    ...render(field, storage),
  }));
  const shape = entries.map((e) => `${e.name}: ${e.expression}`).join(', ');
  const members = entries.map((e) => `readonly ${e.name}${e.optional ? '?' : ''}: ${e.type}`).join(
    '; ',
  );
  return { expression: `z.strictObject({ ${shape} })`, type: `{ ${members} }` };
}

function scalar(field: WireField): Form {
  switch (field.kind) {
    case 'string':
      return { expression: `z.string().min(${field.min}).max(${field.max})`, type: 'string' };
    case 'boolean':
      return { expression: 'z.boolean()', type: 'boolean' };
    case 'integer':
      return { expression: 'z.int()', type: 'number' };
    case 'uuid':
      return { expression: 'z.uuid()', type: 'string' };
    case 'timestamp':
      return { expression: 'z.iso.datetime({ precision: 3 })', type: 'string' };
    case 'date':
      return { expression: 'z.iso.date()', type: 'string' };
    case 'decimal': {
      const pattern = decimalPattern(field.precision, field.scale);
      return { expression: `z.string().regex(/${pattern}/)`, type: 'string' };
    }
    case 'enum': {
      const items = field.values.map(quote);
      return { expression: `z.enum([${items.join(', ')}])`, type: items.join(' | ') };
    }
    case 'object':
      return object(field.fields);
    case 'array': {
      const item = render(field.items);
      return { expression: `z.array(${item.expression})`, type: `ReadonlyArray<${item.type}>` };
    }
  }
}

function render(field: WireField, storage = false): Form {
  let { expression, type } = scalar(field);
  if (storage && (field.kind === 'date' || field.kind === 'timestamp')) type = 'Date';
  if (field.nullable) {
    expression += '.nullable()';
    type += ' | null';
  }
  if (field.optional) expression += '.exactOptional()';
  return { expression, type };
}

/**
 * Emit a standalone Zod module with a named value type and an annotated validator.
 * Use schema or a name such as OrderSchema. The caller owns staging and writes.
 */
export function emitDto(name: string, fields: WireFields): string {
  if (typeof name !== 'string' || !/^(?:schema|[A-Z][A-Za-z0-9]*Schema)$/.test(name)) {
    throw new TypeError('Invalid DTO schema name.');
  }
  return dtoHeader + dtoDeclaration(name, normalizeFields(fields));
}

export const dtoHeader: string = "import { z } from 'zod';\n";

export function rowType(fields: WireFields): string {
  return object(fields, true).type;
}

export function dtoDeclaration(name: string, fields: WireFields): string {
  const { expression, type } = object(fields);
  return [
    `export type ${name}Value = ${type};`,
    `export const ${name}: z.ZodType<${name}Value, ${name}Value> = ${expression};`,
    '',
  ].join('\n');
}
