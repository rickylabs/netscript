import type { A2uiComponentSchema, A2uiRenderContext } from '@netscript/fresh-ui/a2ui';
import { momentOf } from '../model/axes/time-ticks.ts';

type Bag = Record<string, unknown>;
const safe = (key: string) => key !== '__proto__' && key !== 'prototype' && key !== 'constructor';
const patterns = new Map<string, RegExp>();

function patternOf(source: string): RegExp {
  let compiled = patterns.get(source);
  if (!compiled) {
    compiled = new RegExp(source);
    patterns.set(source, compiled);
  }
  return compiled;
}

function position(value: unknown, zone: string): number | Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/
      .test(value)
  ) return null;
  const date = value.slice(0, 10);
  const day = new Date(date);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  if (value.length === 10) return new Date(momentOf(day.getTime(), zone));
  const local = !/(Z|[+-]\d\d:?\d\d)$/.test(value);
  const stamp = Date.parse(local ? value + 'Z' : value);
  if (!Number.isFinite(stamp)) return null;
  return new Date(local ? momentOf(stamp, zone) : stamp);
}

// Decode only the JSON Schema vocabulary used by the chart catalog. Never spread a wire object.
function decode(schema: Bag, value: unknown): unknown {
  if (Array.isArray(schema.enum)) return schema.enum.includes(value) ? value : undefined;
  if (Array.isArray(schema.anyOf)) {
    for (const option of schema.anyOf) {
      const decoded = decode(option, value);
      if (decoded !== undefined) return decoded;
    }
    return undefined;
  }
  switch (schema.type) {
    case 'null':
      return value === null ? null : undefined;
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;
    case 'number':
      if (!Number.isFinite(value)) return undefined;
      if (
        typeof schema.exclusiveMinimum === 'number' &&
        (value as number) <= schema.exclusiveMinimum
      ) return undefined;
      return value;
    case 'string':
      if (
        typeof value !== 'string' || (schema.not && decode(schema.not as Bag, value) !== undefined)
      ) {
        return undefined;
      }
      if (
        typeof schema.pattern === 'string' &&
        (!patternOf(schema.pattern).test(value) || !Number.isFinite(Number(value)))
      ) return undefined;
      return value;
    case 'array': {
      if (!Array.isArray(value) || (schema.minItems === 2 && value.length !== 2)) return undefined;
      const itemSchema = schema.items as Bag;
      const acceptsNull = Array.isArray(itemSchema.anyOf) &&
        itemSchema.anyOf.some((option: Bag) => option.type === 'null');
      const strictStrings = itemSchema.type === 'string';
      const items: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        const decoded = i in value ? decode(itemSchema, value[i]) : undefined;
        if (decoded !== undefined) {
          items.push(decoded);
        } else if (schema.minItems === 2 || strictStrings) {
          return undefined;
        } else if (acceptsNull) {
          items.push(null);
        }
      }
      return items;
    }
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
      const result: Bag = Object.create(null);
      if (!schema.properties) {
        for (const [key, cell] of Object.entries(value)) {
          if (safe(key)) {
            result[key] =
              typeof cell === 'string' || typeof cell === 'boolean' || Number.isFinite(cell)
                ? cell
                : null;
          }
        }
      } else {
        for (const [key, field] of Object.entries(schema.properties as Record<string, Bag>)) {
          if (!Object.hasOwn(value, key)) continue;
          const decoded = decode(field, (value as Bag)[key]);
          if (decoded !== undefined) result[key] = decoded;
        }
        if ((schema.required as string[]).some((key) => !Object.hasOwn(result, key))) {
          return undefined;
        }
      }
      return result;
    }
  }
  return undefined;
}

/** The properties that name a column with dates. */
const DATE_COLUMNS: Readonly<Record<string, readonly string[] | undefined>> = {
  OverTime: ['x'],
  Days: ['day'],
  Spans: ['start', 'end'],
};

export function chartProps(
  schema: A2uiComponentSchema,
  wire: Bag,
  read: A2uiRenderContext['readDynamicValue'],
): Bag {
  const props: Bag = {};
  for (const [key, field] of Object.entries(schema.properties ?? {})) {
    const value = Object.hasOwn(wire, key) ? decode(field, read(wire[key])) : undefined;
    if (value !== undefined) props[key] = value;
    else if (schema.requiredProps?.includes(key)) {
      props[key] = field.type === 'array'
        ? []
        : field.type === 'string'
        ? (key === 'title' ? 'Chart' : '')
        : key === 'goal'
        ? 0
        : null;
    }
  }
  if (typeof props.locale === 'string') {
    try {
      new Intl.Locale(props.locale);
    } catch {
      delete props.locale;
    }
  }
  const dates = DATE_COLUMNS[schema.name];
  if (dates) {
    if (typeof props.timeZone === 'string') {
      try {
        new Intl.DateTimeFormat('en', { timeZone: props.timeZone });
      } catch {
        delete props.timeZone;
      }
    }
    const zone = String(props.timeZone ?? 'UTC');
    for (const row of props.data as Bag[]) {
      // Two properties can name the same column.
      for (const column of new Set(dates.map((key) => String(props[key])))) {
        if (!column) continue;
        const parsed = position(row[column], zone);
        row[column] = schema.name !== 'OverTime' && typeof parsed === 'number' ? null : parsed;
      }
    }
    for (const key of ['now', 'from']) {
      if (props[key] === undefined) continue;
      const parsed = position(props[key], zone);
      if (parsed instanceof Date) props[key] = parsed;
      else delete props[key];
    }
    if (Array.isArray(props.view)) {
      const view = props.view.map((value) => position(value, zone));
      if (view.includes(null)) delete props.view;
      else props.view = view;
    }
  }
  return props;
}
