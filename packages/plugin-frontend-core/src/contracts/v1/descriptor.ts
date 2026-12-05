/**
 * The `descriptor` contribution kind: a schema plus canonical `x-ns-ui` field hints that a host
 * renders with its own components. Descriptors carry no view code.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { AppContributionBase } from './app-family.ts';
import { isPlainRecord, ownField } from './authoring-checks.ts';
import type { AppZoneId } from './zones.ts';

/**
 * The only schema key NetScript reads field hints from. There is no vendor overlay key.
 *
 * @example Attach hints under the canonical key
 * ```ts
 * import { NS_UI_KEY, readNsUiFieldHints } from '@netscript/plugin-frontend-core';
 *
 * const node = { type: 'string', [NS_UI_KEY]: { title: 'Region', editable: false } };
 * console.log(readNsUiFieldHints(node)?.title); // Region
 * ```
 */
export const NS_UI_KEY = 'x-ns-ui' as const;

/**
 * Every widget a field hint may request.
 *
 * @example Check a widget hint
 * ```ts
 * import { NS_UI_WIDGET_HINTS } from '@netscript/plugin-frontend-core';
 *
 * console.log(NS_UI_WIDGET_HINTS.includes('secret-field')); // true
 * ```
 */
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

/**
 * One widget hint.
 *
 * @example One widget hint
 * ```ts
 * import type { NsUiWidgetHint } from '@netscript/plugin-frontend-core';
 *
 * const widget: NsUiWidgetHint = 'key-value-editor';
 * console.log(widget);
 * ```
 */
export type NsUiWidgetHint = (typeof NS_UI_WIDGET_HINTS)[number];

/**
 * Field hints read from `x-ns-ui`. They are rendering metadata only: the server still enforces
 * write policy, rejects writes to `fixedByPlugin`, `editable: false`, and `overridable: false`
 * fields, and redacts every `secret` field before serialization.
 *
 * @example Hints for a locked, plugin-fixed field
 * ```ts
 * import type { NsUiFieldHints } from '@netscript/plugin-frontend-core';
 *
 * const hints: NsUiFieldHints = {
 *   title: 'Region',
 *   fixedByPlugin: true,
 *   overridable: false,
 *   group: 'Placement',
 * };
 * console.log(hints.fixedByPlugin); // true
 * ```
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
 * are dropped. The node and its hint record must be plain objects, and only their own data
 * properties are read: getters never run and inherited keys are ignored.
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
  const raw = ownField(node, NS_UI_KEY);
  if (!isPlainRecord(raw)) return undefined;

  const hints: Record<string, string | number | boolean> = {};
  for (const key of STRING_HINTS) {
    const value = ownField(raw, key);
    if (typeof value === 'string') hints[key] = value;
  }
  for (const key of BOOLEAN_HINTS) {
    const value = ownField(raw, key);
    if (typeof value === 'boolean') hints[key] = value;
  }
  const order = ownField(raw, 'order');
  if (typeof order === 'number' && Number.isFinite(order)) hints.order = order;
  const widget = ownField(raw, 'widget');
  if (typeof widget === 'string' && isWidgetHint(widget)) hints.widget = widget;
  if (Object.keys(hints).length === 0) return undefined;
  return Object.freeze(hints) as NsUiFieldHints;
}

function isWidgetHint(value: string): value is NsUiWidgetHint {
  return (NS_UI_WIDGET_HINTS as readonly string[]).includes(value);
}

/**
 * A JSON Schema document, as produced by `z.toJSONSchema()` or authored by hand.
 *
 * @example A hand-written JSON Schema
 * ```ts
 * import type { DescriptorJsonSchema } from '@netscript/plugin-frontend-core';
 *
 * const schema: DescriptorJsonSchema = {
 *   type: 'object',
 *   properties: { days: { type: 'integer', minimum: 1, 'x-ns-ui': { title: 'Days' } } },
 * };
 * console.log(schema.type); // object
 * ```
 */
export type DescriptorJsonSchema = { readonly [key: string]: unknown };

/**
 * The schema a descriptor carries: a Standard Schema or a JSON Schema document.
 *
 * @example Either schema form
 * ```ts
 * import type { DescriptorSchema } from '@netscript/plugin-frontend-core';
 *
 * import { z } from 'zod';
 *
 * const standard: DescriptorSchema = z.object({ days: z.number().int() });
 * const json: DescriptorSchema = { type: 'object', properties: { days: { type: 'integer' } } };
 * console.log('~standard' in standard, '~standard' in json); // true false
 * ```
 */
export type DescriptorSchema = StandardSchemaV1<unknown, unknown> | DescriptorJsonSchema;

/**
 * The inspector sections anchor. Only descriptors may target it; it is not a zone id, so a `zone`
 * contribution can never name it.
 *
 * @example Target the inspector sections anchor
 * ```ts
 * import { defineAppDescriptor, INSPECTOR_SECTIONS_TARGET } from '@netscript/plugin-frontend-core';
 *
 * const descriptor = defineAppDescriptor({
 *   id: 'run-configuration',
 *   apiMajor: 1,
 *   title: 'Run configuration',
 *   zone: INSPECTOR_SECTIONS_TARGET,
 *   schema: { type: 'object', properties: { retries: { type: 'integer' } } },
 * });
 * console.log(descriptor.zone); // inspector/sections/v1
 * ```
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

/**
 * A typed dock tab a descriptor adds to the inspector. Its data comes from an approved procedure.
 *
 * @example A dock tab fed by one procedure
 * ```ts
 * import type { DescriptorTabSpec } from '@netscript/plugin-frontend-core';
 *
 * const tab: DescriptorTabSpec = {
 *   id: 'live-payload',
 *   title: 'Live Payload',
 *   anchor: 'inspector/dock/v1',
 *   procedureId: 'getLivePayload',
 *   outputSchema: { type: 'object' },
 * };
 * console.log(tab.anchor); // inspector/dock/v1
 * ```
 */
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

/**
 * A `descriptor` contribution: a schema with `x-ns-ui` hints, rendered natively by the host.
 *
 * @example A descriptor typed by its target
 * ```ts
 * import { type AppDescriptorContribution, defineAppDescriptor } from '@netscript/plugin-frontend-core';
 *
 * const descriptor: AppDescriptorContribution<'dataset.detail.panels/v1'> = defineAppDescriptor({
 *   id: 'retention',
 *   apiMajor: 1,
 *   title: 'Retention',
 *   zone: 'dataset.detail.panels/v1',
 *   schema: { type: 'object', properties: { days: { type: 'integer' } } },
 * });
 * console.log(descriptor.zone); // dataset.detail.panels/v1
 * ```
 */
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
