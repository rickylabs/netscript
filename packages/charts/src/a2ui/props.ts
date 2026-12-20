import type { A2uiComponentSchema, A2uiRenderContext } from '@netscript/fresh-ui/a2ui';
import { momentOf } from '../model/axes/time-ticks.ts';

type Bag = Record<string, unknown>;
const safe = (key: string) => key !== '__proto__' && key !== 'prototype' && key !== 'constructor';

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
      return Number.isFinite(value) ? value : undefined;
    case 'string':
      if (
        typeof value !== 'string' || (schema.not && decode(schema.not as Bag, value) !== undefined)
      ) {
        return undefined;
      }
      if (
        typeof schema.pattern === 'string' &&
        (!new RegExp(schema.pattern).test(value) || !Number.isFinite(Number(value)))
      ) return undefined;
      return value;
    case 'array': {
      if (!Array.isArray(value) || (schema.minItems === 2 && value.length !== 2)) return undefined;
      const items = value.map((item) => decode(schema.items as Bag, item));
      if (schema.minItems === 2 && items.includes(undefined)) return undefined;
      return items.filter((item) => item !== undefined);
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
  if (schema.name === 'OverTime' || schema.name === 'Days') {
    if (typeof props.timeZone === 'string') {
      try {
        new Intl.DateTimeFormat('en', { timeZone: props.timeZone });
      } catch {
        delete props.timeZone;
      }
    }
    const zone = String(props.timeZone ?? 'UTC');
    const column = String(props.x ?? props.day);
    for (const row of props.data as Bag[]) {
      const parsed = position(row[column], zone);
      row[column] = schema.name === 'Days' && typeof parsed === 'number' ? null : parsed;
    }
    if (Array.isArray(props.view)) {
      const view = props.view.map((value) => position(value, zone));
      if (view.includes(null)) delete props.view;
      else props.view = view;
    }
  }
  return props;
}
