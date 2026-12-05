/**
 * The `descriptor` contribution kind: a schema plus canonical `x-ns-ui` field hints that a host
 * renders with its own components. Descriptors carry no view code.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { AppContributionBase } from './app-family.ts';
import type { AppZoneId } from './zones.ts';

/** The only schema key NetScript reads field hints from. There is no vendor overlay key. */
export const NS_UI_KEY = 'x-ns-ui' as const;

/** Every widget a field hint may request. */
export const NS_UI_WIDGET_HINTS = [
  'text',
  'textarea',
  'number',
  'switch',
  'select',
  'secret-field',
  'key-value-editor',
  'chips-input',
  'code',
  'json',
] as const;

/** One widget hint. */
export type NsUiWidgetHint = (typeof NS_UI_WIDGET_HINTS)[number];

/**
 * Field hints read from `x-ns-ui`. They are rendering metadata only: the server still enforces
 * write policy, rejects writes to `fixedByPlugin`, `editable: false`, and `overridable: false`
 * fields, and redacts every `secret` field before serialization.
 */
export interface NsUiFieldHints {
  /** Field label. */
  readonly title?: string;
  /** Field help text. */
  readonly description?: string;
  /** Requested widget. */
  readonly widget?: NsUiWidgetHint;
  /** Whether the UI offers editing. Not authorization. */
  readonly editable?: boolean;
  /** The plugin fixes this value; the server rejects writes to it. */
  readonly fixedByPlugin?: boolean;
  /** The value is a secret; it is redacted to a presence-only handle before serialization. */
  readonly secret?: boolean;
  /** When `false`, the server keeps the value locked. */
  readonly overridable?: boolean;
  /** Visual group. */
  readonly group?: string;
  /** Order within the group. */
  readonly order?: number;
}

const BOOLEAN_HINTS = ['editable', 'fixedByPlugin', 'secret', 'overridable'] as const;
const STRING_HINTS = ['title', 'description', 'group'] as const;

/**
 * Read the canonical field hints from one JSON Schema node. Only {@linkcode NS_UI_KEY} is read;
 * any other vendor key is ignored. Unknown hint keys, wrongly typed values, and unknown widgets
 * are dropped.
 *
 * @param node A JSON Schema node, such as one property of `z.toJSONSchema(schema)`.
 * @returns A frozen copy of the recognized hints, or `undefined` when the node has no
 *   recognized hint (including an `x-ns-ui` record that holds only unknown keys).
 *
 * @example Read the hints of a secret field
 * ```ts
 * import { readNsUiFieldHints } from '@netscript/plugin-frontend-core';
 *
 * const hints = readNsUiFieldHints({
 *   type: 'string',
 *   'x-ns-ui': { title: 'Bearer Token', secret: true, widget: 'secret-field' },
 * });
 * console.log(hints?.secret, hints?.widget); // true secret-field
 * ```
 */
export function readNsUiFieldHints(node: unknown): NsUiFieldHints | undefined {
  if (!isPlainRecord(node)) return undefined;
  const raw = node[NS_UI_KEY];
  if (!isPlainRecord(raw)) return undefined;

  const hints: Record<string, string | number | boolean> = {};
  for (const key of STRING_HINTS) {
    if (typeof raw[key] === 'string') hints[key] = raw[key];
  }
  for (const key of BOOLEAN_HINTS) {
    if (typeof raw[key] === 'boolean') hints[key] = raw[key];
  }
  if (typeof raw.order === 'number' && Number.isFinite(raw.order)) hints.order = raw.order;
  if (typeof raw.widget === 'string' && isWidgetHint(raw.widget)) hints.widget = raw.widget;
  if (Object.keys(hints).length === 0) return undefined;
  return Object.freeze(hints) as NsUiFieldHints;
}

function isWidgetHint(value: string): value is NsUiWidgetHint {
  return (NS_UI_WIDGET_HINTS as readonly string[]).includes(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A JSON Schema document, as produced by `z.toJSONSchema()` or authored by hand. */
export type DescriptorJsonSchema = { readonly [key: string]: unknown };

/** The schema a descriptor carries: a Standard Schema or a JSON Schema document. */
export type DescriptorSchema = StandardSchemaV1<unknown, unknown> | DescriptorJsonSchema;

/**
 * The inspector sections anchor. Only descriptors may target it; it is not a zone id, so a `zone`
 * contribution can never name it.
 */
export const INSPECTOR_SECTIONS_TARGET = 'inspector/sections/v1' as const;

/**
 * Where a descriptor renders: a typed `app` zone, or the inspector sections anchor.
 *
 * @example Target the inspector sections anchor
 * ```ts
 * import { type DescriptorTarget, INSPECTOR_SECTIONS_TARGET } from '@netscript/plugin-frontend-core';
 *
 * const targets: readonly DescriptorTarget[] = ['run.detail.panels/v1', INSPECTOR_SECTIONS_TARGET];
 * console.log(targets.length); // 2
 * ```
 */
export type DescriptorTarget = AppZoneId | typeof INSPECTOR_SECTIONS_TARGET;

/** A typed dock tab a descriptor adds to the inspector. Its data comes from an approved procedure. */
export interface DescriptorTabSpec {
  /** Tab slug, unique within the descriptor. */
  readonly id: string;
  /** Tab title. */
  readonly title: string;
  /** The dock the tab mounts into. */
  readonly anchor: 'inspector/dock/v1';
  /** Procedure that supplies the tab's data. */
  readonly procedureId: string;
  /** Schema the host validates the tab input with before fetching. */
  readonly inputSchema?: DescriptorSchema;
  /** Schema the host redacts the tab output with before rendering. */
  readonly outputSchema?: DescriptorSchema;
}

/** A `descriptor` contribution: a schema with `x-ns-ui` hints, rendered natively by the host. */
export interface AppDescriptorContribution<
  Z extends DescriptorTarget = DescriptorTarget,
  S extends DescriptorSchema = DescriptorSchema,
> extends AppContributionBase {
  /** Kind discriminator. */
  readonly kind: 'descriptor';
  /** The target: a typed `app` zone, or {@linkcode INSPECTOR_SECTIONS_TARGET}. */
  readonly zone: Z;
  /**
   * The versioned field schema; the consumer's domain schema stays authoritative. A Standard
   * Schema is kept by reference and is never copied or frozen; a JSON Schema must be portable JSON
   * and is snapshotted into frozen data.
   */
  readonly schema: S;
  /** Optional dock tabs. */
  readonly tabs?: readonly DescriptorTabSpec[];
}
